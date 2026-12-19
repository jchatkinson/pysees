import type { MaterialSpec } from '@/app/types/carapaceInputV1'
import { carapaceWasmSync } from '@/app/lib/carapace/wasm'
import type { Backbone } from '@/app/lib/perform3d/parse'

/**
 * Perform-3D inelastic components as HystereticSM (`docs/perform3d-import-plan.md` §5): not a 1:1 response, a fast approximation to
 * iterate on before a final Perform run.
 *
 * A YULRX backbone keeps all its points per side: Y (yield), U (ultimate, trilinear only), L and R (strength loss, R at `R/U` of the
 * peak), or the peak strength carried to X when there is no strength loss. HystereticSM stays at the last point's strength beyond a
 * falling last segment (Perform's residual) and extrapolates a rising or flat one, so every side ends falling or flat. A rigid-plastic
 * component (F-D type 3, initial stiffness 0) lists plastic deformations; it gets an elastic `penalty` stiffness, and its deformations
 * are measured from Y. Perform's energy dissipation factor (loop area over the unpinched loop's) is matched by pinching fitted with
 * Carapace's material probe at one deformation.
 */

export type Pt = [force: number, deformation: number]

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
  else if (s.dx !== undefined) pts.push([peak, at(s.dx)])
  return flatEnd(increasing(pts))
}

/** Drops points that do not move the deformation on (a strength-loss point at or before U, say). */
function increasing(pts: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const p of pts) if (!out.length || p[1] > out.at(-1)![1] * (1 + 1e-9)) out.push(p)
  return out
}

/** At least two points, the last segment falling or flat: a rising end gets the last strength carried on to twice its deformation. */
export function flatEnd(p: Pt[]): Pt[] {
  const last = p.at(-1)!
  return p.length >= 2 && last[0] <= p.at(-2)![0] ? p : [...p, [last[0], 2 * last[1]]]
}

const neg = (p: Pt[]): Pt[] => p.map(([f, d]) => [-f, -d])

/** OpenSees `HystereticSM` args after the tag. Only the force is pinched (`pinchX` 1): the loop area then scales almost in proportion
 * to `pinchY`, where pinching both barely changes it. No damage. */
export const hystereticSmArgs = (pos: Pt[], negative: Pt[], pinch: number) =>
  ['-posEnv', ...pos.flat(), '-negEnv', ...neg(negative).flat(), ...(pinch < 1 ? ['-pinch', 1, pinch] : [])]

const specOf = (pos: Pt[], negative: Pt[], pinch: number): MaterialSpec => ({ kind: 'hystereticSm', posEnv: pos, negEnv: neg(negative), pinch: [1, pinch] })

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
 * The `pinchY` whose loop at `amplitude` has `factor` times the area of the unpinched loop (the same points without pinching), by
 * bisection. 1 for a factor of 1 or more.
 */
export function fitPinch(pos: Pt[], negative: Pt[], amplitude: number, factor: number): number {
  if (!(factor < 0.999) || !(amplitude > 0)) return 1
  const key = JSON.stringify([pos, negative, amplitude, factor])
  const hit = fits.get(key)
  if (hit !== undefined) return hit
  const full = loopArea(specOf(pos, negative, 1), amplitude)
  const ratio = (p: number) => loopArea(specOf(pos, negative, p), amplitude) / full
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
