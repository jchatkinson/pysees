/**
 * Response spectrum results (`run-response-spectrum`): Carapace records each mode's peak response as one step of the stage (OpenSees
 * `responseSpectrumAnalysis -mode m`), and PySees combines them value by value, by CQC (Der Kiureghian's correlation for equal damping)
 * or SRSS. A combined value has no sign; in a load combination it is added and subtracted (`lib/combos.ts`).
 */

/** CQC correlation of modes with circular frequencies `wi`, `wj` and damping ratio `z` (Der Kiureghian 1981, equal damping). */
export function cqcRho(wi: number, wj: number, z: number): number {
  if (!(wi > 0) || !(wj > 0)) return wi === wj ? 1 : 0
  const r = wj / wi
  return (8 * z * z * (1 + r) * r ** 1.5) / ((1 - r * r) ** 2 + 4 * z * z * r * (1 + r) ** 2)
}

export type ModalRule = 'CQC' | 'SRSS'

/**
 * `out[i] = sqrt(Σ_m Σ_n ρ_mn r_m[i] r_n[i])` over the mode rows (`ρ` the identity for SRSS), every column but pseudo-time (index 0)
 * and the `descriptive` ones (taken from the first row).
 */
export function combineModes(rows: Float64Array[], omegas: number[], rule: ModalRule, damping: number, descriptive: number[] = []): Float64Array | null {
  if (!rows.length) return null
  const n = rows.length, out = new Float64Array(rows[0].length)
  const rho: number[][] = Array.from({ length: n }, (_, m) => Array.from({ length: n }, (_, k) => (m === k ? 1 : rule === 'SRSS' ? 0 : cqcRho(omegas[m], omegas[k], damping))))
  for (let i = 1; i < out.length; i++) {
    if (Number.isNaN(rows[0][i])) { out[i] = NaN; continue }
    let s = 0
    for (let m = 0; m < n; m++) {
      const a = rows[m][i]
      if (!a) continue
      s += a * a
      if (rule === 'CQC') for (let k = m + 1; k < n; k++) s += 2 * rho[m][k] * a * rows[k][i]
    }
    out[i] = Math.sqrt(Math.max(0, s))
  }
  for (const i of descriptive) out[i] = rows[0][i]
  out[0] = 0
  return out
}
