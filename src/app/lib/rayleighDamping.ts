/** Which tangent an anchored beta multiplies: `current` (OpenSees betaK) or `committed` (betaKcomm). Absent means `current`. */
export type DampingStiffness = 'current' | 'committed'

export interface ModalDampingAnchors { mode1: number; mode2: number; ratio: number; stiffness?: DampingStiffness }

/**
 * Carapace's transient `damping`: OpenSees' `rayleigh alphaM betaK betaKinit betaKcomm`,
 * C = alphaM M + betaK Kcurrent + betaKComm Kcommitted. Carapace refuses a nonzero `betaKInit`
 * and rejects any other key, so build it only from these fields.
 */
export interface RayleighDampingSpec { alphaM: number; betaK: number; betaKInit?: number; betaKComm?: number; modalAnchors?: ModalDampingAnchors }

/**
 * Equal damping ratio at two anchor frequencies, or coefficients given directly.
 * `dampingStiffness` ('Committed' | 'Current') picks the tangent the anchored beta multiplies; blocks saved before it
 * existed have none and keep the current tangent.
 */
export function rayleighDamping(params: Record<string, unknown>) {
  let alphaM = Number(params.alphaM ?? 0), betaK = Number(params.betaK ?? 0), betaKComm = Number(params.betaKComm ?? 0)
  const stiffness: DampingStiffness = params.dampingStiffness === 'Committed' ? 'committed' : 'current'
  let modalAnchors: ModalDampingAnchors | undefined
  let omega1: number | undefined, omega2: number | undefined, error: string | undefined
  if (params.dampingMode === 'Modal periods') {
    const mode = (value: unknown) => Number(/^T([1-9]\d*)$/i.exec(String(value).trim())?.[1] ?? NaN)
    const mode1 = mode(params.modalPeriod1 ?? 'T1'), mode2 = mode(params.modalPeriod2 ?? 'T3')
    const percent = Number(params.dampingPercent ?? 5)
    if (![mode1, mode2].every((v) => Number.isSafeInteger(v) && v > 0 && v <= 0xffffffff)) error = 'Use a modal period name such as T1 or T3.'
    else if (params.dampingPercent === '' || !Number.isFinite(percent) || percent < 0 || percent > 100) error = 'Damping must be between 0 and 100 percent.'
    else { modalAnchors = { mode1, mode2, ratio: percent / 100, ...(stiffness === 'committed' ? { stiffness } : {}) }; alphaM = 0; betaK = 0; betaKComm = 0 }
  } else if (params.dampingMode === 'Anchor periods') {
    const t1 = Number(params.period1), t2 = Number(params.period2), percent = Number(params.dampingPercent ?? 5)
    if (![t1, t2].every((t) => Number.isFinite(t) && t > 0) || !Number.isFinite(t1 + t2)) error = 'Both anchor periods must be positive, finite values in seconds.'
    else if (params.dampingPercent === '' || !Number.isFinite(percent) || percent < 0 || percent > 100) error = 'Damping must be between 0 and 100 percent.'
    else {
      omega1 = 2 * Math.PI / t1; omega2 = 2 * Math.PI / t2
      const zeta = percent / 100
      // Period form avoids multiplying two potentially large angular frequencies.
      alphaM = 4 * Math.PI * zeta / (t1 + t2)
      const beta = zeta / Math.PI * (t1 / (t1 + t2)) * t2
      if (stiffness === 'committed') { betaK = 0; betaKComm = beta } else { betaK = beta; betaKComm = 0 }
    }
  }
  if (!error && (![alphaM, betaK, betaKComm].every((v) => Number.isFinite(v) && v >= 0) ||
    (omega1 !== undefined && ![omega1, omega2].every((v) => Number.isFinite(v))))) error = 'Damping coefficients and frequencies must be finite and nonnegative.'
  return { alphaM: error ? NaN : alphaM, betaK: error ? NaN : betaK, betaKComm: error ? NaN : betaKComm, stiffness, omega1, omega2, modalAnchors, error }
}

/**
 * The stage's damping from the block params: only the wire keys, `betaKComm` omitted when zero. A `betaKInit` in the
 * params (the block has no field for it) is passed on so the compiler reports it instead of dropping it.
 */
export function rayleighDampingSpec(params: Record<string, unknown>): RayleighDampingSpec {
  const { alphaM, betaK, betaKComm, modalAnchors } = rayleighDamping(params)
  const coefficients = params.dampingMode === undefined || params.dampingMode === 'Coefficients'
  const betaKInit = coefficients && params.betaKInit !== undefined ? Number(params.betaKInit) : 0
  return { alphaM, betaK, ...(betaKInit !== 0 ? { betaKInit } : {}), ...(betaKComm !== 0 ? { betaKComm } : {}), ...(modalAnchors ? { modalAnchors } : {}) }
}
