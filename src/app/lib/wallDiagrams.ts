import type { DiagramType } from '@/app/types/resultsView'
import { add, len, scale as times, sub, type V3 } from '@/app/lib/areas'
import { PIER_VALUES, type WallPier } from '@/app/lib/wallPiers'

/** Per result: which pier force it draws, the pier axis it is offset along (its own plane for P, V2, M3 and T; out of it for V3 and M2) and to which side of
 * it a positive value goes. A moment is on the tension side, as a member's: +M3 leans the part below toward +2, +M2 toward −3. */
const DRAWN: Record<DiagramType, { force: number; axis: 1 | 2; side: 1 | -1 }> = {
  axial: { force: 0, axis: 1, side: 1 }, shear: { force: 1, axis: 1, side: 1 }, shearZ: { force: 2, axis: 2, side: 1 },
  torsion: { force: 3, axis: 1, side: 1 }, momentY: { force: 4, axis: 2, side: 1 }, moment: { force: 5, axis: 1, side: -1 },
}

/** Floats of `fill` and of `lines` per wall: two triangles; the centreline, both ends and the curve. */
export const WALL_FILL = 18, WALL_LINES = 24
export interface WallDiagram { fill: Float32Array; color: Float32Array; lines: Float32Array; count: number; labels: { position: V3; value: number }[] }

/** The largest value of `type` over the walls, 0 when it is round-off (below 1e-6 of their largest force, or moment). */
export function wallPeak(type: DiagramType, values: ArrayLike<number>): number {
  const { force } = DRAWN[type]
  let peak = 0, largest = 0
  for (let i = 0; i < values.length; i++) {
    const v = Math.abs(values[i]), k = i % 6
    if (k === force) peak = Math.max(peak, v)
    if (k < 3 === force < 3) largest = Math.max(largest, v)
  }
  return peak > 1e-6 * largest ? peak : 0
}

/** Each wall's value of `type` at its bottom and top. */
export const wallValues = (type: DiagramType, values: ArrayLike<number>): [number, number][] =>
  Array.from({ length: values.length / PIER_VALUES }, (_, n) => [values[PIER_VALUES * n + DRAWN[type].force], values[PIER_VALUES * n + 6 + DRAWN[type].force]])

/** The length the largest value is drawn at: within a storey, and a member diagram's share of the model. */
export function wallReference(piers: WallPier[], diagonal: number): number {
  const heights = piers.map((p) => p.top.z - p.bottom.z).sort((a, b) => a - b)
  return heights.length ? Math.min(0.6 * heights[heights.length >> 1], 0.05 * diagonal) : 0
}

/** Each wall's P, V2, V3, T, M2 or M3 along the line between its edges' centroids, straight from its bottom value to its top one (exact without a load
 * on the wall between them). `values` as `pierReader` lays them out. */
export function wallDiagram(piers: WallPier[], values: ArrayLike<number>, type: DiagramType, scale: number, colors: { positive: number[]; negative: number[] }, shown: (p: WallPier) => boolean = () => true): WallDiagram {
  const out: WallDiagram = { fill: new Float32Array(WALL_FILL * piers.length), color: new Float32Array(WALL_FILL * piers.length), lines: new Float32Array(WALL_LINES * piers.length), count: 0, labels: [] }
  const { force, axis, side } = DRAWN[type]
  piers.forEach((p, n) => {
    if (!shown(p)) return
    const a = values[PIER_VALUES * n + force], b = values[PIER_VALUES * n + 6 + force]
    if (!Number.isFinite(a) || !Number.isFinite(b)) return
    const lo = p.bottom.point, hi = p.top.point, off = (at: V3, v: number) => add(at, times(p.axes[axis], side * v * scale)), oa = off(lo, a), ob = off(hi, b)
    const rgb = (v: number) => (v >= 0 ? colors.positive : colors.negative)
    // A sign change splits the diagram where it crosses the centreline.
    const zero = a * b < 0 ? add(lo, times(sub(hi, lo), a / (a - b))) : null
    const tri: [V3, number[]][] = zero ? [lo, oa, zero].map((q): [V3, number[]] => [q, rgb(a)]).concat([zero, ob, hi].map((q): [V3, number[]] => [q, rgb(b)])) : [lo, oa, hi, oa, ob, hi].map((q): [V3, number[]] => [q, rgb(a + b)])
    tri.forEach(([q, c], k) => { out.fill.set(q, WALL_FILL * out.count + 3 * k); out.color.set(c, WALL_FILL * out.count + 3 * k) })
    ;[lo, hi, lo, oa, oa, ob, ob, hi].forEach((q, k) => out.lines.set(q, WALL_LINES * out.count + 3 * k))
    out.count++
    out.labels.push({ position: oa, value: a })
    if (Math.abs(a - b) > 1e-3 * Math.max(Math.abs(a), Math.abs(b)) || len(sub(oa, ob)) === 0) out.labels.push({ position: ob, value: b })
  })
  return out
}
