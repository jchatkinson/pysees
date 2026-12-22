import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import { memberSpan, type SceneIndex } from '@/app/components/r3f/sceneIndex'
import { isShell } from '@/app/lib/commands/tables'
import type { Model } from '@/app/types/model'
import { extrapolateToCorners, shellGaussValues } from '@/app/lib/shellContour'
import { SHELL_RESULTANTS } from '@/app/lib/carapace/compileInputV1'
import { wallPierForces } from '@/app/lib/studWallPierForces'
import { gridSlab, type ViewMode } from '@/app/lib/editor/viewSlice'
import type { GridlineEntity } from '@/app/types/gridlines'

/**
 * A section cut. `line` (what the Section cut tool draws): planes through a line or polyline drawn in a view, each segment's plane holding
 * the segment and `toward` (the direction out of the view toward the viewer: up in a plan, the grid's normal in an elevation, +z in 2D;
 * default up, +z in 2D), so a plan line cuts vertically and a line in an elevation cuts square to it. Each segment takes what crosses it
 * within the segment, its positive side to the left as drawn (`toward` × the segment). `depth`: only crossings whose offset along `toward`
 * from the first point is in this range (an elevation's slab); absent = all. Points are [x, y] (plan, 2D) or [x, y, z]. `level`, `x`,
 * `y`: the whole plane z (y in 2D), x or y = `at`. `elements`: only these; absent = all. `shells`: cut along element edges (`edges`,
 * default: exact, from nodal forces) or through their interior on the plane (`interior`: from the stress resultants, linear between the
 * cut's edge points).
 */
export interface SectionCut {
  id: number
  name: string
  kind: 'level' | 'x' | 'y' | 'line'
  at?: number
  line?: number[][]
  toward?: [number, number, number]
  depth?: [number, number]
  elements?: number[]
  shells?: 'edges' | 'interior'
}

type V3 = [number, number, number]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]]
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const unit = (a: V3): V3 => scale(a, 1 / (Math.hypot(...a) || 1))

/** The cut's plane (a point and unit normal, pointing to its positive side) and its local axes: 1 the normal (P, T), then 2 and 3. A
 * polyline's axes are those of its chord, first point to last. */
export function cutPlane(cut: SectionCut, ndm: 2 | 3): { point: V3; normal: V3; axes: [V3, V3, V3] } | null {
  const up: V3 = ndm === 3 ? [0, 0, 1] : [0, 1, 0]
  const at = cut.at ?? 0
  if (cut.kind === 'level') return { point: ndm === 3 ? [0, 0, at] : [0, at, 0], normal: up, axes: [up, [1, 0, 0], ndm === 3 ? [0, 1, 0] : [0, 0, 1]] }
  if (cut.kind === 'x') return { point: [at, 0, 0], normal: [1, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] }
  if (cut.kind === 'y' && ndm === 3) return { point: [0, at, 0], normal: [0, 1, 0], axes: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]] }
  if (cut.kind === 'line' && cut.line && cut.line.length >= 2) {
    const a = linePoint(cut.line[0]), t = towardOf(cut), d = sub(linePoint(cut.line[cut.line.length - 1]), a), seen = sub(d, scale(t, dot(d, t)))
    if (!(Math.hypot(...seen) > 1e-12)) return null
    const along = unit(seen), normal = cross(t, along)
    return { point: a, normal, axes: [normal, along, t] }
  }
  return null
}

const linePoint = (p: number[]): V3 => [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]
const towardOf = (cut: SectionCut): V3 => (cut.toward ? unit(cut.toward) : [0, 0, 1])

/** The planes a cut is made of: one, or one per polyline segment, each limited to `s` in [0, len] along it (`first` / `last` close the
 * range at that end, so a point at a shared vertex belongs to one segment) and to the cut's `depth` along `toward`. */
interface Segment { point: V3; normal: V3; along?: V3; len?: number; first: boolean; last: boolean; toward?: V3; depth?: [number, number]; origin?: V3 }
function cutSegments(cut: SectionCut, ndm: 2 | 3): Segment[] | null {
  if (cut.kind !== 'line') { const p = cutPlane(cut, ndm); return p ? [{ point: p.point, normal: p.normal, first: true, last: true }] : null }
  if (!cut.line || cut.line.length < 2) return null
  const t = towardOf(cut), origin = linePoint(cut.line[0]), out: Segment[] = []
  for (let i = 0; i + 1 < cut.line.length; i++) {
    const a = linePoint(cut.line[i]), b = linePoint(cut.line[i + 1])
    // The segment as seen in the view (its part along `toward` dropped).
    const d = sub(b, a), seen = sub(d, scale(t, dot(d, t))), len = Math.hypot(...seen)
    if (!(len > 1e-12)) continue
    const along = scale(seen, 1 / len)
    out.push({ point: a, normal: cross(t, along), along, len, first: false, last: false, ...(cut.depth ? { toward: t, depth: cut.depth, origin } : {}) })
  }
  if (!out.length) return null
  out[0].first = true; out[out.length - 1].last = true
  return out
}

/**
 * The cut a line drawn in a view makes (without id and name), or null when it can't (a 3D view, a zero-length line). `eye` points from the
 * scene toward the viewer. A plan or 2D line: vertical planes (2D: the plane through the line, out of the screen). An elevation: the plane
 * through the line square to the elevation, limited to the grid's slab (a whole-model elevation takes everything behind the line).
 */
export function drawnCut(pts: number[][], mode: ViewMode, ndm: 2 | 3, grids: GridlineEntity[], eye: V3): Omit<SectionCut, 'id' | 'name'> | null {
  if (pts.length < 2) return null
  if (ndm === 2 || mode.kind === 'plan') {
    const line = pts.map((p) => [p[0], p[1]])
    return Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]) > 0 ? { kind: 'line', line } : null
  }
  if (mode.kind !== 'elevation') return null
  const slab = mode.gridId === null ? null : gridSlab(grids, mode.gridId, 0)
  const n: V3 = slab ? [slab.normal.x, slab.normal.y, 0] : [0, 1, 0], sign = dot(eye, n) < 0 ? -1 : 1
  const toward = scale(n, sign), line = pts.map((p) => [p[0], p[1], p[2] ?? 0])
  const d = sub(linePoint(line[1]), linePoint(line[0]))
  if (!(Math.hypot(...sub(d, scale(toward, dot(d, toward)))) > 0)) return null
  // The slab's reach on each side of the grid, as offsets along `toward` from the first point (which lies on the grid's plane).
  const depth: [number, number] | undefined = slab ? (sign > 0 ? [-slab.below, slab.above] : [-slab.above, slab.below]) : undefined
  return { kind: 'line', line, toward: toward.map((v) => v + 0) as V3, ...(depth ? { depth } : {}) }
}

export interface CutResult {
  /** Resultant force and moment the positive side applies to the negative side, about `point`, in global axes. */
  force: V3
  moment: V3
  /** The same in the cut's local axes (1 = normal: P and T; 2, 3: shears V2, V3 and moments M2, M3). */
  local: { force: V3; moment: V3 }
  /** Where the moments are taken: the centroid of the crossing points. */
  point: V3
  frames: number
  shells: number
  walls: number
  /** Elements the cut passes that it cannot include (diaphragms, links, stud walls not cut across their height), by type. */
  skipped: Record<string, number>
}

/** A cut made ready for many rows: what it crosses is fixed by the geometry, so `evaluate` only reads `columns` (row indices) of a row. */
export interface CutPlan { columns: number[]; crossing: Pick<CutResult, 'point' | 'frames' | 'shells' | 'walls' | 'skipped'>; evaluate: (row: Float64Array) => CutResult }

const CUT_VALUES = 12
/** Reads the cuts' forces from a result row as flat values, linear in the row: a response spectrum's modes and a combination's cases go
 * through it before they are combined (`mapSource`), since a combined row is unsigned and can't be summed over a cut, nor its global forces
 * turned to local axes. `cutResults` names the values again. */
export const cutReader = (plans: (CutPlan | null)[]) => (row: Float64Array): Float64Array => {
  const out = new Float64Array(CUT_VALUES * plans.length)
  plans.forEach((p, i) => { if (p) { const r = p.evaluate(row); out.set([...r.force, ...r.moment, ...r.local.force, ...r.local.moment], CUT_VALUES * i) } })
  return out
}
export const cutResults = (plans: (CutPlan | null)[], values: Float64Array): (CutResult | null)[] => plans.map((p, i) => {
  const v = (k: number) => Array.from(values.subarray(CUT_VALUES * i + 3 * k, CUT_VALUES * i + 3 * k + 3)) as V3
  return p && { force: v(0), moment: v(1), local: { force: v(2), moment: v(3) }, ...p.crossing }
})

/** One crossing's contribution at a row: a force and a moment (about `at`) on the negative side. */
type Part = (row: Float64Array) => { f: V3; m: V3 }

/**
 * The forces across a cut. A beam-column or truss the plane crosses is cut where it crosses (end forces plus its uniform load up to
 * there, the same free body as the diagrams). Shells, by `cut.shells`: along element edges (`edges`, exact: each shell belongs to the side
 * its centroid is on, and the forces between shells on opposite sides are their recorded nodal forces at the nodes they share across the
 * plane; a node on the plane counts with the negative side), or through their interior on the plane (`interior`: the stress resultants,
 * extrapolated to each shell's corners and taken linear along the cut, integrated over it). A stud wall cut across its height carries
 * its whole-wall pier forces (P, V, M at its centroid line), linear between the base and the top of the framing. Moments are about the
 * centroid of the crossing points.
 */
export function planCut(model: Pick<Model, 'elements'>, index: SceneIndex, layout: RunLayout, cut: SectionCut): CutPlan | null {
  const segments = cutSegments(cut, index.ndm)
  const plane = cutPlane(cut, index.ndm)
  if (!segments || !plane) return null
  const c = index.nodeCoords, ndm3 = index.ndm === 3
  let extent = 0
  for (let k = 0; k < c.length; k++) extent = Math.max(extent, Math.abs(c[k]))
  const tol = 1e-9 * Math.max(1, extent)
  const pos = (r: number): V3 => [c[r * 3], c[r * 3 + 1], c[r * 3 + 2]]
  const dist = (g: Segment, x: V3) => dot(sub(x, g.point), g.normal)
  // Inside a segment's range along it (a whole plane has no range).
  const within = (g: Segment, x: V3) => {
    if (g.depth) { const o = dot(sub(x, g.origin!), g.toward!); if (o < g.depth[0] - tol || o > g.depth[1] + tol) return false }
    if (!g.along) return true
    const s = dot(sub(x, g.point), g.along)
    return (g.first ? s >= -tol : s >= 0) && (g.last ? s <= g.len! + tol : s < g.len!)
  }
  const only = cut.elements ? new Set(cut.elements) : null
  const parts: { at: V3; part: Part }[] = []
  const columns = new Set<number>()
  const use = (entry: { offset: number; labels: string[] }) => entry.labels.forEach((_, k) => columns.add(entry.offset + k))
  let frames = 0, shells = 0, walls = 0
  const skipped: Record<string, number> = {}
  const skip = (type: string) => { skipped[type] = (skipped[type] ?? 0) + 1 }
  const interior = cut.shells === 'interior'

  index.elementIds.forEach((id, e) => {
    if (only && !only.has(id)) return
    const rows = index.elementNodes[e], kind = index.elementKind[e]
    if (kind === 'floor') return // a joist floor carries nothing across a cut
    const el = model.elements.get(id)
    let counted = false
    for (const g of segments) {
      const sides = rows.map((r) => dist(g, pos(r)) > tol)
      if (sides.every((s) => s === sides[0])) continue
      const force = layout.columns.force.get(id)
      const reader = (entry: { offset: number; labels: string[] }) => (row: Float64Array) => (l: string) => { const k = entry.labels.indexOf(l); return k < 0 ? 0 : row[entry.offset + k] }
      if ((kind === 'beam' || kind === 'truss') && rows.length === 2) {
        const [a, b] = rows, na = pos(a), nb = pos(b)
        // A member with rigid end offsets is cut on its deformable part; a cut through an arm carries that part's end force there.
        const span = kind === 'beam' && index.memberEnds.has(e) ? memberSpan(index, e) : null
        const pa: V3 = span ? [span.a[0], span.a[1], span.a[2]] : na, pb: V3 = span ? [span.b[0], span.b[1], span.b[2]] : nb
        const da = dist(g, pa), db = dist(g, pb)
        const t = span && da * db > 0 ? (Math.sign(da) === Math.sign(dist(g, na)) ? 1 : 0) : Math.min(1, Math.max(0, da / (da - db))), at = add(pa, sub(pb, pa), t)
        if (!within(g, at)) continue
        if (!force) { if (!counted) skip(el?.eleType ?? kind); counted = true; continue }
        use(force)
        const f = reader(force)
        // +1 when end i is on the negative side: the force on the i-side part is then the one on the negative side.
        const sign = sides[0] ? -1 : 1
        frames++
        if (kind === 'truss') {
          // Global force on the element at j; the j-side part pulls the i-side part with it.
          parts.push({ at, part: (row) => { const r = f(row), fj: V3 = ndm3 ? [r('Fxj'), r('Fyj'), r('Fzj')] : [r('Nj'), r('Vj'), 0]; return { f: scale(fj, sign), m: [0, 0, 0] } } })
          continue
        }
        const fr = index.elementFrames.subarray(e * 9, e * 9 + 9)
        const ex: V3 = [fr[0], fr[1], fr[2]], ey: V3 = [fr[3], fr[4], fr[5]], ez: V3 = [fr[6], fr[7], fr[8]]
        const x = t * Math.hypot(...sub(pb, pa))
        const glob = (v: V3): V3 => add(add(scale(ex, v[0]), ey, v[1]), ez, v[2])
        parts.push({ at, part: (row) => {
          const r = f(row)
          const fi: V3 = [r('Ni'), r(ndm3 ? 'Vyi' : 'Vi'), ndm3 ? r('Vzi') : 0], mi: V3 = ndm3 ? [r('Ti'), r('Myi'), r('Mzi')] : [0, 0, r('Mi')]
          const w: V3 = [r('wx'), r('wy'), r('wz')]
          // Free body from i to the cut (local): forces f_i + w x and the cut force sum to zero, and so do moments about the cut point.
          const fc: V3 = [-(fi[0] + w[0] * x), -(fi[1] + w[1] * x), -(fi[2] + w[2] * x)]
          const mc: V3 = [-mi[0], -(mi[1] + x * fi[2] + (x * x * w[2]) / 2), -(mi[2] - x * fi[1] - (x * x * w[1]) / 2)]
          return { f: scale(glob(fc), sign), m: scale(glob(mc), sign) }
        } })
        continue
      }
      if (kind === 'shell' && el && isShell(el.eleType)) {
        if (interior) {
          const entry = layout.columns.shell.get(id)
          const segment = shellCrossing(rows.map(pos), g, tol)
          if (!segment) continue
          // Clip to the segment's range along a polyline.
          let [u0, u1] = [0, 1]
          if (g.along) {
            const s0 = dot(sub(segment.p[0], g.point), g.along), s1 = dot(sub(segment.p[1], g.point), g.along), ds = s1 - s0
            const lo = 0, hi = g.len!
            if (Math.abs(ds) <= tol) { if (s0 < lo - tol || s0 > hi + tol) continue }
            else { const a = (lo - s0) / ds, b = (hi - s0) / ds; u0 = Math.max(0, Math.min(a, b)); u1 = Math.min(1, Math.max(a, b)) }
            if (!(u1 - u0 > 1e-12)) continue
          }
          const P0 = add(segment.p[0], sub(segment.p[1], segment.p[0]), u0), P1 = add(segment.p[0], sub(segment.p[1], segment.p[0]), u1)
          const D = sub(P1, P0), L = Math.hypot(...D), mid = add(P0, D, 0.5)
          if (!within({ ...g, along: undefined }, mid)) continue
          if (!entry) { if (!counted) skip(`${el.eleType} (no resultants recorded)`); counted = true; continue }
          use(entry)
          shells++
          const fr = index.elementFrames.subarray(e * 9, e * 9 + 9)
          const e1: V3 = [fr[0], fr[1], fr[2]], e2: V3 = [fr[3], fr[4], fr[5]], e3: V3 = [fr[6], fr[7], fr[8]]
          // The in-plane normal of the cut line, toward the positive side, in the shell's axes.
          const nu = unit(sub(g.normal, scale(e3, dot(g.normal, e3)))), nx = dot(nu, e1), ny = dot(nu, e2)
          const corners = rows.length as 3 | 4
          parts.push({ at: mid, part: (row) => {
            // Each resultant at the corners, then at the cut's two ends (along their edges), then at the clipped ends.
            const at = SHELL_RESULTANTS.map((_, k) => extrapolateToCorners(shellGaussValues(row, entry, k), corners))
            const ends = [0, 1].map((j) => { const { k, t } = segment.edge[j]; return at.map((v) => v[k] + (v[(k + 1) % corners] - v[k]) * t) })
            const lerp = (u: number) => ends[0].map((v, k) => v + (ends[1][k] - v) * u)
            const traction = ([Nx, Ny, Nxy, Mx, My, Mxy, Qx, Qy]: number[]) => {
              // On a face with outward normal ν: force (N·ν, Q·ν) and moment (−(Mxy νx + My νy), Mx νx + Mxy νy) per unit length.
              const t: V3 = [Nx * nx + Nxy * ny, Nxy * nx + Ny * ny, Qx * nx + Qy * ny], m: V3 = [-(Mxy * nx + My * ny), Mx * nx + Mxy * ny, 0]
              return { t: add(add(scale(e1, t[0]), e2, t[1]), e3, t[2]), m: add(scale(e1, m[0]), e2, m[1]) }
            }
            const a = traction(lerp(u0)), b = traction(lerp(u1))
            // Linear along the cut: ∫ t ds = L (a + b) / 2; about P0, ∫ (r − P0) × t ds = L D × (a / 6 + b / 3); then moved to the midpoint.
            const f = scale(add(a.t, b.t), L / 2)
            const m = add(scale(add(a.m, b.m), L / 2), cross(D, add(scale(a.t, 1 / 6), b.t, 1 / 3)), L)
            return { f, m: add(m, cross(sub(P0, mid), f)) } // about the midpoint
          } })
          continue
        }
        // Edges: the shell's side by centroid (within the segment's range); its forces at nodes on the other side cross the cut.
        const centroid = rows.reduce<V3>((s, r) => add(s, pos(r), 1 / rows.length), [0, 0, 0])
        if (!within(g, centroid)) continue
        if (!force) { if (!counted) skip(el.eleType); counted = true; continue }
        use(force)
        const f = reader(force)
        const positive = dist(g, centroid) > tol
        shells++
        rows.forEach((r, k) => {
          if (sides[k] === positive) return
          const n = k + 1
          // A positive shell pushes on a negative node with −(force on the shell); a negative shell is pushed by a positive node with +(force on it).
          const s = positive ? -1 : 1
          parts.push({ at: pos(r), part: (row) => { const q = f(row); return { f: scale([q(`Fx${n}`), q(`Fy${n}`), q(`Fz${n}`)], s), m: scale([q(`Mx${n}`), q(`My${n}`), q(`Mz${n}`)], s) } } })
        })
        continue
      }
      if (kind === 'wall' && el) {
        const w = index.studWalls.find((x) => x.e === e), entry = layout.columns.studWall.get(id)
        const corner = (k: number) => pos(index.nodeIndex.get(el.nodes[k])!)
        const o = corner(0), ex = unit(sub(corner(1), o)), ey = unit(sub(corner(3), o)), across = dot(ey, g.normal)
        // Only across its height (a horizontal cut through a vertical wall).
        if (!w || Math.abs(across) < 1 - 1e-6) { if (!counted) skip('studWall (not cut across its height)'); counted = true; continue }
        const h = -dist(g, o) / across, xc = w.layout.length / 2, at = add(add(o, ex, xc), ey, h)
        if (!within(g, at)) continue
        if (!entry) { if (!counted) skip('studWall (forces not recorded)'); counted = true; continue }
        use(entry)
        walls++
        const t = h / w.layout.height, sign = Math.sign(across), normal = cross(ex, ey)
        parts.push({ at, part: (row) => {
          const [p] = wallPierForces(w.layout, entry.labels, (k) => row[entry.offset + k], 'wall')
          if (!p) return { f: [0, 0, 0], m: [0, 0, 0] }
          // Tension P pulls the part below up; V is the shear the part above passes down (+x for a +x load at the top); M about xc.
          const P = t <= 1 ? p.p[0] + (p.p[1] - p.p[0]) * t : p.p[1], M = p.m[0] + (p.m[1] - p.m[0]) * t
          return { f: scale(add(scale(ey, P), ex, p.v), sign), m: scale(normal, sign * M) }
        } })
        continue
      }
      if (!counted) skip(el?.eleType ?? 'unknown')
      counted = true
    }
  })

  const point: V3 = parts.length ? parts.reduce<V3>((s, p) => add(s, p.at, 1 / parts.length), [0, 0, 0]) : plane.point
  const toLocal = (v: V3): V3 => [dot(v, plane.axes[0]), dot(v, plane.axes[1]), dot(v, plane.axes[2])]
  const crossing = { point, frames, shells, walls, skipped }
  return {
    columns: [...columns].sort((a, b) => a - b),
    crossing,
    evaluate: (row) => {
      let force: V3 = [0, 0, 0], moment: V3 = [0, 0, 0]
      for (const { at, part } of parts) { const { f, m } = part(row); force = add(force, f); moment = add(add(moment, m), cross(sub(at, point), f)) }
      return { force, moment, local: { force: toLocal(force), moment: toLocal(moment) }, ...crossing }
    },
  }
}

/** The forces across a cut at one result row (`planCut` then `evaluate`). */
export function sectionCut(model: Pick<Model, 'elements'>, index: SceneIndex, layout: RunLayout, row: Float64Array, cut: SectionCut): CutResult | null {
  return planCut(model, index, layout, cut)?.evaluate(row) ?? null
}

/** Where a plane crosses a shell: its two points (from the negative side's edge into the positive one, then out), each on an edge
 * `k` → `k + 1` at `t`. Null when the shell doesn't straddle the plane. */
function shellCrossing(corners: V3[], g: Segment, tol: number): { p: [V3, V3]; edge: [{ k: number; t: number }, { k: number; t: number }] } | null {
  const d = corners.map((x) => dot(sub(x, g.point), g.normal))
  const hits: { p: V3; k: number; t: number }[] = []
  for (let k = 0; k < corners.length; k++) {
    const a = d[k], b = d[(k + 1) % corners.length]
    if ((a > tol) === (b > tol)) continue
    const t = Math.min(1, Math.max(0, a / (a - b)))
    hits.push({ p: add(corners[k], sub(corners[(k + 1) % corners.length], corners[k]), t), k, t })
  }
  if (hits.length !== 2) return null
  return { p: [hits[0].p, hits[1].p], edge: [{ k: hits[0].k, t: hits[0].t }, { k: hits[1].k, t: hits[1].t }] }
}
