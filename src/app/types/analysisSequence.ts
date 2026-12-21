import type { RayleighDampingSpec } from '@/app/lib/rayleighDamping'
// Target shape for the future pysees -> Carapace compiler (see docs/pysees-carapace-handoff.md).
// Produced from AnalysisBlockDef.toStage()/toRecorders(), never stored in AnalysisHistory directly —
// AnalysisCommand stays the authored/procedural representation used for script export.

export type IntegratorSpec =
  | { kind: 'load-control'; increment: number }
  | { kind: 'displacement-control'; nodeTag: number; dof: 0 | 1 | 2; increment: number }

/** Provisional test-name union — align with carapace-core's actual convergence-test enum once the compiler lands. */
export interface ConvergenceSpec { testType: 'NormDispIncr' | 'NormUnbalance' | 'EnergyIncr'; tol: number; maxIter: number }

/** OpenSees algorithm names, mapped to carapace's `AlgorithmSpec` by the compiler. */
export type AlgorithmKind = 'linear' | 'newton-raphson' | 'modified-newton' | 'krylov-newton' | 'newton-line-search'

export interface TransientSpec {
  integrator: { kind: 'newmark'; gamma: number; beta: number }
  dt: number
  nSteps: number
  patterns?: number[]
  damping?: RayleighDampingSpec
  algorithm: AlgorithmKind
  convergence?: ConvergenceSpec
  /** Retry a step that fails to converge (Carapace's `recovery`; the export writes the same loop): at the same `dt` with each of
   * `attempts` (an algorithm and its iterations), then in pieces retried the same way (a failed piece halves the size, down to
   * `dt / 2^maxHalvings`; two converged pieces double it); `maxFailedAttempts` caps one step's failed attempts. */
  recovery?: { attempts: { algorithm: AlgorithmKind; maxIter: number }[]; maxHalvings: number; maxFailedAttempts?: number }
}

export type AnalysisStage =
  | {
      kind: 'static'
      id: string
      /** The case's name (an imported ETABS case); without one the case is named by its patterns. */
      name?: string
      steps: number
      integrator: IntegratorSpec
      algorithm: AlgorithmKind
      convergence?: ConvergenceSpec
      /** Load patterns (model pattern tags) this stage ramps. Omitted/empty = every pattern no other stage claims. */
      patterns?: number[]
      /** Freeze this stage's patterns at their final factor afterward (OpenSees `loadConst`). Defaults to true. */
      holdLoads?: boolean
      /** Explicit override of the patterns frozen afterward; normally derived from `patterns`/`holdLoads`. */
      holdPatternsAfter?: number[]
    }
  | { kind: 'modal'; id: string; modes: number }
  /** Response spectrum (OpenSees `eigen` + `responseSpectrumAnalysis` per mode): one recorded step per mode, that mode's peak response.
   * `seriesTag` is the spectrum (a Path time series: periods as times, Sa as values); `direction` 0-based; `damping` and `rule` are how
   * PySees combines the modes (`lib/spectrum.ts`), not part of the run. */
  | { kind: 'responseSpectrum'; id: string; modes: number; direction: number; seriesTag: number; scale: number; damping: number; rule: 'CQC' | 'SRSS'; name?: string }
  /** Reverts the model to its initial state (OpenSees `reset`): zero displacements and history, loads un-frozen. */
  | { kind: 'reset'; id: string }
  /** Installs the stud walls' sheathing (Carapace-only): stages before it take gravity down the framing alone. */
  | { kind: 'installSheathing'; id: string }
  /** Installs the staged elements (Carapace-only, `args.staged`): stress-free at the current state, carrying only later loads. */
  | { kind: 'installStaged'; id: string }
  | { kind: 'transient'; id: string; config: TransientSpec }

export type RecorderTargetKind = 'node' | 'element'
export type RecorderResponseKind = 'disp' | 'vel' | 'accel' | 'reaction' | 'force'

export interface RecorderSpec {
  id: string
  targetKind: RecorderTargetKind
  targetTags: number[]
  responseKind: RecorderResponseKind
  /** Zero-based DOF components, node recorders only. Omitted for element force recorders. */
  dofs?: number[]
}

export interface AnalysisSequence {
  version: 1
  stages: AnalysisStage[]
  recorders: RecorderSpec[]
}
