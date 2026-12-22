import type { ElementEntity, LoadAssignment, Model, NodeEntity, PatternEntity } from '@/app/types/model'
import { mergeTolerance } from '@/app/lib/editor/draw'
import { isShell } from '@/app/lib/commands/tables'
import { AREA_ONLY_KEYS, areaArgs, areaLoops, areaPolygon, isArea, isDiaphragmOnly, triElementOf, v3 } from '@/app/lib/areas'
import { floorMemberLengths } from '@/app/lib/diaphragmFloors'
import { pieceArgs } from '@/app/lib/memberEnds'
import { carapaceWasmSync } from '@/app/lib/carapace/wasm'
import type { AreaMeshInput, Problem } from '@/app/carapace/wasm/carapace_wasm.js'

/**
 * Mesh at compile: the analysis model of a model with area objects. Never stored (like joist elements): the compiler, the results
 * view and the export call it, and it is cached per model.
 *
 * The geometry runs in Carapace (`meshAreas`, crate `carapace-areamesh`, ported from what was here). Coplanar areas are meshed
 * together in their plane's (u, v) frame, so they conform along shared edges:
 * 1. Mesh lines: u and v lines through every outline and opening corner, every node lying in an area (columns, beam ends), every
 *    member lying in the plane along u or v, where a skew member in the plane crosses an outline, where a member crosses the plane,
 *    and the points other planes put on the line they share with this one. Lines closer than the merge tolerance are one. Each gap
 *    between those lines is then divided equally so no cell side exceeds the area's `meshSize`.
 * 2. Clip: in each strip between two u lines no outline corner lies inside the strip, so the outline's edges cross it as straight
 *    pieces, ordered in v; even-odd pairs of them bound the inside bands (openings fall out), skew members in the plane split the bands
 *    further, and each band is cut by the v lines into convex pieces of three to six corners.
 * 3. Pieces: a quad (ShellMITC4) or triangle (the area's `triElement`, ASDShellT3 unless ShellDKGT), or for five or more corners the split into quads and triangles with the best
 *    corner angles. Points merge with existing nodes; the area's winding gives the shells' winding (local z).
 * 4. Members lying in the plane or crossing it are split at the mesh nodes on them; element loads on an area or a split member move to
 *    the pieces. The first piece keeps the object's id, every piece carries `args.meshOf` = the object's id.
 * Planes meeting along a line (a slab on a wall, two walls at a corner) exchange the nodes they put on it and are meshed again.
 */
export interface MeshProblem { severity: 'error' | 'warning'; message: string }
export interface AutoMesh {
  model: Model
  problems: MeshProblem[]
  /** Object (area or split member) id → the ids of the elements it became. */
  pieces: Map<number, number[]>
}

const cache = new WeakMap<Model, AutoMesh>()

/** The object a derived element came from: a mesh piece's area or member, a soil spring's area, shell or member (itself for anything
 * authored). */
export const meshOwner = (e: ElementEntity): number => (typeof e.args.meshOf === 'number' ? e.args.meshOf : typeof e.args.springOf === 'number' ? e.args.springOf : e.id)
export const isMeshPiece = (e: ElementEntity) => typeof e.args.meshOf === 'number' || typeof e.args.springOf === 'number'

const isMember = (e: ElementEntity) => e.nodes.length === 2 && (/BeamColumn$/i.test(e.eleType) || /^truss$/i.test(e.eleType))

/** How a member is meshed at compile: split where other auto-meshed members cross it and where nodes lie on it, and/or into pieces no
 * longer than `maxLength`. */
export interface FrameMesh { atIntersections?: boolean; maxLength?: number }
export const frameMesh = (e: ElementEntity): FrameMesh | null => {
  const m = e.args.autoMesh as FrameMesh | undefined
  return m && (m.atIntersections || Number(m.maxLength) > 0) ? m : null
}

/** The geometry is Carapace's `meshAreas` (`carapace-areamesh`, a port of what was here, with parity fixtures); this builds its input
 * in indices and turns its output into elements: ids (the first piece keeps the object's id), `meshOf`, `pieceArgs` and loads. */
export function withAutoMesh(model: Model): AutoMesh {
  const hit = cache.get(model)
  if (hit) return hit
  const out = autoMesh(model)
  cache.set(model, out)
  return out
}

function autoMesh(model: Model): AutoMesh {
  const all = [...model.elements.values()], ndm = model.config?.ndm ?? 3
  const has = (e: ElementEntity) => e.nodes.every((n) => model.nodes.has(n))
  const plain = all.filter(isDiaphragmOnly), byFloor = plain.length ? floorMemberLengths(model) : new Map<number, number>()
  const areaEls = all.filter((e) => isArea(e.eleType) && !isDiaphragmOnly(e)).sort((a, b) => a.id - b.id)
  if (!areaEls.length && !plain.length && !all.some((e) => isMember(e) && frameMesh(e))) return { model, problems: [], pieces: new Map() }
  const nodeIds = [...model.nodes.keys()], nodeIdx = new Map(nodeIds.map((id, i) => [id, i]))
  const members = all.filter((e) => isMember(e) && has(e)).sort((a, b) => a.id - b.id)
  const shells = all.filter((e) => isShell(e.eleType) && has(e))

  // Checks that need the model; these areas are not passed. Problems are per area in id order, as the mesher's own checks.
  const checks: { id: number; p: MeshProblem }[] = [], passed: ElementEntity[] = []
  const name = (e: ElementEntity) => { const a = areaArgs(e.args); return `Area ${e.id}${a.label ? ` (${a.label})` : ''}` }
  if (ndm === 3) for (const e of areaEls) {
    const a = areaArgs(e.args)
    if (!areaPolygon(model, e)) { checks.push({ id: e.id, p: { severity: 'error', message: `${name(e)} has a missing node or fewer than three corners.` } }); continue }
    const sec = model.sections.get(Number(a.secTag))
    if (Number(a.meshSize) > 0 && (!sec || sec.secType !== 'ElasticMembranePlateSection')) { checks.push({ id: e.id, p: { severity: 'error', message: `${name(e)} needs an ElasticMembranePlateSection (section ${a.secTag}).` } }); continue }
    passed.push(e)
  }
  const input: AreaMeshInput = {
    points: nodeIds.map((id) => v3(model.nodes.get(id)!.coords)),
    members: members.map((e) => { const m = frameMesh(e), l = byFloor.get(e.id); return { i: nodeIdx.get(e.nodes[0])!, j: nodeIdx.get(e.nodes[1])!, split: m || l ? { atIntersections: !!m?.atIntersections, maxLength: l ?? (Number(m?.maxLength) || 0) } : undefined } }),
    areas: passed.map((e) => {
      const a = areaArgs(e.args), [outline, ...openings] = areaLoops(e).map((l) => l.map((n) => nodeIdx.get(n)!))
      return { outline, openings, size: Number(a.meshSize) || 0, shape: a.shellType ?? 'quad', angle: a.meshAngle ?? 0, method: a.meshMethod ?? 'grid' }
    }),
    shells: shells.map((e) => e.nodes.map((n) => nodeIdx.get(n)!)),
    tolerance: mergeTolerance(model) * 10,
  }
  const res = carapaceWasmSync().meshAreas(input)

  const nodes = new Map(model.nodes), elements = new Map(model.elements), nextIds = { ...model.nextIds }, geomTransfs = new Map(model.geomTransfs)
  const first = nextIds.node
  res.nodes.forEach((c) => { const id = nextIds.node++; nodes.set(id, { id, coords: [...c] }) })
  const nodeId = (i: number) => (i < nodeIds.length ? nodeIds[i] : first + i - nodeIds.length)
  // The pieces of a member (or of a piece of one): the first keeps its id; `owner` is the object later pieces belong to.
  const divide = (e: ElementEntity, chain: number[], owner: number) => {
    const ids: number[] = []
    for (let k = 0; k + 1 < chain.length; k++) {
      const id = k === 0 ? e.id : nextIds.element++
      const args = pieceArgs(e, k, chain.length - 1, geomTransfs, nextIds, ndm)
      elements.set(id, { ...e, id, nodes: [nodeId(chain[k]), nodeId(chain[k + 1])], args: k === 0 ? args : { ...args, meshOf: owner } })
      ids.push(id)
    }
    return ids
  }
  // Frames first, so their new nodes are points the area mesh passes through; then areas, which may split those pieces again.
  const framePieces = new Map<number, number[]>(), pieceOf = new Map<string, number>()
  for (const f of res.frames) {
    const e = members[f.member], ids = divide(e, f.chain, e.id)
    framePieces.set(e.id, ids)
    ids.forEach((id, k) => pieceOf.set(`${f.member}:${k}`, id))
  }
  const framePatterns = remapLoads(model.patterns, framePieces)

  const areaPieces = new Map<number, number[]>()
  for (const s of res.shells) {
    const e = passed[s.area], ids = areaPieces.get(e.id) ?? []
    const args = Object.fromEntries(Object.entries(e.args).filter(([k]) => k !== 'secTag' && !(AREA_ONLY_KEYS as readonly string[]).includes(k)))
    const id = ids.length ? nextIds.element++ : e.id
    elements.set(id, { id, eleType: s.corners.length === 4 ? 'ShellMITC4' : triElementOf(areaArgs(e.args)), nodes: s.corners.map(nodeId), args: { secTag: areaArgs(e.args).secTag, ...args, meshOf: e.id } })
    areaPieces.set(e.id, [...ids, id])
  }
  for (const s of res.splits) {
    const e = elements.get(pieceOf.get(`${s.member}:${s.piece}`) ?? members[s.member].id)!
    areaPieces.set(e.id, divide(e, s.chain, meshOwner(e)))
  }
  // An area that could not be meshed is left out of the analysis model (its error stops a run).
  // A "diaphragm and mass only" floor has no shells (`withDiaphragmFloors`).
  for (const e of [...areaEls, ...plain]) if (!areaPieces.has(e.id)) elements.delete(e.id)

  const problems: MeshProblem[] = ndm === 3 ? [] : areaEls.length ? [{ severity: 'error', message: 'Area objects need a 3D model.' }] : []
  const later: MeshProblem[] = []
  for (const p of res.problems) {
    const m = problemMessage(p, passed, shells)
    if ('area' in p && ['tooFewCorners', 'noSize', 'noArea', 'notPlanar'].includes(p.kind)) checks.push({ id: passed[p.area].id, p: m })
    else later.push(m)
  }
  problems.push(...checks.sort((a, b) => a.id - b.id).map((c) => c.p), ...later)

  // Edge supports: every node of the area's mesh on a supported outline edge.
  let fixes = model.fixes
  for (const e of passed) {
    const sup = areaArgs(e.args).edgeSupports, ids = areaPieces.get(e.id)
    if (!sup?.length || !ids) continue
    const outline = areaLoops(e)[0], meshNodes = [...new Set(ids.flatMap((id) => elements.get(id)?.nodes ?? []))], tol = mergeTolerance(model) * 10
    for (const s of sup) {
      const a = nodes.get(outline[s.edge])?.coords, b = nodes.get(outline[(s.edge + 1) % outline.length])?.coords
      if (!a || !b) continue
      for (const n of meshNodes) {
        if (onSegment(nodes.get(n)!.coords, a, b, tol)) {
          if (fixes === model.fixes) fixes = new Map(model.fixes)
          fixes.set(n, { nodeId: n, dofs: [...new Set([...(fixes.get(n)?.dofs ?? []), ...s.dofs])].sort((x, y) => x - y) })
        }
      }
    }
  }

  const pieces = new Map<number, number[]>()
  const inner = new Set([...framePieces.values()].flat())
  for (const [id, ids] of framePieces) pieces.set(id, ids.flatMap((x) => areaPieces.get(x) ?? [x]))
  for (const [id, ids] of areaPieces) if (!inner.has(id)) pieces.set(id, ids)
  return { model: { ...model, nodes, elements, nextIds, geomTransfs, fixes, patterns: remapLoads(framePatterns, areaPieces) }, problems, pieces }
}

/** Whether point p lies on segment a–b, within tol. */
function onSegment(p: number[], a: number[], b: number[], tol: number): boolean {
  const ab = [0, 1, 2].map((k) => (b[k] ?? 0) - (a[k] ?? 0)), ap = [0, 1, 2].map((k) => (p[k] ?? 0) - (a[k] ?? 0))
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2
  if (!l2) return false
  const t = (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2
  if (t < -tol / Math.sqrt(l2) || t > 1 + tol / Math.sqrt(l2)) return false
  return Math.hypot(ap[0] - t * ab[0], ap[1] - t * ab[1], ap[2] - t * ab[2]) <= tol
}

/** A tagged problem from the mesher, worded for the area card and the run's diagnostics. */
function problemMessage(p: Problem, areas: ElementEntity[], shells: ElementEntity[]): MeshProblem {
  const area = 'area' in p ? areas[p.area] : undefined, name = area ? `Area ${area.id}${areaArgs(area.args).label ? ` (${areaArgs(area.args).label})` : ''}` : ''
  const message = (() => {
    switch (p.kind) {
      case 'tooFewCorners': return `${name} has a missing node or fewer than three corners.`
      case 'noSize': return `${name} needs a mesh size.`
      case 'noArea': return `${name} has no area.`
      case 'notPlanar': return `${name} is not planar (a corner is ${p.offset.toPrecision(3)} off its plane).`
      case 'angleOverridden': return `Area ${area!.id} lies in the plane of area ${areas[p.plane].id} and is meshed along its lines (mesh angle ${p.angle}°).`
      case 'selfIntersecting': return `Area ${area!.id} could not be meshed (its outline crosses itself near u = ${p.u.toPrecision(4)}).`
      case 'noShells': return `Area ${area!.id} produced no shells.`
      case 'methodOverridden': return `Area ${area!.id} lies in the plane of area ${areas[p.plane].id} and is meshed by its method (${p.method}).`
      case 'meshFailed': return `Area ${area!.id} could not be meshed (${p.reason}).`
      case 'hangingNodes': return `Shell ${shells[p.shell].id} meets an area's mesh with ${p.count} node${p.count > 1 ? 's' : ''} inside its edges that it doesn't connect to (draw it as an area too, or mesh it to match).`
    }
  })()
  return { severity: p.severity === 'error' ? 'error' : 'warning', message }
}

/** Element loads on a meshed object moved to its pieces. */
export function remapLoads(patterns: Map<number, PatternEntity>, pieces: Map<number, number[]>): Map<number, PatternEntity> {
  if (!pieces.size) return patterns
  let out: Map<number, PatternEntity> | null = null
  for (const p of patterns.values()) {
    let changed = false
    const children: LoadAssignment[] = p.children.map((c) => {
      const tags = c.kind === 'eleLoad' && Array.isArray(c.args.eleTags) ? (c.args.eleTags as number[]) : null
      if (!tags || !tags.some((t) => pieces.has(t))) return c
      changed = true
      return { ...c, args: { ...c.args, eleTags: tags.flatMap((t) => pieces.get(t) ?? [t]) } }
    })
    if (changed) { out ??= new Map(patterns); out.set(p.id, { ...p, children }) }
  }
  return out ?? patterns
}

/** The derived nodes of `analysis` (not in `authored`). */
export const derivedNodes = (authored: Model, analysis: Model): NodeEntity[] => [...analysis.nodes.values()].filter((n) => !authored.nodes.has(n.id))
