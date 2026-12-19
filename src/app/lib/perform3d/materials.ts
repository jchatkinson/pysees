import type { MaterialSpec } from '@/app/types/carapaceInputV1'
import { carapaceWasmSync } from '@/app/lib/carapace/wasm'
import type { Backbone } from '@/app/lib/perform3d/parse'

/**
 * Perform-3D inelastic components as the materials Carapace has (`docs/perform3d-import-plan.md` §5): not a 1:1 response, a fast
 * approximation to iterate on before a final Perform run.
 *
 * A YULRX backbone becomes up to four points per side: Y (yield), U (ultimate, trilinear only), L and R (strength loss, R at `R/U` of
 * the peak). A rigid-plastic component (F-D type 3, initial stiffness 0) lists plastic deformations; it gets an elastic `penalty`
 * stiffness, and its deformations are measured from Y. Hysteretic takes three points per side (Y U R when there are four, so strength
 * loss starts at U instead of L); Pinching4 takes four. Beyond the last point both stay at its strength, like Perform's residual.
 * Perform's energy dissipation factor (loop area over the unpinched loop's) is matched by pinching fitted with Carapace's material
 * probe at one deformation.
 */

export type Pt = [force: number, deformation: number]
export interface Side { points: Pt[]; fit?: { amplitude: number; factor: number } }

/** One side of a backbone, as positive points (force, deformation from zero). `penalty`: the initial stiffness of a rigid-plastic one. */
export function sidePoints(b: Backbone, which: 'pos' | 'neg', penalty?: number): Pt[] {
  const s = which === 'neg' ? b.neg ?? b.pos : b.pos
  const k0 = b.initial > 0 ? b.initial : penalty
  if (!(k0 && k0 > 0)) throw new Error('rigid-plastic component without a penalty stiffness')
  const dy = s.y / k0
  const at = (d: number) => (b.initial > 0 ? d : dy + d)
  const pts: Pt[] = [[s.y, dy]]
  if (s.u !== undefined && s.du !== undefined) pts.push([s.u, at(s.du)])
  const peak = s.u ?? s.y
  if (s.dl !== undefined && s.dr !== undefined && s.ru !== undefined && s.dr > s.dl) pts.push([peak, at(s.dl)], [s.ru * peak, at(s.dr)])
  return increasing(pts)
}

/** Drops points that do not move the deformation on (a strength-loss point at or before U, say). */
function increasing(pts: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const p of pts) if (!out.length || p[1] > out.at(-1)![1] * (1 + 1e-9)) out.push(p)
  return out
}

/** Exactly three points for Hysteretic: Y U R of four, or the last strength carried on. */
export function threePoints(p: Pt[]): Pt[] {
  if (p.length >= 4) return [p[0], p[1], p.at(-1)!]
  if (p.length === 3) return p
  const last = p.at(-1)!
  return p.length === 2 ? [...p, [last[0], 2 * last[1]]] : [last, [last[0], 10 * last[1]], [last[0], 100 * last[1]]]
}

/** Exactly four points for Pinching4: a midpoint in the first span when there are three, the last strength carried on otherwise. */
export function fourPoints(p: Pt[]): Pt[] {
  if (p.length >= 4) return p.slice(0, 4)
  if (p.length === 3) return [p[0], [p[0][0] + 0.5 * (p[1][0] - p[0][0]), 0.5 * (p[0][1] + p[1][1])], p[1], p[2]]
  const last = p.at(-1)!
  return [...p, ...[2, 3, 4].slice(0, 4 - p.length).map((k): Pt => [last[0], k * last[1]])]
}

const neg = (p: Pt[]): Pt[] => p.map(([f, d]) => [-f, -d])

/** OpenSees `Hysteretic` args after the tag: p1 p2 p3 n1 n2 n3 pinchX pinchY damage1 damage2 beta. Only the force is pinched
 * (`pinchX` 1): the loop area then scales almost in proportion to `pinchY`, where pinching both barely changes it. */
export const hystereticArgs = (pos: Pt[], negative: Pt[], pinch: number) =>
  [...threePoints(pos).flat(), ...neg(threePoints(negative)).flat(), 1, pinch, 0, 0, 0]

/** OpenSees `Pinching4` args after the tag (both sides, no damage). */
export const pinching4Args = (pos: Pt[], negative: Pt[], rForce: number) => {
  const r = [PINCH4_RDISP, rForce, 0]
  return [...fourPoints(pos).flat(), ...neg(fourPoints(negative)).flat(), ...r, ...r, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, GAMMA_E, 'energy']
}
/** Pinching4's energy capacity factor: no damage is modelled (every gamma is 0), but it must not be 0 (an energy ratio over it). */
const GAMMA_E = 10
/** Pinching4's reloading target deformation, as a fraction of the previous peak (the force fraction is fitted). */
const PINCH4_RDISP = 0.5

const specOf = (kind: 'hysteretic' | 'pinching4', pos: Pt[], negative: Pt[], p: number): MaterialSpec => {
  if (kind === 'hysteretic') {
    const [a, b, c] = threePoints(pos), [d, e, f] = neg(threePoints(negative))
    return { kind: 'hysteretic', mom1p: a[0], rot1p: a[1], mom2p: b[0], rot2p: b[1], mom3p: c[0], rot3p: c[1], mom1n: d[0], rot1n: d[1], mom2n: e[0], rot2n: e[1], mom3n: f[0], rot3n: f[1], pinchX: 1, pinchY: p, damfc1: 0, damfc2: 0, beta: 0 }
  }
  const [a, b, c, d] = fourPoints(pos), [e, f, g, h] = neg(fourPoints(negative))
  const zero: [number, number, number, number] = [0, 0, 0, 0]
  return {
    kind: 'pinching4', stress1p: a[0], strain1p: a[1], stress2p: b[0], strain2p: b[1], stress3p: c[0], strain3p: c[1], stress4p: d[0], strain4p: d[1],
    stress1n: e[0], strain1n: e[1], stress2n: f[0], strain2n: f[1], stress3n: g[0], strain3n: g[1], stress4n: h[0], strain4n: h[1],
    rDispP: PINCH4_RDISP, rForceP: p, uForceP: 0, rDispN: PINCH4_RDISP, rForceN: p, uForceN: 0,
    gammaKParams: zero, gammaKLimit: 0, gammaDParams: zero, gammaDLimit: 0, gammaFParams: zero, gammaFLimit: 0, gammaE: GAMMA_E, dmgCyc: 'energyBased',
  } as MaterialSpec
}

/** Area of the second full cycle (+A → −A → +A, after a first loading to +A and a full first cycle) through Carapace's probe. */
export function loopArea(spec: MaterialSpec, amplitude: number, steps = 120): number {
  const probe = carapaceWasmSync().createMaterialProbe({ material: spec, arena: [] } as never)
  try {
    const path: number[] = []
    const leg = (from: number, to: number) => { for (let k = 1; k <= steps; k++) path.push(from + ((to - from) * k) / steps) }
    leg(0, amplitude); leg(amplitude, -amplitude); leg(-amplitude, amplitude)
    const start = path.length
    leg(amplitude, -amplitude); leg(-amplitude, amplitude)
    let area = 0, prev: { strain: number; stress: number } | null = null
    path.forEach((target, i) => {
      const s = probe.applyStrain(target) as { strain: number; stress: number }
      if (i >= start && prev) area += 0.5 * (s.stress + prev.stress) * (s.strain - prev.strain)
      prev = s
    })
    return Math.abs(area)
  } finally {
    probe.free()
  }
}

const fits = new Map<string, number>()

/**
 * The pinching parameter (Hysteretic `pinchY`, Pinching4 `rForce`) whose loop at `amplitude` has `factor` times the area of
 * the unpinched loop (Hysteretic without pinching on the same points), by bisection. 1 for a factor of 1 or more.
 */
export function fitPinch(kind: 'hysteretic' | 'pinching4', pos: Pt[], negative: Pt[], amplitude: number, factor: number): number {
  if (!(factor < 0.999) || !(amplitude > 0)) return 1
  const key = JSON.stringify([kind, pos, negative, amplitude, factor])
  const hit = fits.get(key)
  if (hit !== undefined) return hit
  const full = loopArea(specOf('hysteretic', pos, negative, 1), amplitude)
  const ratio = (p: number) => loopArea(specOf(kind, pos, negative, p), amplitude) / full
  let lo = 0.01, hi = 1
  if (ratio(lo) >= factor) return fits.set(key, lo), lo
  if (ratio(hi) <= factor) return fits.set(key, hi), hi
  for (let k = 0; k < 24; k++) {
    const mid = 0.5 * (lo + hi)
    if (ratio(mid) < factor) lo = mid
    else hi = mid
  }
  const p = Math.round(0.5 * (lo + hi) * 1e4) / 1e4
  fits.set(key, p)
  return p
}

/**
 * Where to match the energy factor: SM1A/CM1A list `[Y, d1, f1, d2, f2, d3, f3, X]` (the middle point is used); hinges list
 * `[Y, U, L, R, X]` (U when trilinear, else Y at twice the yield deformation).
 */
export function energyTarget(type: string, b: Backbone, pts: Pt[]): { amplitude: number; factor: number } | undefined {
  const e = b.energy
  if (!e?.length) return undefined
  if (type === 'SM1A' || type === 'CM1A') return e.length >= 5 ? { amplitude: e[3], factor: e[4] } : { amplitude: 3 * pts[0][1], factor: e[0] }
  return pts.length >= 2 && b.pos.u !== undefined ? { amplitude: pts[1][1], factor: e[1] } : { amplitude: 2 * pts[0][1], factor: e[0] }
}
