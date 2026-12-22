import type { FixEntity, LoadAssignment, Model } from '@/app/types/model'
import { frameMesh, type MeshProblem } from '@/app/lib/autoMesh'
import { areaArgs, inPolygon, isDiaphragmOnly, levelPolygon, type LevelPolygon, type P2 } from '@/app/lib/areas'
import { eleLoadKind } from '@/app/lib/shells'
import { nodalOnSegment } from '@/app/lib/lineLoads'
import { tributaryLineLoads, twoWayLineLoads, type SupportSegment } from '@/app/lib/etabs/tributary'
import { mergeTolerance } from '@/app/lib/editor/draw'

type V3 = [number, number, number]

/** The mass of a "diaphragm and mass only" floor's section: in plane on `node` at the floor's centroid (`inertia` about the vertical there,
 * exact for a rigid floor), vertically by `share`, each supporting node's part of the floor's area. */
export interface FloorMass { node: number; mass: number; inertia: number; perArea: number; share: Map<number, number> }
export interface DiaphragmFloors { model: Model; problems: MeshProblem[]; /** The nodes each such floor holds, for `withFloorDiaphragms`. */ held: Map<number, number[]>; masses: FloorMass[] }

const cache = new WeakMap<Model, DiaphragmFloors>()

/**
 * "Diaphragm and mass only" floors (`args.diaphragmOnly`, a level `area`): no shells. The floor holds the walls' and members' nodes on it as
 * a rigid diaphragm (`withFloorDiaphragms`), and its pressures and self-weight go to the wall edges and
 * members at its level: one way along `args.spanAngle` by tributary width (`tributaryLineLoads`), or with `args.twoWay` each bit of floor to
 * the nearest one (`twoWayLineLoads`). They ride on the load as `args.nodal`, with the floor taken out of
 * `eleTags`: one load stays one load, since a project pairs authored and analysis loads by position. An outline corner on no wall or member
 * gets its out-of-plane DOFs fixed, as nothing else stiffens them. `authored` holds the floors, `meshed` the analysis model so far (which
 * `withAutoMesh` leaves them out of). Cached per meshed model.
 */
export function withDiaphragmFloors(authored: Model, meshed: Model): DiaphragmFloors {
  const hit = cache.get(meshed)
  if (hit) return hit
  const out = build(authored, meshed)
  cache.set(meshed, out)
  return out
}

function build(authored: Model, meshed: Model): DiaphragmFloors {
  const floors = [...authored.elements.values()].filter(isDiaphragmOnly)
  const problems: MeshProblem[] = [], held = new Map<number, number[]>(), masses: FloorMass[] = [], shares = new Map<number, { normal: number; share: Map<number, number> }>()
  if (!floors.length || meshed.config?.ndm !== 3) return { model: meshed, problems, held, masses }
  const tol = mergeTolerance(authored) * 10
  const nodes = new Map(meshed.nodes), fixes = new Map(meshed.fixes)
  let nextNode = meshed.nextIds.node
  for (const id of meshed.nodes.keys()) if (id >= nextNode) nextNode = id + 1
  const used = new Set<number>(), constrained = new Set<number>()
  for (const e of meshed.elements.values()) if (e.eleType !== 'zeroLength') for (const n of e.nodes) used.add(n)
  for (const c of meshed.mpConstraints.values()) for (const v of Object.values(c.args)) for (const n of [v].flat()) if (typeof n === 'number') constrained.add(n)
  const loose = new Set<number>()

  for (const f of floors) {
    const a = areaArgs(f.args), name = `Area ${f.id}${a.label ? ` (${a.label})` : ''}`, poly = levelPolygon(authored, f, tol)
    if (!poly) { problems.push({ severity: 'error', message: `${name} is "diaphragm and mass only", which needs a level outline.` }); continue }
    if (a.edgeSupports?.length || f.args.soil) problems.push({ severity: 'warning', message: `${name} is "diaphragm and mass only": its edge supports and soil springs need shells and are left out.` })
    const on = [...used].flatMap((n) => { const c = meshed.nodes.get(n)?.coords; return c && Math.abs((c[2] ?? 0) - poly.z) <= tol ? [{ n, c }] : [] })
    const inside = on.filter((q) => onFloor([q.c[0], q.c[1]], poly, tol)).map((q) => q.n)
    if (!inside.length) { problems.push({ severity: 'error', message: `${name} is "diaphragm and mass only" but meets no wall or member at its level.` }); continue }
    const r = ((a.spanAngle ?? 0) * Math.PI) / 180
    const shape = { outline: poly.outline, openings: poly.openings, z: poly.z }, supports = supportsAt(authored, poly.z, tol)
    const trib = a.twoWay ? twoWayLineLoads(shape, supports, a.meshSize) : tributaryLineLoads({ ...shape, span: [Math.cos(r), Math.sin(r)] }, supports, a.meshSize)
    const share = new Map<number, number>()
    for (const s of trib.segments) for (const [n, q] of nodalOnSegment(s.a, s.b, s.w, on)) share.set(n, (share.get(n) ?? 0) + q)
    if (trib.lost > 1e-6 * trib.total) problems.push({ severity: 'warning', message: `${name}: ${((100 * trib.lost) / trib.total).toPrecision(3)}% of its area finds no wall or member${a.twoWay ? ' to rest on' : ` along its span (${a.spanAngle ?? 0}°)`}; the loads there are lost.` })
    shares.set(f.id, { normal: poly.normal, share })
    for (const n of f.nodes) if (!used.has(n) && !constrained.has(n)) loose.add(n)
    const s = authored.sections.get(Number(a.secTag))?.args, perArea = (Number(s?.massRho ?? s?.rho) || 0) * (Number(s?.h) || 0), own = [...inside, ...f.nodes]
    if (perArea > 0) {
      const g = centroid(poly), node = nextNode++
      nodes.set(node, { id: node, coords: [g.x, g.y, poly.z] })
      fixes.set(node, { nodeId: node, dofs: [3, 4, 5] })
      masses.push({ node, mass: perArea * g.area, inertia: perArea * g.polar, perArea, share })
      own.push(node)
    }
    held.set(f.id, [...new Set(own)])
  }
  for (const n of loose) {
    const own = fixes.get(n)?.dofs ?? [], inPlane = own.some((d) => d === 1 || d === 2 || d === 6) // left out of the diaphragm then
    fixes.set(n, { nodeId: n, dofs: inPlane ? [1, 2, 3, 4, 5, 6] : [...new Set([...own, 3, 4, 5])].sort((x, y) => x - y) } as FixEntity)
  }

  const ids = new Set(floors.map((f) => f.id)), patterns = new Map(meshed.patterns)
  let grounded = 0
  for (const [id, p] of meshed.patterns) {
    let changed = false
    const children = p.children.map((c): LoadAssignment => {
      if (c.kind === 'load' && loose.has(Number(c.args.nodeTag)) && ((c.args.values as number[] | undefined) ?? []).some((v, d) => v && d >= 2 && d <= 4)) grounded++
      const tags = c.kind === 'eleLoad' && Array.isArray(c.args.eleTags) ? c.args.eleTags.map(Number) : []
      if (!tags.some((t) => ids.has(t))) return c
      changed = true
      const sum = new Map<number, V3>(), kind = eleLoadKind(c.args)
      for (const t of tags) {
        const s = shares.get(t), sec = s && authored.sections.get(Number(authored.elements.get(t)!.args.secTag))?.args
        if (!s) continue
        const w = (Number(sec?.rho) || 0) * (Number(sec?.h) || 0)
        const q: V3 = kind === 'pressure' ? [0, 0, s.normal * (Number(c.args.pressure) || 0)] : kind === 'selfWeight' ? [w * (Number(c.args.bx) || 0), w * (Number(c.args.by) || 0), w * (Number(c.args.bz) || 0)] : [0, 0, 0]
        for (const [n, area] of s.share) { const f = sum.get(n) ?? [0, 0, 0]; sum.set(n, [f[0] + q[0] * area, f[1] + q[1] * area, f[2] + q[2] * area]) }
      }
      return { ...c, args: { ...c.args, eleTags: tags.filter((t) => !ids.has(t)), nodal: [...sum].filter(([, v]) => v.some(Boolean)).map(([n, v]) => [n, ...v, 0, 0, 0]) } }
    })
    if (changed) patterns.set(id, { ...p, children })
  }
  if (grounded) problems.push({ severity: 'warning', message: `${grounded} nodal load${grounded > 1 ? 's' : ''} on corners of "diaphragm and mass only" floors that no wall or member holds: their out-of-plane parts go straight to the ground.` })
  return { model: { ...meshed, nodes, fixes, patterns, nextIds: { ...meshed.nextIds, node: nextNode } }, problems, held, masses }
}

const drawnCache = new WeakMap<Model, Model>()

/** The analysis model with the floors that have no shells put back as their outlines, for drawing results on: their corners move with the
 * diaphragm. Drawing only. Cached per analysis model. */
export function withFloorOutlines(authored: Model, analysis: Model): Model {
  if (authored === analysis) return analysis
  const hit = drawnCache.get(analysis)
  if (hit) return hit
  const floors = [...authored.elements.values()].filter((e) => isDiaphragmOnly(e) && !analysis.elements.has(e.id) && e.nodes.every((n) => analysis.nodes.has(n)))
  const out = floors.length ? { ...analysis, elements: new Map([...analysis.elements, ...floors.map((f) => [f.id, f] as const)]) } : analysis
  drawnCache.set(analysis, out)
  return out
}

/** Whether a plan point is on the floor: inside or on its outline, and not inside an opening (an opening's edge is on the floor). */
function onFloor(q: P2, p: LevelPolygon, tol: number): boolean {
  return inPolygon(q, p.outline, tol) && p.openings.every((h) => !inPolygon(q, h, -1) || edgeDistance(q, h) <= tol)
}

function edgeDistance(q: P2, poly: P2[]): number {
  let best = Infinity
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
    const t = l2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0
    best = Math.min(best, Math.hypot(a[0] + t * dx - q[0], a[1] + t * dy - q[1]))
  })
  return best
}

/** What can carry a floor at `z`: members lying at that level and the level edges of walls (areas, shells and wall panels). */
function supportsAt(model: Model, z: number, tol: number): SupportSegment[] {
  const out: SupportSegment[] = []
  for (const e of model.elements.values()) {
    if (e.eleType === 'zeroLength' || e.eleType === 'joistFloor' || e.eleType === 'diaphragm') continue
    const pts = e.nodes.map((n) => model.nodes.get(n)?.coords)
    if (pts.some((c) => !c)) continue
    const at = (pts as number[][]).map((c): V3 => [c[0], c[1], c[2] ?? 0]), level = at.map((c) => Math.abs(c[2] - z) <= tol)
    if (e.nodes.length > 2 && level.every(Boolean)) continue // a slab is not a support
    for (let k = 0; k < (at.length === 2 ? 1 : at.length); k++) {
      const j = (k + 1) % at.length
      if (level[k] && level[j] && Math.hypot(at[j][0] - at[k][0], at[j][1] - at[k][1]) > tol) out.push({ a: at[k], b: at[j] })
    }
  }
  return out
}

/** Area, centroid and polar second moment of area about the centroid of a floor less its openings (Green's theorem). */
function centroid(p: LevelPolygon): { area: number; x: number; y: number; polar: number } {
  const o = p.outline[0] // local origin, so large coordinates lose no digits
  let A = 0, X = 0, Y = 0, I = 0
  ;[p.outline, ...p.openings].forEach((loop, k) => {
    let a = 0, x = 0, y = 0, i = 0
    loop.forEach((s, n) => {
      const t = loop[(n + 1) % loop.length], x0 = s[0] - o[0], y0 = s[1] - o[1], x1 = t[0] - o[0], y1 = t[1] - o[1], c = x0 * y1 - x1 * y0
      a += c / 2; x += ((x0 + x1) * c) / 6; y += ((y0 + y1) * c) / 6
      i += ((x0 * x0 + x0 * x1 + x1 * x1 + y0 * y0 + y0 * y1 + y1 * y1) * c) / 12
    })
    const sign = (k === 0 ? 1 : -1) * Math.sign(a || 1)
    A += sign * a; X += sign * x; Y += sign * y; I += sign * i
  })
  return { area: A, x: o[0] + X / A, y: o[1] + Y / A, polar: I - (X * X + Y * Y) / A }
}

/** The length members lying on "diaphragm and mass only" floors are divided to at compile (the floor's mesh size), by member id: its load
 * reaches a member at the member's nodes, so an undivided one would take it all at its ends and show no bending. Trusses stay whole. */
export function floorMemberLengths(model: Model): Map<number, number> {
  const out = new Map<number, number>(), tol = mergeTolerance(model) * 10
  for (const f of model.elements.values()) {
    const poly = isDiaphragmOnly(f) ? levelPolygon(model, f, tol) : null, size = Number(f.args.meshSize)
    if (!poly || !(size > 0)) continue
    for (const e of model.elements.values()) {
      if (e.nodes.length !== 2 || !/BeamColumn$/i.test(e.eleType)) continue
      const [a, b] = e.nodes.map((n) => model.nodes.get(n)?.coords)
      if (!a || !b || Math.abs((a[2] ?? 0) - poly.z) > tol || Math.abs((b[2] ?? 0) - poly.z) > tol || !onFloor([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], poly, tol)) continue
      out.set(e.id, Math.min(out.get(e.id) ?? Infinity, frameMesh(e)?.maxLength || Infinity, size))
    }
  }
  return out
}

const massCache = new WeakMap<Model, Model>()

/** The floors' own mass (section density × thickness) on the model, after the mass source, whose shell-mass and lateral-only settings it
 * follows. Cached per model. */
export function withFloorMass(model: Model, floors: FloorMass[]): Model {
  if (!floors.length || model.massSource?.exclude?.includes('shells')) return model
  const hit = massCache.get(model)
  if (hit) return hit
  const masses = new Map(model.masses), ndf = model.config?.ndf ?? 6
  const add = (n: number, at: number[]) => { const cur = masses.get(n)?.values ?? []; masses.set(n, { nodeId: n, values: Array.from({ length: ndf }, (_, d) => (cur[d] ?? 0) + (at[d] ?? 0)) }) }
  for (const f of floors) {
    add(f.node, [f.mass, f.mass, 0, 0, 0, f.inertia])
    if (!model.massSource?.lateralOnly) for (const [n, area] of f.share) add(n, [0, 0, f.perArea * area])
  }
  const out = { ...model, masses }
  massCache.set(model, out)
  return out
}

