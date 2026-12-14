import type { ElementEntity, Model } from '@/app/types/model'
import type { LoadAssignment } from '@/app/types/model'
import { isStudWall } from '@/app/lib/studWalls'
import { carapaceWasmSync } from '@/app/lib/carapace/wasm'
import { gradeE, iJoistSection, ijoistOf, lumberScale, sizeOf } from '@/app/lib/lumber'

/**
 * A joist floor (Carapace-only, `joistFloor` element): a plan polygon through its nodes (any shape, at one level) framed by joists in one
 * direction at a fixed spacing; Carapace's `JoistFloor` element (`lib/joistFloors.ts`) carries gravity one way to the walls and beams it
 * bears on. The joists run in their direction over the whole outline whatever its shape: each joist line is a strip
 * of tributary width `spacing`, spanning from edge to edge of the polygon (several pieces where the outline is concave), bearing on every
 * stud wall or beam below that its centre line crosses (square to the joists or skewed; not one running along them).
 */
export interface JoistFloorArgs {
  label?: string
  /** Joist direction in plan, degrees from +X. */
  angle: number
  /** Joist spacing (model length). */
  spacing: number
  /** Joist lumber: grade (or `custom` with `e`), size and plies (see `lib/lumber.ts`); or `size: 'custom'` with its section typed in
   * `custom` (per ply, model units: an I-joist or LVL from a product sheet), the grade then unused. */
  joist: { grade: string; e?: number; size: string; plies: number; custom?: CustomJoist }
  continuity: 'simple' | 'continuous'
  /** Subfloor thickness (model length), drawn over the joists and counted in the floor depth. */
  subfloor?: number
  /** Carapace's joists: `static` (default) the reactions of joists on rigid supports, `elements` the joists' stiffness too, so supports
   * settle and walls can stand on the joists. An OpenSees export writes every floor as its joists (`lib/joistElements.ts`). */
  joists?: 'static' | 'elements'
}
/** A typed joist section, per ply: depth and width (drawing, floor depth), EI about the strong axis and EA (joist elements). */
export interface CustomJoist { depth: number; width: number; ei: number; ea: number }
export const CUSTOM_JOIST = 'custom'

/** A joist's section in model units, all plies: width `b`, depth `d`, `ei` (strong axis) and `ea`; null when the size is unknown or a
 * custom section is incomplete. Sawn lumber from its grade's E and the size; a custom one as typed. */
export function joistSection(model: Model, a: JoistFloorArgs): { b: number; d: number; ei: number; ea: number } | null {
  const n = a.joist.plies
  if (a.joist.size === CUSTOM_JOIST) {
    const c = a.joist.custom
    return c && [c.depth, c.width, c.ei, c.ea].every((v) => v > 0) ? { b: n * c.width, d: c.depth, ei: n * c.ei, ea: n * c.ea } : null
  }
  const s = lumberScale(model.config?.units, 2400), j = ijoistOf(a.joist.size)
  if (j) { const x = iJoistSection(j, s); return { b: n * x.b, d: x.d, ei: n * x.ei, ea: n * x.ea } }
  const z = sizeOf(a.joist.size)
  if (!z) return null
  const E = gradeE(a.joist.grade, a.joist.e, s), b = n * z.b * s.mm, d = z.d * s.mm
  return { b, d, ei: (E * b * d ** 3) / 12, ea: E * b * d }
}

/** A `floorLoad` pattern child on a joist floor: loads per unit area over the whole floor (downward positive). */
export interface FloorAreaLoadArgs { floor: number; loads: { kind: 'area'; w: number }[] }

export const isJoistFloor = (eleType: string) => eleType === 'joistFloor'
export const joistFloorArgs = (args: Record<string, unknown>) => args as unknown as JoistFloorArgs
export const isFloorAreaLoad = (child: LoadAssignment) => child.kind === 'floorLoad' && typeof child.args.floor === 'number'

type P2 = [number, number]

/** The floor's frame: joist direction `d` (s along it) and `n` across (t), and the outline in (s, t) with its elevation. */
export function floorFrame(model: Model, e: ElementEntity): { d: P2; n: P2; st: P2[]; z: number } | null {
  const a = joistFloorArgs(e.args)
  const pts = e.nodes.map((id) => model.nodes.get(id)?.coords)
  if (pts.length < 3 || pts.some((p) => !p)) return null
  const r = (a.angle * Math.PI) / 180, clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v), d: P2 = [clean(Math.cos(r)), clean(Math.sin(r))], n: P2 = [-d[1], d[0]] // 90° gives exact axes
  const st = pts.map((p): P2 => [p![0] * d[0] + (p![1] ?? 0) * d[1], p![0] * n[0] + (p![1] ?? 0) * n[1]])
  return { d, n, st, z: pts.reduce((s, p) => s + (p![2] ?? 0), 0) / pts.length }
}

/** Frame elements a floor can bear on: beam-columns (two nodes). */
export const isFloorBeam = (e: ElementEntity) => /BeamColumn$/i.test(e.eleType) && e.nodes.length === 2

/** A stud wall's top line or a beam the floor can bear on: crossing the joists (square or skewed), at the floor's level. `wall` or `beam`
 * (its element and end nodes) says which. `s` is where it crosses the joist line `ta` (its start), `k` = ds/dt along it (0 when square to
 * the joists), `across` the t it gains per unit length (±1 when square). */
export interface Bearing { wall?: number; beam?: { element: number; i: number; j: number }; s: number; k: number; ta: number; tb: number; L: number; across: number }
/** A wall within this angle of the joists runs along them, not across: it carries none of them. */
const MIN_ACROSS = Math.sin((5 * Math.PI) / 180)
/** Where the bearing crosses the joist line `t`. */
export const sAt = (b: Bearing, t: number) => b.s + (t - b.ta) * b.k
export function bearings(model: Model, f: NonNullable<ReturnType<typeof floorFrame>>, tol: number): Bearing[] {
  const out: Bearing[] = []
  for (const w of model.elements.values()) {
    const wall = isStudWall(w.eleType), beam = !wall && isFloorBeam(w)
    if (!wall && !beam) continue
    const [na, nb] = wall ? [w.nodes[3], w.nodes[2]] : [w.nodes[0], w.nodes[1]] // a wall's top start and end
    const a = model.nodes.get(na)?.coords, b = model.nodes.get(nb)?.coords
    if (!a || !b || Math.abs((a[2] ?? 0) - f.z) > tol || Math.abs((b[2] ?? 0) - f.z) > tol) continue
    const dx = b[0] - a[0], dy = (b[1] ?? 0) - (a[1] ?? 0), L = Math.hypot(dx, dy)
    if (!(L > 0)) continue
    const along = (dx * f.d[0] + dy * f.d[1]) / L, across = (dx * f.n[0] + dy * f.n[1]) / L
    if (Math.abs(across) < MIN_ACROSS) continue // along the joists: carries none of them
    const s = a[0] * f.d[0] + (a[1] ?? 0) * f.d[1], ta = a[0] * f.n[0] + (a[1] ?? 0) * f.n[1]
    out.push({ ...(wall ? { wall: w.id } : { beam: { element: w.id, i: na, j: nb } }), s, k: Math.abs(along) <= 1e-3 ? 0 : along / across, ta, tb: ta + across * L, L, across })
  }
  return out
}

/** Joist depth plus subfloor, in model length units (null when the joist size is unknown). */
export function floorDepth(model: Model, a: JoistFloorArgs): number | null {
  const z = joistSection(model, a)
  return z ? z.d + (a.subfloor ?? 0) : null
}

/** Joist lines for drawing, as Carapace lays them out (`joistLines`): each piece as plan end points, with the floor's frame. */
export function floorJoists(model: Model, e: ElementEntity): { lines: [P2, P2][]; d: P2; n: P2; z: number } | null {
  const a = joistFloorArgs(e.args), f = floorFrame(model, e)
  if (!f || !(a.spacing > 0)) return null
  const outline = e.nodes.map((id) => { const c = model.nodes.get(id)!.coords; return [c[0], c[1] ?? 0] as P2 })
  try {
    const { lines } = carapaceWasmSync().joistLines({ up: 2, outline, level: f.z, angle: a.angle, spacing: a.spacing, ei: 0, continuity: a.continuity, joists: 'static', supports: [] })
    return { lines: lines.flatMap((l) => l.pieces as [P2, P2][]), d: f.d, n: f.n, z: f.z }
  } catch { return null }
}

/** A floor's framing for the extruded view, in its own frame (s along the joists, t across, z up): joist and rim boxes, and the
 * subfloor slab over the outline. Joists sit under the subfloor, `plies × b` wide, the joist size deep; a rim runs inside every outline
 * edge that no stud wall carries (a wall's floor zone draws its own rim). */
export function floorFramingBoxes(model: Model, e: ElementEntity): { d: P2; n: P2; boxes: { part: 'joist' | 'web' | 'rim'; s0: number; s1: number; t0: number; t1: number; z0: number; z1: number }[]; slab: { outline: P2[]; z0: number; z1: number } } | null {
  const a = joistFloorArgs(e.args), f = floorFrame(model, e), j = floorJoists(model, e), z = joistSection(model, a)
  if (!f || !j || !z) return null
  const mm = lumberScale(model.config?.units, 2400).mm, sub = a.subfloor ?? 0
  const top = f.z - sub, bottom = top - z.d, width = z.b, rim = 38 * mm
  const st = (p: P2): P2 => [p[0] * f.d[0] + p[1] * f.d[1], p[0] * f.n[0] + p[1] * f.n[1]]
  const boxes: NonNullable<ReturnType<typeof floorFramingBoxes>>['boxes'] = []
  // An I-joist draws each ply as its flanges and web (ESR-1153 Table 1 sizes); lumber as one solid box.
  const ij = ijoistOf(a.joist.size), inch = 25.4 * mm
  for (const [p, q] of j.lines) {
    const [p0, t] = st(p), [p1] = st(q), s0 = Math.min(p0, p1), s1 = Math.max(p0, p1)
    if (!ij) { boxes.push({ part: 'joist', s0, s1, t0: t - width / 2, t1: t + width / 2, z0: bottom, z1: top }); continue }
    const bf = ij.flange[1] * inch, tf = ij.flange[0] * inch, tw = ij.web * inch
    for (let k = 0; k < a.joist.plies; k++) {
      const c = t - width / 2 + bf * (k + 0.5)
      boxes.push({ part: 'joist', s0, s1, t0: c - bf / 2, t1: c + bf / 2, z0: top - tf, z1: top }, { part: 'joist', s0, s1, t0: c - bf / 2, t1: c + bf / 2, z0: bottom, z1: bottom + tf })
      boxes.push({ part: 'web', s0, s1, t0: c - tw / 2, t1: c + tw / 2, z0: bottom + tf, z1: top - tf })
    }
  }
  // Rims: along edges no wall top carries, inset into the floor (counter-clockwise outline: inside is to the left).
  const area = f.st.reduce((s, p, i) => { const q = f.st[(i + 1) % f.st.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0)
  const tol = 1e-6 * Math.max(...f.st.map((p) => Math.hypot(...p)), 1)
  const tops: [number[], number[]][] = [...model.elements.values()].filter((w) => isStudWall(w.eleType)).flatMap((w) => {
    const a3 = model.nodes.get(w.nodes[3])?.coords, a2 = model.nodes.get(w.nodes[2])?.coords
    return a3 && a2 && Math.abs((a3[2] ?? 0) - f.z) <= tol + 1e-6 * Math.abs(f.z) ? [[a3, a2] as [number[], number[]]] : []
  })
  // An edge is carried by a wall that runs along it (parallel) through its midpoint; a wall crossing it doesn't count.
  const onWall = (x: number, y: number, ex: number, ey: number) => tops.some(([u, v]) => {
    const dx = v[0] - u[0], dy = v[1] - u[1], L2 = dx * dx + dy * dy, r = ((x - u[0]) * dx + (y - u[1]) * dy) / (L2 || 1)
    if (Math.abs(ex * dy - ey * dx) > 1e-3 * Math.hypot(ex, ey) * Math.sqrt(L2)) return false
    return r >= -1e-9 && r <= 1 + 1e-9 && Math.hypot(u[0] + r * dx - x, u[1] + r * dy - y) <= Math.max(tol, rim / 2)
  })
  const pts = e.nodes.map((id) => model.nodes.get(id)!.coords)
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length]
    if (onWall((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, q[0] - p[0], q[1] - p[1])) return
    const [s0, t0] = f.st[i], [s1, t1] = f.st[(i + 1) % f.st.length], len = Math.hypot(s1 - s0, t1 - t0)
    if (!(len > 0)) return
    // An edge's rim as a box in its own direction: stored as s/t extents of an edge-aligned frame is not possible here, so axis-aligned
    // edges (along s or along t) get a rim; skew edges are left open.
    const inward = Math.sign(area) || 1
    if (Math.abs(t1 - t0) <= tol) boxes.push({ part: 'rim', s0: Math.min(s0, s1), s1: Math.max(s0, s1), t0: inward * (s1 - s0) > 0 ? t0 : t0 - rim, t1: inward * (s1 - s0) > 0 ? t0 + rim : t0, z0: bottom, z1: top })
    else if (Math.abs(s1 - s0) <= tol) boxes.push({ part: 'rim', s0: inward * (t1 - t0) > 0 ? s0 - rim : s0, s1: inward * (t1 - t0) > 0 ? s0 : s0 + rim, t0: Math.min(t0, t1), t1: Math.max(t0, t1), z0: bottom, z1: top })
  })
  return { d: f.d, n: f.n, boxes, slab: { outline: pts.map((p) => [p[0], p[1]] as P2), z0: top, z1: f.z } }
}
