import type { WallLayoutSpec } from '@/app/carapace/wasm/carapace_wasm'
import { derivedUnit, type BaseUnits, type LengthUnit } from '@/app/lib/units/units'

/**
 * Stud-wall members as lumber: a species/grade (its modulus E) and nominal sizes with ply counts, converted to the EA / EI the wall
 * layout carries. Kept beside the layout in the wall's args (`framing`); Carapace only ever sees the layout. Any member's EA / EI can be
 * overridden (`over`), which wins over the computed value.
 *
 * E values: CSA O86:19 Table 6.4 (structural joists and planks, structural light framing and studs) and NDS Supplement 2024 Tables 4A /
 * 4B (visually graded dimension lumber). The engineered grades are typical manufacturer values, not code values. `fcp` (compression
 * perpendicular to grain, CSA O86:19 Table 6.4, one value per species for all grades) is given for the O86 grades only.
 */
export interface Grade { key: string; label: string; group: string; e: number; unit: 'MPa' | 'psi'; fcp?: number }
export const GRADES: Grade[] = [
  { key: 'o86-dfl', label: 'D.Fir-L No.1/No.2', group: 'CSA O86', e: 11000, unit: 'MPa', fcp: 7.0 },
  { key: 'o86-dfl-stud', label: 'D.Fir-L No.3/Stud', group: 'CSA O86', e: 10000, unit: 'MPa', fcp: 7.0 },
  { key: 'o86-hf', label: 'Hem-Fir No.1/No.2', group: 'CSA O86', e: 11000, unit: 'MPa', fcp: 4.6 },
  { key: 'o86-hf-stud', label: 'Hem-Fir No.3/Stud', group: 'CSA O86', e: 10000, unit: 'MPa', fcp: 4.6 },
  { key: 'o86-spf', label: 'S-P-F No.1/No.2', group: 'CSA O86', e: 9500, unit: 'MPa', fcp: 5.3 },
  { key: 'o86-spf-stud', label: 'S-P-F No.3/Stud', group: 'CSA O86', e: 9000, unit: 'MPa', fcp: 5.3 },
  { key: 'o86-north', label: 'Northern No.1/No.2', group: 'CSA O86', e: 7000, unit: 'MPa', fcp: 3.5 },
  { key: 'o86-north-stud', label: 'Northern No.3/Stud', group: 'CSA O86', e: 6500, unit: 'MPa', fcp: 3.5 },
  { key: 'nds-dfl', label: 'Douglas Fir-Larch No.2', group: 'NDS', e: 1.6e6, unit: 'psi' },
  { key: 'nds-dfl-stud', label: 'Douglas Fir-Larch Stud', group: 'NDS', e: 1.4e6, unit: 'psi' },
  { key: 'nds-hf', label: 'Hem-Fir No.2', group: 'NDS', e: 1.3e6, unit: 'psi' },
  { key: 'nds-hf-stud', label: 'Hem-Fir Stud', group: 'NDS', e: 1.2e6, unit: 'psi' },
  { key: 'nds-spf', label: 'Spruce-Pine-Fir No.1/No.2', group: 'NDS', e: 1.4e6, unit: 'psi' },
  { key: 'nds-spf-stud', label: 'Spruce-Pine-Fir Stud', group: 'NDS', e: 1.2e6, unit: 'psi' },
  { key: 'nds-sp', label: 'Southern Pine No.2', group: 'NDS', e: 1.4e6, unit: 'psi' },
  { key: 'nds-sp-stud', label: 'Southern Pine No.3 and Stud', group: 'NDS', e: 1.3e6, unit: 'psi' },
  { key: 'lvl', label: 'LVL 2.0E (typical)', group: 'Engineered', e: 2.0e6, unit: 'psi' },
  { key: 'lsl', label: 'LSL 1.55E (typical)', group: 'Engineered', e: 1.55e6, unit: 'psi' },
]
export const CUSTOM = 'custom'

/** Actual sizes, mm: dimension lumber (b × d) and LVL plies. */
export interface Size { key: string; label: string; b: number; d: number }
export const SIZES: Size[] = [
  { key: '2x3', label: '2x3 · 38×64', b: 38, d: 64 }, { key: '2x4', label: '2x4 · 38×89', b: 38, d: 89 }, { key: '2x6', label: '2x6 · 38×140', b: 38, d: 140 },
  { key: '2x8', label: '2x8 · 38×184', b: 38, d: 184 }, { key: '2x10', label: '2x10 · 38×235', b: 38, d: 235 }, { key: '2x12', label: '2x12 · 38×286', b: 38, d: 286 },
  { key: 'lvl9', label: 'LVL 1¾×9½ · 45×241', b: 45, d: 241 }, { key: 'lvl12', label: 'LVL 1¾×11⅞ · 45×302', b: 45, d: 302 }, { key: 'lvl14', label: 'LVL 1¾×14 · 45×356', b: 45, d: 356 },
]
/** Rim board thicknesses, mm; its depth is the floor zone's. */
export const RIMS: Size[] = [{ key: 'rim38', label: '2x lumber · 38', b: 38, d: 0 }, { key: 'rim32', label: '1¼ rim board · 32', b: 32, d: 0 }, { key: 'rim29', label: '1⅛ rim board · 29', b: 29, d: 0 }]
/**
 * Prefabricated I-joists: TJI® joists (Weyerhaeuser), from ICC-ES ESR-1153 (reissued May 2025, revised July 2026). `ei` is Table 3's
 * reference EI (× 10⁶ lb·in²), `flange` Table 1's minimum flange depth × width and `web` its web thickness (in). The report gives no axial stiffness: `iJoistSection`
 * takes EA as the two flanges at the E that reproduces the table EI from them (the web left out). Shear deflection (Table 3's K) is not
 * modelled by the joist elements.
 */
export interface IJoist { key: string; series: string; depth: number; ei: number; flange: [number, number]; web: number }
const TJI: [string, [number, number], [number, number][]][] = [
  ['TJI 110', [1.25, 1.75], [[9.5, 157], [11.875, 267], [14, 392], [16, 535]]],
  ['TJI 210', [1.25, 2.08], [[9.5, 186], [11.875, 315], [14, 462], [16, 629]]],
  ['TJI 230', [1.25, 2.3], [[9.5, 206], [11.875, 347], [14, 509], [16, 691]]],
  ['TJI 360', [1.375, 2.3], [[9.5, 249], [11.875, 419], [14, 612], [16, 830], [18, 1085], [20, 1376]]],
  ['TJI 560', [1.375, 3.5], [[9.5, 378], [11.875, 636], [14, 926], [16, 1252], [18, 1631], [20, 2064]]],
]
export const IJOISTS: IJoist[] = TJI.flatMap(([series, flange, rows]) => rows.map(([depth, ei]) => ({ key: `${series.replace(' ', '').toLowerCase()}-${depth}`, series, depth, ei, flange, web: series === 'TJI 560' ? 7 / 16 : 3 / 8 })))
const inches = (d: number) => { const w = Math.floor(d), f = d - w; return `${w}${f ? { 0.5: '½', 0.875: '⅞' }[f] ?? `.${String(f).slice(2)}` : ''}"` }
export const ijoistOf = (key: string) => IJOISTS.find((j) => j.key === key)
/** An I-joist's section in model units, one ply: flange width `b`, depth `d`, EI and EA. */
export function iJoistSection(j: IJoist, s: LumberScale): { b: number; d: number; ei: number; ea: number } {
  const inch = 25.4 * s.mm, [tf, bf] = j.flange, arm = (j.depth - tf) / 2
  const If = 2 * (bf * tf ** 3 / 12 + bf * tf * arm ** 2), E = (j.ei * 1e6) / If // psi
  return { b: bf * inch, d: j.depth * inch, ei: j.ei * 1e6 * s.psi * inch ** 4, ea: E * s.psi * 2 * bf * tf * inch ** 2 }
}

/** Select items: grades (grouped by source, with E), stud sizes, header sizes. */
export const GRADE_ITEMS = [...GRADES.map((g) => ({ value: g.key, label: `${g.label} — E ${g.e.toLocaleString('en-US')} ${g.unit}`, group: g.group })), { value: CUSTOM, label: 'Custom E', group: 'Other' }]
export const STUD_ITEMS = SIZES.filter((z) => z.b === 38 && z.d <= 184).map((z) => ({ value: z.key, label: z.label }))
export const HEADER_ITEMS = SIZES.map((z) => ({ value: z.key, label: z.label }))
/** Joist sizes: sawn lumber and LVL, then the TJI series (ESR-1153). */
export const JOIST_ITEMS: { value: string; label: string; group?: string }[] = [...HEADER_ITEMS, ...IJOISTS.map((j) => ({ value: j.key, label: `${inches(j.depth)} ${j.series} · EI ${j.ei}×10⁶ lb·in²`, group: 'TJI® I-joists (ESR-1153)' }))]
export const sizeOf = (key: string) => SIZES.find((s) => s.key === key) ?? RIMS.find((s) => s.key === key)

export type Member = 'studEa' | 'endEa' | 'topEa' | 'topEi' | 'bottomEa' | 'bottomEi' | 'rimEa'
export interface OpeningFraming { header: string; headerPlies: number; jackPlies: number; /** Window sill height above the base (drawing only; Carapace has no sill). */ sill?: number; over?: { headerEi?: number; jackEa?: number } }
export interface WallFraming {
  /** Grade key, or `custom` with `e` in model stress units. */
  grade: string; e?: number
  stud: string; endPlies: number; topPlies: number; bottomPlies: number
  headerGrade: string; headerE?: number
  rim?: { size: string; plies: number; grade: string; e?: number }
  /** Interior posts (stud packs) of `plies` × the stud size at wall-local `x`, e.g. under a beam or girder; the layout needs a stud at each x. */
  posts?: { x: number; plies: number }[]
  openings: OpeningFraming[]
  over?: Partial<Record<Member, number>>
}

/** Model-unit factors: one mm in the model's length unit, one MPa in its stress unit. A unitless model is assumed to be N–mm, kN–m or kip–in/ft by its wall height. */
export interface LumberScale { mm: number; mpa: number; psi: number; assumed: BaseUnits | null }
export function lumberScale(units: BaseUnits | undefined, height: number): LumberScale {
  const guess = (l: LengthUnit): BaseUnits => ({ length: l, force: l === 'mm' ? 'N' : l === 'm' ? 'kN' : 'kip', time: 's' })
  const len: LengthUnit = height >= 500 ? 'mm' : height >= 30 ? 'in' : height >= 6 ? 'ft' : 'm'
  const base = units ?? guess(len)
  const L = derivedUnit('length', base.length, base.force, base.time).si, S = derivedUnit('stress', base.length, base.force, base.time).si
  return { mm: 1e-3 / L, mpa: 1e6 / S, psi: 6894.757293168 / S, assumed: units ? null : base }
}

/** E of a grade in model stress units (the custom value for `custom`), or NaN. */
export function gradeE(grade: string, custom: number | undefined, s: LumberScale): number {
  if (grade === CUSTOM) return custom ?? NaN
  const g = GRADES.find((x) => x.key === grade)
  return g ? g.e * (g.unit === 'MPa' ? s.mpa : s.psi) : NaN
}

/**
 * The fraction of the bottom plate's flat EI a wall gets by default. A sole plate bears continuously on the subfloor and rim (or the
 * plates below), so its bending only bridges the model's discrete bearing springs, and at full EI it shares a post's or a heavy stud's load
 * with its neighbours (up to ~8% in the load-path tests) where a hand takedown sends it straight down. The Bottom EI override sets any value.
 */
export const BOTTOM_EI_FACTOR = 0.01

/** The computed (un-overridden) stiffness of every member. */
export function framingStiffness(f: WallFraming, s: LumberScale, floorDepth?: number) {
  const E = gradeE(f.grade, f.e, s), Eh = gradeE(f.headerGrade, f.headerE, s)
  const st = sizeOf(f.stud), b = (st?.b ?? NaN) * s.mm, d = (st?.d ?? NaN) * s.mm
  const one = E * b * d, flat = E * d * b ** 3 / 12
  const rim = f.rim && sizeOf(f.rim.size)
  return {
    studEa: one, endEa: f.endPlies * one, topEa: f.topPlies * one, topEi: f.topPlies * flat, bottomEa: f.bottomPlies * one, bottomEi: BOTTOM_EI_FACTOR * f.bottomPlies * flat,
    rimEa: f.rim && rim && floorDepth ? f.rim.plies * gradeE(f.rim.grade, f.rim.e, s) * rim.b * s.mm * floorDepth : undefined,
    openings: f.openings.map((o) => { const h = sizeOf(o.header); return { jackEa: o.jackPlies * one, headerEi: o.headerPlies * Eh * (h?.b ?? NaN) * s.mm * ((h?.d ?? NaN) * s.mm) ** 3 / 12 } }),
  }
}

/** The layout with every EA / EI set from the framing (overrides win). End posts are the studs at x = 0 and x = length; an interior post
 * (`posts`) is its plies × the stud EA. */
export function applyFraming(layout: WallLayoutSpec, f: WallFraming, s: LumberScale): WallLayoutSpec {
  const k = framingStiffness(f, s, layout.floor?.depth), o = f.over ?? {}
  const pick = (m: Member) => o[m] ?? (k[m] as number)
  const L = layout.length
  return {
    ...layout,
    studs: layout.studs.map((st) => {
      const post = f.posts?.find((p) => Math.abs(p.x - st.x) <= 1e-9 * L)
      return { x: st.x, ea: st.x <= 1e-9 * L || st.x >= L * (1 - 1e-9) ? pick('endEa') : (post?.plies ?? 1) * pick('studEa') }
    }),
    topEa: pick('topEa'), // An override of 0 keeps a top chord without bending stiffness.
    topEi: o.topEi === 0 ? undefined : pick('topEi'), bottomEa: pick('bottomEa'), bottomEi: pick('bottomEi'),
    openings: (layout.openings ?? []).map((op, i) => ({ ...op, jackEa: f.openings[i]?.over?.jackEa ?? k.openings[i]?.jackEa ?? op.jackEa, headerEi: f.openings[i]?.over?.headerEi ?? k.openings[i]?.headerEi ?? op.headerEi })),
    ...(layout.floor ? { floor: { ...layout.floor, rimEa: o.rimEa ?? k.rimEa ?? layout.floor.rimEa } } : {}),
  }
}

/**
 * Factored compressive resistance perpendicular to grain, Qr (CSA O86:19 6.5.6.2: Qr = φ Fcp Ab KB KZcp, φ = 0.8), of `plies` × `size`
 * standing on a plate of grade `grade`, in model force units; NaN for a grade without `fcp`. Ab = plies·b × d; KB from the bearing length
 * plies·b along the plate (Table 6.16 note: (Lb + 9.525)/Lb below 150 mm); KZcp from the plate's width d over its depth b (Table 6.15,
 * 1.00 at 1 or less to 1.15 at 2 or more). KD = KScp = KT = 1 (standard term, dry service, untreated).
 */
export function bearingQr(grade: string, size: string, plies: number, s: LumberScale): number {
  const g = GRADES.find((x) => x.key === grade), z = sizeOf(size)
  if (!g?.fcp || !z || g.unit !== 'MPa') return NaN
  const lb = plies * z.b, kb = lb < 150 ? (lb + 9.525) / lb : 1, kz = 1 + 0.15 * Math.min(1, Math.max(0, z.d / z.b - 1))
  return 0.8 * g.fcp * s.mpa * lb * z.d * s.mm ** 2 * kb * kz
}
/** Initial stiffness of the WoodWorks plate-crushing curve Carapace uses for `o86Crush` bearing (0.73 Qr at 0.5 mm), in model units. */
export const crushStiffness = (qr: number, s: LumberScale) => (0.73 * qr) / (0.5 * s.mm)

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b))
const plies = (ea: number, one: number) => Math.min(6, Math.max(1, Math.round(ea / one) || 1))

/**
 * Framing for a wall that has none (made before sizes, or by the template): the stud size and preset grade whose E·b·d is the stud EA,
 * else the size nearest a typical E with E then custom; plies from EA ratios; anything the sizes don't reproduce becomes an override, so
 * `applyFraming(layout, guessFraming(layout, s), s)` gives the layout back.
 */
export function guessFraming(layout: WallLayoutSpec, s: LumberScale, metric = true): WallFraming {
  const L = layout.length
  const interior = layout.studs.filter((x) => x.x > 0 && x.x < L)
  const studEa = [...interior.reduce((m, x) => m.set(x.ea, (m.get(x.ea) ?? 0) + 1), new Map<number, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? layout.studs[0]?.ea ?? 1
  const lumber = SIZES.filter((z) => z.b === 38 && z.d <= 140)
  let grade = '', stud = '', e: number | undefined
  for (const g of GRADES) for (const z of lumber) if (!stud && near(gradeE(g.key, undefined, s) * z.b * z.d * s.mm ** 2, studEa)) { grade = g.key; stud = z.key }
  if (!stud) {
    const typical = gradeE(metric ? 'o86-spf' : 'nds-spf', undefined, s)
    const z = lumber.reduce((best, z) => (Math.abs(Math.log(studEa / (typical * z.b * z.d * s.mm ** 2))) < Math.abs(Math.log(studEa / (typical * best.b * best.d * s.mm ** 2))) ? z : best))
    grade = CUSTOM; stud = z.key; e = studEa / (z.b * z.d * s.mm ** 2)
  }
  const E = gradeE(grade, e, s), z = sizeOf(stud)!, one = E * z.b * z.d * s.mm ** 2
  const endEa = layout.studs.find((x) => x.x === 0)?.ea ?? studEa
  const posts = interior.filter((x) => x.ea > studEa * 1.001).map((x) => ({ x: x.x, plies: Math.max(2, Math.round(x.ea / studEa)) }))
  const f: WallFraming = { grade, ...(e !== undefined ? { e } : {}), stud, ...(posts.length ? { posts } : {}), endPlies: plies(endEa, one), topPlies: plies(layout.topEa, one), bottomPlies: plies(layout.bottomEa, one), headerGrade: grade, ...(e !== undefined ? { headerE: e } : {}), openings: [] }
  f.openings = (layout.openings ?? []).map((o) => {
    // The deepest lumber header whose 2-ply EI is at most the stored one, then plies from the ratio.
    const h = [...SIZES].filter((x) => x.b === 38).reverse().find((x) => 2 * E * x.b * (x.d * s.mm) ** 3 * s.mm / 12 <= o.headerEi * 1.001) ?? sizeOf('2x6')!
    return { header: h.key, headerPlies: plies(o.headerEi, E * h.b * s.mm * (h.d * s.mm) ** 3 / 12), jackPlies: plies(o.jackEa, one) }
  })
  if (layout.floor) {
    const rimEa = layout.floor.rimEa, depth = layout.floor.depth
    const r = RIMS.find((x) => near(gradeE(grade, e, s) * x.b * s.mm * depth, rimEa)) ?? RIMS[1]
    const re = rimEa / (r.b * s.mm * depth)
    f.rim = near(re, E) ? { size: r.key, plies: 1, grade, ...(e !== undefined ? { e } : {}) } : { size: r.key, plies: 1, grade: CUSTOM, e: re }
  }
  // Whatever the sizes miss is an override.
  const k = framingStiffness(f, s, layout.floor?.depth), over: Partial<Record<Member, number>> = {}
  const stored: Record<Member, number | undefined> = { studEa, endEa, topEa: layout.topEa, topEi: layout.topEi, bottomEa: layout.bottomEa, bottomEi: layout.bottomEi, rimEa: layout.floor?.rimEa }
  for (const m of Object.keys(stored) as Member[]) { const v = stored[m], c = k[m] as number | undefined; if (v !== undefined && (c === undefined || !near(v, c))) over[m] = v }
  if (layout.topEi === undefined) over.topEi = 0
  if (Object.keys(over).length) f.over = over
  f.openings.forEach((o, i) => {
    const st = layout.openings![i], c = k.openings[i], ov: OpeningFraming['over'] = {}
    if (!near(st.jackEa, c.jackEa)) ov.jackEa = st.jackEa
    if (!near(st.headerEi, c.headerEi)) ov.headerEi = st.headerEi
    if (Object.keys(ov).length) o.over = ov
  })
  return f
}
