import type { ElementEntity, LoadAssignment, Model, NodeEntity, PatternEntity } from '@/app/types/model'
import { mergeTolerance } from '@/app/lib/editor/draw'
import { isShell } from '@/app/lib/commands/tables'
import { AREA_ONLY_KEYS, areaArgs, areaPolygon, canonicalNormal, cross, dot, inPolygon, isArea, len, newell, planeAxes, scale, sub, add, unit, v3, type AreaArgs, type P2, type V3 } from '@/app/lib/areas'
import { pieceArgs } from '@/app/lib/memberEnds'

/**
 * Mesh at compile: the analysis model of a model with area objects. Never stored (like joist elements): the compiler, the results
 * view and the export call it, and it is cached per model.
 *
 * Coplanar areas are meshed together in their plane's (u, v) frame (`planeAxes`), so they conform along shared edges:
 * 1. Mesh lines: u and v lines through every outline and opening corner, every node lying in an area (columns, beam ends), every
 *    member lying in the plane along u or v, where a skew member in the plane crosses an outline, where a member crosses the plane,
 *    and the points other planes put on the line they share with this one. Lines closer than the merge tolerance are one. Each gap
 *    between those lines is then divided equally so no cell side exceeds the area's `meshSize`.
 * 2. Clip: in each strip between two u lines no outline corner lies inside the strip, so the outline's edges cross it as straight
 *    pieces, ordered in v; even-odd pairs of them bound the inside bands (openings fall out), skew members in the plane split the bands
 *    further, and each band is cut by the v lines into convex pieces of three to six corners.
 * 3. Pieces: a quad (ShellMITC4) or triangle (ShellDKGT), or for five or more corners the split into quads and triangles with the best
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

interface AreaGeo { e: ElementEntity; a: AreaArgs; outline: V3[]; holes: V3[][]; n: V3 }
interface Plane { n: V3; d: number; o: V3; u: V3; v: V3; areas: AreaGeo[] }
const isMember = (e: ElementEntity) => e.nodes.length === 2 && (/BeamColumn$/i.test(e.eleType) || /^truss$/i.test(e.eleType))

export function withAutoMesh(model: Model): AutoMesh {
  const hit = cache.get(model)
  if (hit) return hit
  // Frames first, so their new nodes are points the area mesh passes through; then areas, which may split those pieces again.
  const frames = divideFrames(model)
  const areas = meshAreas(frames.model)
  const pieces = new Map<number, number[]>()
  const inner = new Set([...frames.pieces.values()].flat())
  for (const [id, ids] of frames.pieces) pieces.set(id, ids.flatMap((x) => areas.pieces.get(x) ?? [x]))
  for (const [id, ids] of areas.pieces) if (!inner.has(id)) pieces.set(id, ids)
  const out = { model: areas.model, problems: [...frames.problems, ...areas.problems], pieces }
  cache.set(model, out)
  return out
}

/** How a member is meshed at compile: split where other auto-meshed members cross it and where nodes lie on it, and/or into pieces no
 * longer than `maxLength`. */
export interface FrameMesh { atIntersections?: boolean; maxLength?: number }
export const frameMesh = (e: ElementEntity): FrameMesh | null => {
  const m = e.args.autoMesh as FrameMesh | undefined
  return m && (m.atIntersections || Number(m.maxLength) > 0) ? m : null
}

/** Members with `autoMesh` split at compile: at nodes lying on them and where two such members cross (a node made there), then into
 * equal parts under `maxLength`. The first piece keeps the member's id; loads move to the pieces. */
function divideFrames(model: Model): AutoMesh {
  const auto = [...model.elements.values()].filter((e) => isMember(e) && frameMesh(e)).sort((a, b) => a.id - b.id)
  if (!auto.length) return { model, problems: [], pieces: new Map() }
  const tol = mergeTolerance(model) * 10
  const nodes = new Map(model.nodes), elements = new Map(model.elements), nextIds = { ...model.nextIds }, geomTransfs = new Map(model.geomTransfs), ndm = model.config?.ndm ?? 3
  const grid = new NodeGrid(tol, (id) => v3(nodes.get(id)!.coords))
  for (const n of model.nodes.values()) grid.add(n.id, v3(n.coords))
  const nodeAt = (x: V3): number => {
    const found = grid.find(x)
    if (found !== undefined) return found
    const id = nextIds.node++, c = x.map((v) => (Math.abs(v) < tol ? 0 : Number(v.toPrecision(12))))
    nodes.set(id, { id, coords: c })
    grid.add(id, c as V3)
    return id
  }
  const ends = (e: ElementEntity) => [v3(model.nodes.get(e.nodes[0])!.coords), v3(model.nodes.get(e.nodes[1])!.coords)] as const
  const at = new Map(auto.map((e) => [e.id, new Set<number>()]))
  const joints = auto.filter((e) => frameMesh(e)!.atIntersections && e.nodes.every((n) => model.nodes.has(n)))
  for (const e of joints) {
    const [a, b] = ends(e), d = sub(b, a), L2 = dot(d, d)
    const lo = [0, 1, 2].map((k) => Math.min(a[k], b[k]) - tol), hi = [0, 1, 2].map((k) => Math.max(a[k], b[k]) + tol)
    for (const n of model.nodes.values()) {
      if (e.nodes.includes(n.id)) continue
      const x = v3(n.coords)
      if (x.some((v, k) => v < lo[k] || v > hi[k])) continue
      const t = dot(sub(x, a), d) / L2
      if (t > 1e-9 && t < 1 - 1e-9 && len(sub(add(a, scale(d, t)), x)) <= tol) at.get(e.id)!.add(n.id)
    }
  }
  // Crossings: the closest points of two segments, when they meet inside both (not at a shared end).
  for (let i = 0; i < joints.length; i++) for (let j = i + 1; j < joints.length; j++) {
    const e = joints[i], f = joints[j]
    const [a, b] = ends(e), [c, d] = ends(f), r = sub(b, a), q = sub(d, c), w = sub(a, c)
    const A = dot(r, r), B = dot(r, q), C = dot(q, q), D = dot(r, w), E = dot(q, w), den = A * C - B * B
    if (den <= 1e-12 * A * C) continue
    const s = (B * E - C * D) / den, t = (A * E - B * D) / den
    if (s <= 1e-9 || s >= 1 - 1e-9 || t <= 1e-9 || t >= 1 - 1e-9) continue
    const x = add(a, scale(r, s))
    if (len(sub(x, add(c, scale(q, t)))) > tol) continue
    const id = nodeAt(x)
    at.get(e.id)!.add(id); at.get(f.id)!.add(id)
  }
  const pieces = new Map<number, number[]>()
  for (const e of auto) {
    if (!e.nodes.every((n) => model.nodes.has(n))) continue
    const [a, b] = ends(e), d = sub(b, a), L2 = dot(d, d), max = Number(frameMesh(e)!.maxLength) || 0
    const ts = [0, ...[...at.get(e.id)!].map((id) => dot(sub(v3(nodes.get(id)!.coords), a), d) / L2).sort((x, y) => x - y), 1]
    let chain = [e.nodes[0], ...[...at.get(e.id)!].sort((x, y) => dot(sub(v3(nodes.get(x)!.coords), a), d) - dot(sub(v3(nodes.get(y)!.coords), a), d)), e.nodes[1]]
    if (max > 0) {
      const L = Math.sqrt(L2), out = [chain[0]]
      for (let k = 0; k + 1 < chain.length; k++) {
        const m = Math.max(1, Math.ceil(((ts[k + 1] - ts[k]) * L) / max - 1e-9))
        for (let j = 1; j < m; j++) out.push(nodeAt(add(a, scale(d, ts[k] + ((ts[k + 1] - ts[k]) * j) / m))))
        out.push(chain[k + 1])
      }
      chain = out
    }
    if (chain.length < 3) continue
    const ids: number[] = []
    for (let k = 0; k + 1 < chain.length; k++) {
      const id = k === 0 ? e.id : nextIds.element++
      const args = pieceArgs(e, k, chain.length - 1, geomTransfs, nextIds, ndm)
      elements.set(id, { ...e, id, nodes: [chain[k], chain[k + 1]], args: k === 0 ? args : { ...args, meshOf: e.id } })
      ids.push(id)
    }
    pieces.set(e.id, ids)
  }
  return { model: { ...model, nodes, elements, nextIds, geomTransfs, patterns: remapLoads(model.patterns, pieces) }, problems: [], pieces }
}

function meshAreas(model: Model): AutoMesh {
  const problems: MeshProblem[] = []
  const areaEls = [...model.elements.values()].filter((e) => isArea(e.eleType)).sort((a, b) => a.id - b.id)
  if (!areaEls.length) return { model, problems, pieces: new Map() }
  if (model.config?.ndm !== 3) return { model: { ...model, elements: new Map([...model.elements].filter(([, e]) => !isArea(e.eleType))) }, problems: [{ severity: 'error', message: 'Area objects need a 3D model.' }], pieces: new Map() }

  const tol = mergeTolerance(model) * 10
  const geos: AreaGeo[] = []
  for (const e of areaEls) {
    const a = areaArgs(e.args), name = `Area ${e.id}${a.label ? ` (${a.label})` : ''}`, poly = areaPolygon(model, e)
    if (!poly) { problems.push({ severity: 'error', message: `${name} has a missing node or fewer than three corners.` }); continue }
    if (!(Number(a.meshSize) > 0)) { problems.push({ severity: 'error', message: `${name} needs a mesh size.` }); continue }
    const sec = model.sections.get(Number(a.secTag))
    if (!sec || sec.secType !== 'ElasticMembranePlateSection') { problems.push({ severity: 'error', message: `${name} needs an ElasticMembranePlateSection (section ${a.secTag}).` }); continue }
    const nn = newell(poly.outline)
    if (len(nn) <= tol * tol) { problems.push({ severity: 'error', message: `${name} has no area.` }); continue }
    const n = unit(nn), size = Math.max(...poly.outline.map((p) => len(sub(p, poly.outline[0]))))
    const off = Math.max(...[...poly.outline, ...poly.openings.flat()].map((p) => Math.abs(dot(n, sub(p, poly.outline[0])))))
    if (off > Math.max(tol, 1e-6 * size)) { problems.push({ severity: 'error', message: `${name} is not planar (a corner is ${off.toPrecision(3)} off its plane).` }); continue }
    geos.push({ e, a, outline: poly.outline, holes: poly.openings, n })
  }

  // Planes: coplanar areas mesh together.
  const planes: Plane[] = []
  for (const g of geos) {
    const n = canonicalNormal(g.n), d = dot(n, g.outline[0])
    const p = planes.find((q) => Math.abs(dot(q.n, n)) > 1 - 1e-9 && Math.abs(q.d - d) <= tol)
    if (p) {
      if ((g.a.meshAngle ?? 0) !== (p.areas[0].a.meshAngle ?? 0)) problems.push({ severity: 'warning', message: `Area ${g.e.id} lies in the plane of area ${p.areas[0].e.id} and is meshed along its lines (mesh angle ${p.areas[0].a.meshAngle ?? 0}°).` })
      p.areas.push(g)
    } else {
      const { u, v } = planeAxes(n, g.a.meshAngle ?? 0)
      planes.push({ n, d, o: g.outline[0], u, v, areas: [g] })
    }
  }

  // Points other planes put on a shared line, per plane (2D). Two passes settle it: the second only adds the first's points.
  let extra = planes.map(() => [] as P2[])
  const meets = planes.map((_, i) => meetingLines(planes, i, tol))
  let result = meshPlanes(model, planes, extra, meets, tol)
  if (planes.length > 1) {
    const before = extra.map((e) => e.length)
    extra = sharedLinePoints(planes, result.planeNodes, tol)
    if (extra.some((e, i) => e.length !== before[i])) result = meshPlanes(model, planes, extra, meets, tol)
  }
  problems.push(...result.problems)
  // An area that could not be meshed is left out of the analysis model (its error stops a run).
  let out = result.model
  if ([...out.elements.values()].some((e) => isArea(e.eleType))) out = { ...out, elements: new Map([...out.elements].filter(([, e]) => !isArea(e.eleType))) }
  return { model: out, problems, pieces: result.pieces }
}

const to2 = (p: Plane, x: V3): P2 => { const r = sub(x, p.o); return [dot(r, p.u), dot(r, p.v)] }
const to3 = (p: Plane, q: P2): V3 => add(add(p.o, scale(p.u, q[0])), add(scale(p.v, q[1]), scale(p.n, p.d - dot(p.n, p.o))))

/**
 * Where other planes' areas meet plane `i`: their outline edges lying in it, and the chords where an area passes through it (a wall
 * standing in a slab's interior, or crossing it). The mesh of plane `i` follows them, so the shared line has nodes on both sides.
 */
function meetingLines(planes: Plane[], i: number, tol: number): [V3, V3][] {
  const p = planes[i], out: [V3, V3][] = []
  planes.forEach((q, j) => {
    if (j === i || Math.abs(dot(p.n, q.n)) > 1 - 1e-9) return
    const dir = unit(cross(p.n, q.n))
    for (const g of q.areas) {
      const pts = g.outline, s = pts.map((x) => dot(p.n, x) - p.d), on = s.map((v) => Math.abs(v) <= tol)
      const chord: V3[] = []
      pts.forEach((a, k) => {
        const m = (k + 1) % pts.length, b = pts[m]
        if (on[k] && on[m]) out.push([a, b])
        // A corner on the plane between corners on either side, or an edge crossing it.
        if (on[k]) { const prev = s[(k + pts.length - 1) % pts.length], next = s[m]; if (!on[(k + pts.length - 1) % pts.length] && !on[m] && prev * next < 0) chord.push(a) }
        else if (!on[m] && s[k] * s[m] < 0) chord.push(add(a, scale(sub(b, a), s[k] / (s[k] - s[m]))))
      })
      chord.sort((x, y) => dot(x, dir) - dot(y, dir))
      for (let k = 0; k + 1 < chord.length; k += 2) out.push([chord[k], chord[k + 1]])
    }
  })
  return out
}

/** Points where another plane's mesh nodes lie on this plane's areas (the line two planes share), per plane. */
function sharedLinePoints(planes: Plane[], planeNodes: V3[][], tol: number): P2[][] {
  return planes.map((p, i) => {
    const polys = p.areas.map((g) => g.outline.map((x) => to2(p, x)))
    const pts: P2[] = []
    planeNodes.forEach((nodes, j) => {
      if (j === i) return
      for (const x of nodes) {
        if (Math.abs(dot(p.n, x) - p.d) > tol) continue
        const q = to2(p, x)
        if (polys.some((poly) => inPolygon(q, poly, tol))) pts.push(q)
      }
    })
    return pts
  })
}

/** Sorted values, those within `tol` of the previous one dropped. */
function distinct(values: number[], tol: number): number[] {
  const s = [...values].sort((a, b) => a - b), out: number[] = []
  for (const x of s) if (!out.length || x - out[out.length - 1] > tol) out.push(x)
  return out
}

/** Each gap divided so no part exceeds the size `sizeAt(a, b)` gives for it. */
function subdivide(lines: number[], sizeAt: (a: number, b: number) => number): number[] {
  const out: number[] = [lines[0]]
  for (let i = 0; i + 1 < lines.length; i++) {
    const a = lines[i], b = lines[i + 1], h = sizeAt(a, b)
    const n = h > 0 && Number.isFinite(h) ? Math.max(1, Math.ceil((b - a) / h - 1e-9)) : 1
    for (let k = 1; k < n; k++) out.push(a + ((b - a) * k) / n)
    out.push(b)
  }
  return out
}

/** Where segments a–b and c–d cross (parameters strictly inside both), or null. */
function crossing(a: P2, b: P2, c: P2, d: P2): P2 | null {
  const r: P2 = [b[0] - a[0], b[1] - a[1]], s: P2 = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0]
  if (Math.abs(den) < 1e-15) return null
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, w = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den
  return t > 1e-9 && t < 1 - 1e-9 && w > -1e-9 && w < 1 + 1e-9 ? [a[0] + t * r[0], a[1] + t * r[1]] : null
}

/** A convex polygon clipped to `lo ≤ v ≤ hi`. */
function clipV(poly: P2[], lo: number, hi: number): P2[] {
  const half = (pts: P2[], keep: (q: P2) => number): P2[] => {
    const res: P2[] = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], fa = keep(a), fb = keep(b)
      if (fa >= 0) res.push(a)
      if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); res.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]) }
    }
    return res
  }
  return half(half(poly, (q) => q[1] - lo), (q) => hi - q[1])
}

/** Corner quality of a convex polygon: the smallest sine of its corner angles (0 for a straight or reflex corner). */
function quality(pts: P2[]): number {
  let q = 1
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length]
    const e1: P2 = [b[0] - p[0], b[1] - p[1]], e0: P2 = [a[0] - p[0], a[1] - p[1]]
    const c = e1[0] * e0[1] - e1[1] * e0[0], l = Math.hypot(...e1) * Math.hypot(...e0)
    q = Math.min(q, l > 0 ? c / l : 0)
  }
  return Math.max(q, 0)
}

const QUAD_MIN = 0.25
interface Split { parts: number[][]; q: number; tris: number }
/** A convex polygon (indices into `pts`, counter-clockwise) as quads and triangles: acceptable corners first, then fewest triangles (quad mode), then best corners. */
function decompose(idx: number[], pts: P2[], quads: boolean): Split {
  const q = (ix: number[]) => quality(ix.map((i) => pts[i]))
  const better = (a: Split, b: Split) => {
    const oa = a.q >= QUAD_MIN * 0.5, ob = b.q >= QUAD_MIN * 0.5
    if (oa !== ob) return oa
    if (quads && a.tris !== b.tris) return a.tris < b.tris
    return a.q > b.q
  }
  if (idx.length === 3) return { parts: [idx], q: q(idx), tris: 1 }
  let best: Split | null = null
  if (idx.length === 4 && quads) { const qq = q(idx); if (qq >= QUAD_MIN) return { parts: [idx], q: qq, tris: 0 }; best = { parts: [idx], q: qq, tris: 0 } }
  const k = idx.length
  for (let i = 0; i < k; i++) for (let j = i + 2; j < k; j++) {
    if (i === 0 && j === k - 1) continue
    const left = decompose(idx.slice(i, j + 1), pts, quads), right = decompose([...idx.slice(j), ...idx.slice(0, i + 1)], pts, quads)
    const cand = { parts: [...left.parts, ...right.parts], q: Math.min(left.q, right.q), tris: left.tris + right.tris }
    if (!best || better(cand, best)) best = cand
  }
  return best!
}

/** Node lookup by position (existing nodes first), within `tol`. */
class NodeGrid {
  // Cells of side 2 tol keyed by a numeric hash (collisions only cost a distance check); a point's neighbours are in the 8 cells
  // around the cell corner nearest it.
  private cells = new Map<number, number[]>()
  private h: number
  private tol: number
  private coords: (id: number) => V3
  constructor(tol: number, coords: (id: number) => V3) { this.tol = tol; this.h = 2 * tol; this.coords = coords }
  private static hash(i: number, j: number, k: number) { return ((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) | 0 }
  add(id: number, x: V3) {
    const key = NodeGrid.hash(Math.floor(x[0] / this.h), Math.floor(x[1] / this.h), Math.floor(x[2] / this.h))
    const c = this.cells.get(key)
    if (c) c.push(id); else this.cells.set(key, [id])
  }
  find(x: V3): number | undefined {
    const b = x.map((v) => Math.round(v / this.h) - 1)
    for (let i = 0; i <= 1; i++) for (let j = 0; j <= 1; j++) for (let k = 0; k <= 1; k++) {
      const c = this.cells.get(NodeGrid.hash(b[0] + i, b[1] + j, b[2] + k))
      if (c) for (const id of c) { const p = this.coords(id); if (Math.abs(p[0] - x[0]) <= this.tol && Math.abs(p[1] - x[1]) <= this.tol && Math.abs(p[2] - x[2]) <= this.tol && len(sub(p, x)) <= this.tol) return id }
    }
    return undefined
  }
}

function meshPlanes(model: Model, planes: Plane[], extra: P2[][], meets: [V3, V3][][], tol: number) {
  const problems: MeshProblem[] = []
  const nodes = new Map(model.nodes), elements = new Map(model.elements)
  const nextIds = { ...model.nextIds }, geomTransfs = new Map(model.geomTransfs)
  const grid = new NodeGrid(tol, (id) => v3(nodes.get(id)!.coords))
  for (const n of model.nodes.values()) grid.add(n.id, v3(n.coords))
  const nodeAt = (x: V3): number => {
    const found = grid.find(x)
    if (found !== undefined) return found
    const id = nextIds.node++
    const c = x.map((v) => (Math.abs(v) < tol ? 0 : Number(v.toPrecision(12))))
    nodes.set(id, { id, coords: c })
    grid.add(id, c as V3)
    return id
  }
  const pieces = new Map<number, number[]>()
  const planeNodes: V3[][] = [], planeNodeIds: number[][] = []
  // Member id → nodes to split it at.
  const splits = new Map<number, Set<number>>()
  const members = [...model.elements.values()].filter(isMember)
  const endsOf = new Map(members.map((e) => [e.id, [model.nodes.get(e.nodes[0])?.coords, model.nodes.get(e.nodes[1])?.coords].map((c) => (c ? v3(c) : null))]))
  const memberEnds = (e: ElementEntity) => endsOf.get(e.id)!

  planes.forEach((p, pi) => {
    const polys = p.areas.map((g) => ({ g, outline: g.outline.map((x) => to2(p, x)), holes: g.holes.map((h) => h.map((x) => to2(p, x))) }))
    const inAny = (q: P2) => polys.some((poly) => inPolygon(q, poly.outline, tol))
    const us: number[] = [], vs: number[] = [], cuts: [P2, P2][] = []
    const hard = (q: P2) => { us.push(q[0]); vs.push(q[1]) }
    for (const poly of polys) for (const q of [...poly.outline, ...poly.holes.flat()]) hard(q)
    for (const n of model.nodes.values()) {
      const x = v3(n.coords)
      if (Math.abs(dot(p.n, x) - p.d) <= tol) { const q = to2(p, x); if (inAny(q)) hard(q) }
    }
    const edges = polys.flatMap((poly) => [poly.outline, ...poly.holes].flatMap((loop) => loop.map((a, i): [P2, P2] => [a, loop[(i + 1) % loop.length]])))
    // A line the mesh must follow (a member in the plane, where another plane's area meets this one): a u or v line when aligned,
    // else a cut, with where it crosses an outline and its ends inside an area as points. False when it misses every area.
    const follow = (A: P2, B: P2): boolean => {
      const xs = edges.map(([c, d]) => crossing(A, B, c, d)).filter((q): q is P2 => !!q)
      const ts = [0, ...xs.map((q) => Math.hypot(q[0] - A[0], q[1] - A[1]) / (Math.hypot(B[0] - A[0], B[1] - A[1]) || 1)), 1].sort((x, y) => x - y)
      const overlaps = ts.slice(1).some((t, i) => { const m = (t + ts[i]) / 2; return inAny([A[0] + m * (B[0] - A[0]), A[1] + m * (B[1] - A[1])]) })
      if (!overlaps) return false
      for (const q of [A, B]) if (inAny(q)) hard(q)
      if (Math.abs(B[1] - A[1]) <= tol) vs.push(A[1])
      else if (Math.abs(B[0] - A[0]) <= tol) us.push(A[0])
      else { cuts.push([A, B]); xs.forEach(hard) }
      return true
    }
    for (const [a, b] of meets[pi]) follow(to2(p, a), to2(p, b))
    const inPlane: ElementEntity[] = [], crossingMembers: { e: ElementEntity; q: P2 }[] = []
    for (const e of members) {
      const [a, b] = memberEnds(e)
      if (!a || !b) continue
      const sa = dot(p.n, a) - p.d, sb = dot(p.n, b) - p.d
      if (Math.abs(sa) <= tol && Math.abs(sb) <= tol) {
        if (follow(to2(p, a), to2(p, b))) inPlane.push(e)
      } else if ((sa > tol && sb < -tol) || (sa < -tol && sb > tol)) {
        const x = add(a, scale(sub(b, a), sa / (sa - sb))), q = to2(p, x)
        if (inAny(q)) { hard(q); crossingMembers.push({ e, q }) }
      }
    }
    const sizeAlong = (k: 0 | 1) => (lo: number, hi: number) => Math.min(...polys.filter((poly) => { const xs = poly.outline.map((q) => q[k]); return Math.min(...xs) < hi - tol && Math.max(...xs) > lo + tol }).map((poly) => Number(poly.g.a.meshSize)))
    // Another plane's points on a shared line add lines after the division, so the division (and this plane's other points on that
    // line) stay as in the first pass: both planes then have the union of their points there.
    const U = distinct([...subdivide(distinct(us, tol), sizeAlong(0)), ...extra[pi].map((q) => q[0])], tol)
    const V = distinct([...subdivide(distinct(vs, tol), sizeAlong(1)), ...extra[pi].map((q) => q[1])], tol)
    const used = new Set<number>()

    for (const poly of polys) {
      const g = poly.g, quads = (g.a.shellType ?? 'quad') === 'quad', flip = dot(g.n, p.n) < 0
      const loops = [poly.outline, ...poly.holes]
      const pe = loops.flatMap((loop) => loop.map((a, i): [P2, P2] => [a, loop[(i + 1) % loop.length]]))
      const umin = Math.min(...poly.outline.map((q) => q[0])), umax = Math.max(...poly.outline.map((q) => q[0]))
      const ids: number[] = []
      const args: Record<string, unknown> = Object.fromEntries(Object.entries(g.e.args).filter(([k]) => k !== 'secTag' && !(AREA_ONLY_KEYS as readonly string[]).includes(k)))
      const put = (corners: P2[]) => {
        let nodeIds = corners.map((q) => nodeAt(to3(p, q)))
        if (new Set(nodeIds).size !== nodeIds.length) return
        if (flip) nodeIds = nodeIds.reverse()
        nodeIds.forEach((n) => used.add(n))
        const id = ids.length ? nextIds.element++ : g.e.id
        elements.set(id, { id, eleType: nodeIds.length === 4 ? 'ShellMITC4' : 'ShellDKGT', nodes: nodeIds, args: { secTag: g.a.secTag, ...args, meshOf: g.e.id } })
        ids.push(id)
      }
      for (let i = 0; i + 1 < U.length; i++) {
        const u0 = U[i], u1 = U[i + 1]
        if (u1 <= umin + tol || u0 >= umax - tol) continue
        const span = (seg: [P2, P2]) => {
          const [a, b] = seg[0][0] <= seg[1][0] ? seg : [seg[1], seg[0]]
          if (b[0] - a[0] <= tol || a[0] > u0 + tol || b[0] < u1 - tol) return null
          const f = (u: number) => a[1] + ((u - a[0]) / (b[0] - a[0])) * (b[1] - a[1])
          const l = f(u0), r = f(u1)
          return { l, r, m: (l + r) / 2 }
        }
        const sides = pe.map(span).filter((s): s is NonNullable<typeof s> => !!s).sort((x, y) => x.m - y.m)
        if (sides.length % 2) { problems.push({ severity: 'error', message: `Area ${g.e.id} could not be meshed (its outline crosses itself near u = ${((u0 + u1) / 2).toPrecision(4)}).` }); break }
        const splitters = cuts.map(span).filter((s): s is NonNullable<typeof s> => !!s)
        for (let k = 0; k < sides.length; k += 2) {
          const lo = sides[k], hi = sides[k + 1]
          const inner = splitters.filter((s) => s.m > lo.m + tol && s.m < hi.m - tol).sort((x, y) => x.m - y.m)
          const bounds = [lo, ...inner, hi]
          for (let b = 0; b + 1 < bounds.length; b++) {
            const L = bounds[b], H = bounds[b + 1]
            const band: P2[] = [[u0, L.l], [u1, L.r], [u1, H.r], [u0, H.l]]
            const vlo = Math.min(L.l, L.r), vhi = Math.max(H.l, H.r)
            for (let j = 0; j + 1 < V.length; j++) {
              if (V[j + 1] <= vlo + tol || V[j] >= vhi - tol) continue
              const piece = clipV(band, V[j], V[j + 1]).filter((q, m, arr) => { const r = arr[(m + 1) % arr.length]; return Math.hypot(q[0] - r[0], q[1] - r[1]) > tol })
              if (piece.length < 3) continue
              let area2 = 0
              for (let m = 0; m < piece.length; m++) { const a = piece[m], c = piece[(m + 1) % piece.length]; area2 += a[0] * c[1] - c[0] * a[1] }
              if (area2 <= tol * (u1 - u0)) continue
              const split = piece.length === 3 || (piece.length === 4 && quads && quality(piece) >= QUAD_MIN) ? { parts: [piece.map((_, m) => m)] } : decompose(piece.map((_, m) => m), piece, quads)
              for (const part of split.parts) {
                if (!quads && part.length === 4) { const d = decompose(part, piece, false); for (const t of d.parts) put(t.map((m) => piece[m])) }
                else put(part.map((m) => piece[m]))
              }
            }
          }
        }
      }
      // The first piece took the area's id; an area that made none is left out.
      if (ids.length) pieces.set(g.e.id, ids)
      else { elements.delete(g.e.id); problems.push({ severity: 'error', message: `Area ${g.e.id} produced no shells.` }) }
    }
    planeNodes.push([...used].map((id) => v3(nodes.get(id)!.coords)))
    planeNodeIds.push([...used])

    // Members in the plane split at the mesh nodes on them; members crossing it at the crossing.
    const meshPts = [...used].map((id) => ({ id, q: to2(p, v3(nodes.get(id)!.coords)) }))
    // Mesh nodes bucketed by u and by v, so a member along a mesh line only looks at the nodes on that line.
    const bucket = (k: 0 | 1) => { const m = new Map<number, typeof meshPts>(); for (const x of meshPts) { const key = Math.round(x.q[k] / tol), list = m.get(key); if (list) list.push(x); else m.set(key, [x]) } return m }
    const byU = bucket(0), byV = bucket(1)
    const near = (m: Map<number, typeof meshPts>, v: number) => { const key = Math.round(v / tol); return [...(m.get(key - 1) ?? []), ...(m.get(key) ?? []), ...(m.get(key + 1) ?? [])] }
    for (const e of inPlane) {
      const [a, b] = memberEnds(e)
      const A = to2(p, a!), B = to2(p, b!), d: P2 = [B[0] - A[0], B[1] - A[1]], L2 = d[0] * d[0] + d[1] * d[1]
      const candidates = Math.abs(d[1]) <= tol ? near(byV, A[1]) : Math.abs(d[0]) <= tol ? near(byU, A[0]) : meshPts
      for (const { id, q } of candidates) {
        if (id === e.nodes[0] || id === e.nodes[1]) continue
        const t = ((q[0] - A[0]) * d[0] + (q[1] - A[1]) * d[1]) / L2
        if (t > 1e-9 && t < 1 - 1e-9 && Math.hypot(A[0] + t * d[0] - q[0], A[1] + t * d[1] - q[1]) <= tol) splits.set(e.id, (splits.get(e.id) ?? new Set()).add(id))
      }
    }
    for (const { e, q } of crossingMembers) {
      const id = grid.find(to3(p, q))
      if (id !== undefined && used.has(id) && !e.nodes.includes(id)) splits.set(e.id, (splits.get(e.id) ?? new Set()).add(id))
    }
  })

  // A hand-meshed shell beside an area: mesh nodes inside one of its edges are hanging (the shell doesn't use them).
  const meshNodes = new Set(planeNodeIds.flat())
  for (const sh of model.elements.values()) {
    if (!isShell(sh.eleType) || !sh.nodes.some((n) => meshNodes.has(n))) continue
    const c = sh.nodes.map((n) => model.nodes.get(n)?.coords).filter((x): x is number[] => !!x).map(v3)
    if (c.length !== sh.nodes.length) continue
    const lo = [0, 1, 2].map((k) => Math.min(...c.map((x) => x[k])) - tol), hi = [0, 1, 2].map((k) => Math.max(...c.map((x) => x[k])) + tol)
    let hangingAt = 0
    for (const id of meshNodes) {
      if (sh.nodes.includes(id)) continue
      const x = v3(nodes.get(id)!.coords)
      if (x.some((v, k) => v < lo[k] || v > hi[k])) continue
      if (c.some((a, k) => { const b = c[(k + 1) % c.length], d = sub(b, a), t = dot(sub(x, a), d) / dot(d, d); return t > 1e-9 && t < 1 - 1e-9 && len(sub(add(a, scale(d, t)), x)) <= tol })) hangingAt++
    }
    if (hangingAt) problems.push({ severity: 'warning', message: `Shell ${sh.id} meets an area's mesh with ${hangingAt} node${hangingAt > 1 ? 's' : ''} inside its edges that it doesn't connect to (draw it as an area too, or mesh it to match).` })
  }

  for (const [eid, at] of [...splits].sort((x, y) => x[0] - y[0])) {
    const e = elements.get(eid)!
    const a = v3(nodes.get(e.nodes[0])!.coords), b = v3(nodes.get(e.nodes[1])!.coords), d = sub(b, a), L2 = dot(d, d)
    const chain = [e.nodes[0], ...[...at].map((id) => ({ id, t: dot(sub(v3(nodes.get(id)!.coords), a), d) / L2 })).sort((x, y) => x.t - y.t).map((x) => x.id), e.nodes[1]]
    const ids: number[] = []
    for (let k = 0; k + 1 < chain.length; k++) {
      const id = k === 0 ? e.id : nextIds.element++
      const args = pieceArgs(e, k, chain.length - 1, geomTransfs, nextIds, model.config?.ndm ?? 3)
      elements.set(id, { ...e, id, nodes: [chain[k], chain[k + 1]], args: k === 0 ? args : { ...args, meshOf: meshOwner(e) } })
      ids.push(id)
    }
    pieces.set(e.id, ids)
  }

  return { model: { ...model, nodes, elements, nextIds, geomTransfs, patterns: remapLoads(model.patterns, pieces) }, problems, pieces, planeNodes }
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
