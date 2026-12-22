import type { CarapaceInputV1 } from '@/app/types/carapaceInputV1'
import type { StagePlan } from './runProgress'

/** How a run is made (Results › Options), saved with the project's display settings. */
export interface RunOptions {
  /** Stored value precision: f32 halves the results; pseudo-time, summaries and case changes stay f64 either way. */
  precision: 'f32' | 'f64'
  /** Keep every n-th step of time-history stages (each stage's first and last always); extremes still see every step. */
  transientEvery: number
  /** Native runs: solver threads, 0 = all cores. */
  threads: number
  /** Convergence diagnostics (Carapace `header.diagnostics`): normal is free; high adds hot DOFs, element blame, per-step events and the
   * time split at about 10% of run time. */
  diagnostics: 'normal' | 'high'
}

export const DEFAULT_RUN_OPTIONS: RunOptions = { precision: 'f32', transientEvery: 1, threads: 0, diagnostics: 'normal' }

/** The input as a run with these options sends it: the diagnostics level goes in the header. */
export function withRunOptions(input: CarapaceInputV1, o: RunOptions): CarapaceInputV1 {
  return o.diagnostics === 'high' ? { ...input, header: { ...input.header, diagnostics: 'high' } } : input
}

/** Options read from a saved project, invalid fields dropped to their defaults. */
export function parseRunOptions(raw: unknown): RunOptions {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const int = (v: unknown, min: number, d: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min ? v : d)
  return { precision: o.precision === 'f64' ? 'f64' : 'f32', transientEvery: int(o.transientEvery, 1, 1), threads: int(o.threads, 0, 0), diagnostics: o.diagnostics === 'high' ? 'high' : 'normal' }
}

/** The store's recording interval per stage (`StoreConfig.recordEvery`, `run --record-every`). */
export function recordEvery(input: CarapaceInputV1, o: RunOptions): number[] {
  return input.sequence.stages.map((s) => every(s.kind, o))
}
const every = (kind: string, o: RunOptions) => (kind === 'transient' ? Math.max(1, o.transientEvery) : 1)

/** About how big the results of a run with these stages and `columns` values per step will be: frames and tiles each hold every kept value, plus summaries and the step table. */
export function storeEstimate(plan: StagePlan[], columns: number, o: RunOptions): { samples: number; bytes: number } {
  const samples = plan.reduce((a, s) => a + (s.steps > 0 ? Math.ceil(s.steps / every(s.kind, o)) + 2 : 0), 0)
  const engineSteps = plan.reduce((a, s) => a + s.steps + 1, 0)
  const value = o.precision === 'f64' ? 8 : 4
  return { samples, bytes: 2 * columns * samples * value + plan.length * 6 * 8 * columns + engineSteps * 32 }
}

export function formatBytes(n: number): string {
  return n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(0)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`
}
