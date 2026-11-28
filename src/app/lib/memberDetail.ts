import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { SceneIndex } from '@/app/components/r3f/sceneIndex'
import { sectionForces } from '@/app/components/r3f/diagrams'
import type { ElementEntity } from '@/app/types/model'

export type DetailCat = 'force' | 'moment' | 'length'
export interface DetailSeries { key: string; label: string; cat: DetailCat; values: Float64Array }
export interface MemberDetail {
  length: number
  /** Station positions from end i, `n + 1` of them. */
  x: Float64Array
  series: DetailSeries[]
  /** Why the deflection is only approximate, when it is. */
  note?: string
}

/** Max and min of a series with where they occur. */
export function seriesExtremes(x: Float64Array, v: Float64Array) {
  let hi = 0, lo = 0
  for (let k = 1; k < v.length; k++) { if (v[k] > v[hi]) hi = k; if (v[k] < v[lo]) lo = k }
  return { max: { x: x[hi], value: v[hi] }, min: { x: x[lo], value: v[lo] } }
}

/** Linear interpolation of a series at `at` (stations are evenly spaced). */
export function seriesAt(x: Float64Array, v: Float64Array, at: number): number {
  const n = x.length - 1, L = x[n]
  if (!(L > 0)) return v[0]
  const t = Math.min(n, Math.max(0, (at / L) * n)), k = Math.min(n - 1, Math.floor(t))
  return v[k] + (t - k) * (v[k + 1] - v[k])
}

/**
 * N, V, M (and in 3D Vz, My, T) along a two-node beam-column from its recorded end forces and member load, as the force diagrams draw
 * them (same signs: tension, sagging positive), and its deflection in local y (and z): the Hermite cubic of the end displacements and
 * rotations plus, for an elastic member with a uniform load, the fixed-end bulge w x²(L − x)² / 24EI, which together are the exact
 * small-displacement shape. A fiber member gets the cubic alone. Null for anything else (trusses, shells, walls, elements without a force recorder).
 */
export function memberDetail(index: SceneIndex, layout: RunLayout, row: Float64Array, element: ElementEntity, n = 60): MemberDetail | null {
  const e = index.elementIds.indexOf(element.id)
  const force = layout.columns.force.get(element.id)
  if (e < 0 || !force || index.elementKind[e] !== 'beam' || index.elementNodes[e].length !== 2) return null
  const [ra, rb] = index.elementNodes[e], c = index.nodeCoords, ndm3 = index.ndm === 3
  const L = Math.hypot(c[rb * 3] - c[ra * 3], c[rb * 3 + 1] - c[ra * 3 + 1], c[rb * 3 + 2] - c[ra * 3 + 2])
  if (!(L > 1e-12)) return null
  const fr = index.elementFrames.subarray(e * 9, e * 9 + 9)
  const f = (l: string) => { const k = force.labels.indexOf(l); return k < 0 ? 0 : row[force.offset + k] }
  const x = Float64Array.from({ length: n + 1 }, (_, k) => (k / n) * L)
  const series: DetailSeries[] = []
  const add = (key: string, label: string, cat: DetailCat, at: (s: number) => number) => series.push({ key, label, cat, values: x.map(at) })

  const wx = f('wx'), wy = f('wy'), wz = f('wz')
  const fx = f('Ni'), vy = f(ndm3 ? 'Vyi' : 'Vi'), mz = f(ndm3 ? 'Mzi' : 'Mi')
  add('N', 'N', 'force', (s) => sectionForces(fx, vy, mz, { wx, wy }, s).n)
  add('V', ndm3 ? 'Vy' : 'V', 'force', (s) => sectionForces(fx, vy, mz, { wx, wy }, s).v)
  add('M', ndm3 ? 'Mz' : 'M', 'moment', (s) => sectionForces(fx, vy, mz, { wx, wy }, s).m)
  if (ndm3) {
    const vz = f('Vzi'), my = -f('Myi')
    add('Vz', 'Vz', 'force', (s) => sectionForces(fx, vz, my, { wx, wy: wz }, s).v)
    add('My', 'My', 'moment', (s) => sectionForces(fx, vz, my, { wx, wy: wz }, s).m)
    const t = -f('Ti')
    add('T', 'T', 'moment', () => t)
  }

  // Deflection: end displacements and rotations in the local frame (rotation about local y bends x–z with dw/dx = −θy).
  const disp = (r: number) => {
    const d = layout.columns.disp.get(index.nodeIds[r])
    const g = (l: string) => { const k = d ? d.labels.indexOf(l) : -1; return k < 0 ? NaN : row[d!.offset + k] }
    return { u: [g('dx'), g('dy'), ndm3 ? g('dz') : 0], r: [ndm3 ? g('rx') : 0, ndm3 ? g('ry') : 0, g('rz')] }
  }
  const A = disp(ra), B = disp(rb)
  const loc = (v: number[], axis: number) => v[0] * fr[axis * 3] + v[1] * fr[axis * 3 + 1] + v[2] * fr[axis * 3 + 2]
  if ([...A.u, ...B.u].some(Number.isNaN)) return { length: L, x, series }
  const rotOk = ![A.r[2], B.r[2], ...(ndm3 ? [A.r[1], B.r[1]] : [])].some(Number.isNaN)
  const elastic = element.eleType === 'ElasticBeamColumn'
  const E = Number(element.args.E), Iz = Number(element.args.Iz), Iy = Number(element.args.Iy)
  const bulge = (w: number, EI: number) => (s: number) => (elastic && EI > 0 && w ? (w * s * s * (L - s) ** 2) / (24 * EI) : 0)
  const shape = (a: number, b: number, ta: number, tb: number, extra: (s: number) => number) => (s: number) => {
    const t = s / L
    if (!rotOk) return a + t * (b - a)
    return a * (1 - 3 * t * t + 2 * t ** 3) + ta * L * (t - 2 * t * t + t ** 3) + b * (3 * t * t - 2 * t ** 3) + tb * L * (-t * t + t ** 3) + extra(s)
  }
  add('dy', ndm3 ? 'δy' : 'δ', 'length', shape(loc(A.u, 1), loc(B.u, 1), loc(A.r, 2), loc(B.r, 2), bulge(wy, E * Iz)))
  if (ndm3) add('dz', 'δz', 'length', shape(loc(A.u, 2), loc(B.u, 2), -loc(A.r, 1), -loc(B.r, 1), bulge(wz, E * Iy)))
  const loaded = wy !== 0 || (ndm3 && wz !== 0)
  const note = !rotOk ? 'Deflection interpolated linearly (end rotations not recorded).' : loaded && !elastic ? 'Deflection from end displacements and rotations only (member-load bulge needs an elastic section).' : undefined
  return { length: L, x, series, ...(note ? { note } : {}) }
}
