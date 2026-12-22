import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { SceneIndex } from '@/app/components/r3f/sceneIndex'
import { sectionForces } from '@/app/components/r3f/diagrams'
import { memberSpan } from '@/app/components/r3f/sceneIndex'
import { armDisplacement, releasedRotations } from '@/app/lib/memberEnds'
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

/** Linear interpolation of a series at `at` (stations in increasing order; at a station repeated where two pieces join, the first). */
export function seriesAt(x: Float64Array, v: Float64Array, at: number): number {
  const n = x.length - 1
  if (!(x[n] > x[0])) return v[0]
  let lo = 0, hi = n
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (x[m] < at) lo = m; else hi = m }
  const span = x[hi] - x[lo]
  return span > 0 ? v[lo] + (Math.min(1, Math.max(0, (at - x[lo]) / span))) * (v[hi] - v[lo]) : v[lo]
}

/**
 * `memberDetail` along a whole member the analysis model split into pieces (where it meets areas or other members, or by its auto mesh):
 * the pieces' stations joined end to end from the member's first node, so N, V, M and deflection read along the member as drawn.
 */
export function memberDetailOf(index: SceneIndex, layout: RunLayout, row: Float64Array, elements: Map<number, ElementEntity>, id: number, n = 60): MemberDetail | null {
  const parts = [...elements.values()].filter((e) => e.id === id || e.args.meshOf === id)
  const first = elements.get(id)
  if (!first || parts.length < 2) return first ? memberDetail(index, layout, row, first, n) : null
  // Pieces keep the member's direction: chain them from the one starting at the member's first node.
  const next = new Map(parts.map((p) => [p.nodes[0], p]))
  const chain: ElementEntity[] = []
  for (let p: ElementEntity | undefined = first; p && chain.length < parts.length; p = next.get(p.nodes[1])) chain.push(p)
  const coords = (nodeId: number) => { const r = index.nodeIndex.get(nodeId); return r === undefined ? null : [index.nodeCoords[r * 3], index.nodeCoords[r * 3 + 1], index.nodeCoords[r * 3 + 2]] }
  const lens = chain.map((p) => { const a = coords(p.nodes[0]), b = coords(p.nodes[1]); return a && b ? Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) : 0 })
  const total = lens.reduce((s, l) => s + l, 0)
  const details = chain.map((p, k) => memberDetail(index, layout, row, p, Math.max(4, Math.round((n * lens[k]) / (total || 1)))))
  if (details.some((d) => !d)) return null
  let offset = 0
  const xs: number[] = [], series = new Map<string, { s: DetailSeries; v: number[] }>()
  details.forEach((d, k) => {
    d!.x.forEach((x) => xs.push(offset + x))
    for (const s of d!.series) { const e = series.get(s.key) ?? { s, v: [] }; e.v.push(...s.values); series.set(s.key, e) }
    offset += lens[k]
  })
  const notes = [...new Set(details.map((d) => d!.note).filter(Boolean))]
  const keys = details[0]!.series.map((s) => s.key).filter((k) => series.get(k)!.v.length === xs.length)
  return { length: total, x: Float64Array.from(xs), series: keys.map((k) => ({ ...series.get(k)!.s, values: Float64Array.from(series.get(k)!.v) })), ...(notes.length ? { note: notes.join(' ') } : {}) }
}

/**
 * P, V, M (in 3D P, V2, V3, T, M2, M3, axes 2 and 3 being local y and z) along a two-node beam-column from its recorded end forces and member load, as the force diagrams draw
 * them (same signs: tension, sagging positive), and its deflection in local y (and z): the Hermite cubic of the end displacements and
 * rotations plus, for an elastic member with a uniform load, the fixed-end bulge w x²(L − x)² / 24EI, which together are the exact
 * small-displacement shape. A fiber member gets the cubic alone. Null for anything else (trusses, shells, walls, elements without a force recorder).
 */
export function memberDetail(index: SceneIndex, layout: RunLayout, row: Float64Array, element: ElementEntity, n = 60): MemberDetail | null {
  const e = index.elementIds.indexOf(element.id)
  const force = layout.columns.force.get(element.id)
  if (e < 0 || !force || index.elementKind[e] !== 'beam' || index.elementNodes[e].length !== 2) return null
  const [ra, rb] = index.elementNodes[e], ndm3 = index.ndm === 3
  // The deformable part, between any rigid end offsets: the forces are recorded at its ends. Stations count from node i along it, so a
  // rigid zone at end i shows as the gap before the first station.
  const ends = index.memberEnds.get(e)
  const L = memberSpan(index, e).length
  if (!(L > 1e-12)) return null
  const fr = index.elementFrames.subarray(e * 9, e * 9 + 9)
  const along = (d: number[] | undefined) => (d ? d[0] * fr[0] + d[1] * fr[1] + d[2] * fr[2] : 0)
  const x0 = along(ends?.dI), total = x0 + L - along(ends?.dJ)
  const f = (l: string) => { const k = force.labels.indexOf(l); return k < 0 ? 0 : row[force.offset + k] }
  const s0 = Float64Array.from({ length: n + 1 }, (_, k) => (k / n) * L)
  const x = s0.map((s) => x0 + s)
  const series: DetailSeries[] = []
  // Round-off (a shear of 1e-16 where it crosses zero, a moment of 1e-14 at a pin) reads as zero next to the series' largest value.
  const add = (key: string, label: string, cat: DetailCat, at: (s: number) => number) => {
    const values = s0.map(at), tiny = 1e-10 * Math.max(...values.map(Math.abs))
    series.push({ key, label, cat, values: values.map((v) => (Math.abs(v) <= tiny ? 0 : v)) })
  }

  const wx = f('wx'), wy = f('wy'), wz = f('wz')
  const fx = f('Ni'), vy = f(ndm3 ? 'Vyi' : 'Vi'), mz = f(ndm3 ? 'Mzi' : 'Mi')
  add('N', 'P', 'force', (s) => sectionForces(fx, vy, mz, { wx, wy }, s).n)
  add('V', ndm3 ? 'V2' : 'V', 'force', (s) => sectionForces(fx, vy, mz, { wx, wy }, s).v)
  add('M', ndm3 ? 'M3' : 'M', 'moment', (s) => sectionForces(fx, vy, mz, { wx, wy }, s).m)
  if (ndm3) {
    const vz = f('Vzi'), my = -f('Myi')
    add('Vz', 'V3', 'force', (s) => sectionForces(fx, vz, my, { wx, wy: wz }, s).v)
    add('My', 'M2', 'moment', (s) => sectionForces(fx, vz, my, { wx, wy: wz }, s).m)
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
  if ([...A.u, ...B.u].some(Number.isNaN)) return { length: total, x, series }
  // The deformable part's ends move with the rigid arms.
  if (ends && ![...A.r, ...B.r].some(Number.isNaN)) { A.u = armDisplacement(A.u, A.r, ends.dI); B.u = armDisplacement(B.u, B.r, ends.dJ) }
  const rotOk = ![A.r[2], B.r[2], ...(ndm3 ? [A.r[1], B.r[1]] : [])].some(Number.isNaN)
  const timoshenko = element.eleType === 'ElasticTimoshenkoBeamColumn'
  const elastic = element.eleType === 'ElasticBeamColumn' || timoshenko
  const E = Number(element.args.E), Iz = Number(element.args.Iz), Iy = Number(element.args.Iy)
  // A Timoshenko member's shear stiffness G·Av per plane (Avy with Iz, Avz with Iy); none for the others.
  const gav = (av: unknown) => (timoshenko ? Number(element.args.G) * Number(av) : Infinity)
  const plane = (v1: number, v2: number, t1: number, t2: number, code: number, w: number, EI: number, GAv: number) => {
    // A released end turns freely of its node: its rotation is the one that leaves its moment zero (Carapace's condensation, load included).
    const [a1, a2] = code && rotOk ? releasedRotations(code, L, EI, w, v1, t1, v2, t2) : [t1, t2]
    return (s: number) => (rotOk ? beamDeflection(L, v1, a1, v2, a2, elastic ? w : 0, EI, GAv, s) : v1 + (s / L) * (v2 - v1))
  }
  add('dy', ndm3 ? 'δy' : 'δ', 'length', plane(loc(A.u, 1), loc(B.u, 1), loc(A.r, 2), loc(B.r, 2), ends?.releaseZ ?? 0, wy, E * Iz, gav(element.args.Avy)))
  if (ndm3) add('dz', 'δz', 'length', plane(loc(A.u, 2), loc(B.u, 2), -loc(A.r, 1), -loc(B.r, 1), ends?.releaseY ?? 0, wz, E * Iy, gav(element.args.Avz)))
  const loaded = wy !== 0 || (ndm3 && wz !== 0)
  const note = !rotOk ? 'Deflection interpolated linearly (end rotations not recorded).' : loaded && !elastic ? 'Deflection from end displacements and rotations only (member-load bulge needs an elastic section).' : undefined
  return { length: total, x, series, ...(note ? { note } : {}) }
}

/**
 * A prismatic elastic member's deflection at `s` from its end displacements `v1`, `v2` and end rotations `t1`, `t2` (the slope for an
 * Euler-Bernoulli member, the section rotation for a Timoshenko one) under a uniform load `w`: the shear-flexible (interdependent)
 * cubic interpolation, exact for an unloaded Timoshenko beam, with `phi = 12 EI / (L² G Av)` (zero for `GAv` infinite: the Hermite
 * cubic), plus the fixed-end bulge `w s²(L−s)² / 24EI + w s(L−s) / 2GAv`.
 */
export function beamDeflection(L: number, v1: number, t1: number, v2: number, t2: number, w: number, EI: number, GAv: number, s: number): number {
  const phi = Number.isFinite(GAv) && GAv > 0 && EI > 0 ? (12 * EI) / (L * L * GAv) : 0, x = s / L, k = 1 / (1 + phi)
  const n1 = k * (2 * x ** 3 - 3 * x * x - phi * x + 1 + phi), n2 = k * L * (x ** 3 - (2 + phi / 2) * x * x + (1 + phi / 2) * x)
  const n3 = k * (-2 * x ** 3 + 3 * x * x + phi * x), n4 = k * L * (x ** 3 - (1 - phi / 2) * x * x - (phi / 2) * x)
  const bulge = w && EI > 0 ? (w * s * s * (L - s) ** 2) / (24 * EI) + (phi ? (w * s * (L - s)) / (2 * GAv) : 0) : 0
  return n1 * v1 + n2 * t1 + n3 * v2 + n4 * t2 + bulge
}
