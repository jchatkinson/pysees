import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { SceneIndex } from '@/app/components/r3f/sceneIndex'
import { isShell } from '@/app/lib/commands/tables'
import type { Model } from '@/app/types/model'

/**
 * A section cut: a plane through the model. `level`: horizontal at `at` (z in 3D, y in 2D); `x` / `y`: the plane x = at or y = at;
 * `line`: the vertical plane through two plan points (3D). `elements`: only these (the selection when the cut was made); absent = all.
 */
export interface SectionCut {
  id: number
  name: string
  kind: 'level' | 'x' | 'y' | 'line'
  at?: number
  line?: [[number, number], [number, number]]
  elements?: number[]
}

type V3 = [number, number, number]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]]

/** The cut's plane (a point and unit normal, pointing to its positive side) and its local axes: 1 the normal (P, T), then 2 and 3. */
export function cutPlane(cut: SectionCut, ndm: 2 | 3): { point: V3; normal: V3; axes: [V3, V3, V3] } | null {
  const up: V3 = ndm === 3 ? [0, 0, 1] : [0, 1, 0]
  const at = cut.at ?? 0
  if (cut.kind === 'level') return { point: ndm === 3 ? [0, 0, at] : [0, at, 0], normal: up, axes: [up, [1, 0, 0], ndm === 3 ? [0, 1, 0] : [0, 0, 1]] }
  if (cut.kind === 'x') return { point: [at, 0, 0], normal: [1, 0, 0], axes: [[1, 0, 0], ndm === 3 ? [0, 1, 0] : [0, 1, 0], ndm === 3 ? [0, 0, 1] : [0, 0, 1]] }
  if (cut.kind === 'y' && ndm === 3) return { point: [0, at, 0], normal: [0, 1, 0], axes: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]] }
  if (cut.kind === 'line' && ndm === 3 && cut.line) {
    const [[x0, y0], [x1, y1]] = cut.line, L = Math.hypot(x1 - x0, y1 - y0)
    if (!(L > 0)) return null
    const along: V3 = [(x1 - x0) / L, (y1 - y0) / L, 0], normal: V3 = [-along[1], along[0], 0]
    return { point: [x0, y0, 0], normal, axes: [normal, along, [0, 0, 1]] }
  }
  return null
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
  /** Elements the cut passes that it cannot include (stud walls, diaphragms, links), by type. */
  skipped: Record<string, number>
}

/**
 * The forces across a cut at one result row. A beam-column or truss the plane crosses is cut where it crosses (end forces plus its uniform load
 * up to there, the same free body as the diagrams). A shell belongs to the side its centroid is on, and the cut follows element edges there: the
 * forces between shells on opposite sides are their recorded nodal forces at the nodes they share across the plane, which is exact
 * equilibrium (a node on the plane counts with the negative side). Moments are about the centroid of the crossing points.
 */
export function sectionCut(model: Pick<Model, 'elements'>, index: SceneIndex, layout: RunLayout, row: Float64Array, cut: SectionCut): CutResult | null {
  const plane = cutPlane(cut, index.ndm)
  if (!plane) return null
  const c = index.nodeCoords, ndm3 = index.ndm === 3
  let extent = 0
  for (let k = 0; k < c.length; k++) extent = Math.max(extent, Math.abs(c[k]))
  const tol = 1e-9 * Math.max(1, extent)
  const pos = (r: number): V3 => [c[r * 3], c[r * 3 + 1], c[r * 3 + 2]]
  const side = (r: number) => dot(sub(pos(r), plane.point), plane.normal) > tol
  const only = cut.elements ? new Set(cut.elements) : null
  const parts: { at: V3; f: V3; m: V3 }[] = []
  let frames = 0, shells = 0
  const skipped: Record<string, number> = {}

  index.elementIds.forEach((id, e) => {
    if (only && !only.has(id)) return
    const rows = index.elementNodes[e], kind = index.elementKind[e]
    const sides = rows.map(side)
    if (sides.every((s) => s === sides[0])) return
    const el = model.elements.get(id)
    const force = layout.columns.force.get(id)
    const f = (l: string) => { const k = force ? force.labels.indexOf(l) : -1; return k < 0 ? 0 : row[force!.offset + k] }
    if ((kind === 'beam' || kind === 'truss') && rows.length === 2 && force) {
      const [a, b] = rows, pa = pos(a), pb = pos(b)
      const da = dot(sub(pa, plane.point), plane.normal), db = dot(sub(pb, plane.point), plane.normal)
      const t = Math.min(1, Math.max(0, da / (da - db))), at = add(pa, sub(pb, pa), t)
      // +1 when end i is on the negative side: the force on the i-side part is then the one on the negative side.
      const sign = sides[0] ? -1 : 1
      frames++
      if (kind === 'truss') {
        // Global force on the element at j; the j-side part pulls the i-side part with it.
        const fj: V3 = ndm3 ? [f('Fxj'), f('Fyj'), f('Fzj')] : [f('Nj'), f('Vj'), 0]
        parts.push({ at, f: [sign * fj[0], sign * fj[1], sign * fj[2]], m: [0, 0, 0] })
        return
      }
      const fr = index.elementFrames.subarray(e * 9, e * 9 + 9)
      const ex: V3 = [fr[0], fr[1], fr[2]], ey: V3 = [fr[3], fr[4], fr[5]], ez: V3 = [fr[6], fr[7], fr[8]]
      const x = t * Math.hypot(...sub(pb, pa))
      const fi: V3 = [f('Ni'), f(ndm3 ? 'Vyi' : 'Vi'), ndm3 ? f('Vzi') : 0], mi: V3 = ndm3 ? [f('Ti'), f('Myi'), f('Mzi')] : [0, 0, f('Mi')]
      const w: V3 = [f('wx'), f('wy'), f('wz')]
      // Free body from i to the cut (local): forces f_i + w x and the cut force sum to zero, and so do moments about the cut point.
      const fc: V3 = [-(fi[0] + w[0] * x), -(fi[1] + w[1] * x), -(fi[2] + w[2] * x)]
      const mc: V3 = [-mi[0], -(mi[1] + x * fi[2] + (x * x * w[2]) / 2), -(mi[2] - x * fi[1] - (x * x * w[1]) / 2)]
      const g = (v: V3): V3 => add(add([ex[0] * v[0], ex[1] * v[0], ex[2] * v[0]], ey, v[1]), ez, v[2])
      const F = g(fc), M = g(mc)
      parts.push({ at, f: [sign * F[0], sign * F[1], sign * F[2]], m: [sign * M[0], sign * M[1], sign * M[2]] })
      return
    }
    if (el && isShell(el.eleType) && force) {
      // The shell's side by centroid; its forces at nodes on the other side cross the cut.
      const centroid = rows.reduce<V3>((s, r) => add(s, pos(r), 1 / rows.length), [0, 0, 0])
      const positive = dot(sub(centroid, plane.point), plane.normal) > tol
      shells++
      rows.forEach((r, k) => {
        if (sides[k] === positive) return
        const n = k + 1, fe: V3 = [f(`Fx${n}`), f(`Fy${n}`), f(`Fz${n}`)], me: V3 = [f(`Mx${n}`), f(`My${n}`), f(`Mz${n}`)]
        // A positive shell pushes on a negative node with −(force on the shell); a negative shell is pushed by a positive node with +(force on it).
        const s = positive ? -1 : 1
        parts.push({ at: pos(r), f: [s * fe[0], s * fe[1], s * fe[2]], m: [s * me[0], s * me[1], s * me[2]] })
      })
      return
    }
    const type = el?.eleType ?? 'unknown'
    skipped[type] = (skipped[type] ?? 0) + 1
  })

  const point: V3 = parts.length ? parts.reduce<V3>((s, p) => add(s, p.at, 1 / parts.length), [0, 0, 0]) : plane.point
  let force: V3 = [0, 0, 0], moment: V3 = [0, 0, 0]
  for (const p of parts) { force = add(force, p.f); moment = add(add(moment, p.m), cross(sub(p.at, point), p.f)) }
  const toLocal = (v: V3): V3 => [dot(v, plane.axes[0]), dot(v, plane.axes[1]), dot(v, plane.axes[2])]
  return { force, moment, local: { force: toLocal(force), moment: toLocal(moment) }, point, frames, shells, skipped }
}
