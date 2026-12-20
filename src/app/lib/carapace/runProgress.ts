import type { CarapaceInputV1 } from '@/app/types/carapaceInputV1'

/** Carapace's progress record (Carapace `docs/results-store.md` § Progress), from the wasm session's `progress()` or a native
 * `run --progress` line. Iteration mean/max, factorizations, cutbacks and the step rate are since the previous record. */
export interface ProgressRecord {
  stageIndex: number | null
  stageId: string | null
  kind: string | null
  stageCount: number
  stageStep: number
  stepsPlanned: number
  pseudoTime: number
  steps: number
  iterations: { last: number; mean: number; max: number }
  factorizations: number
  cutbacks: number
  elapsed: number
  stepsPerSecond: number
  done: boolean
  recordedSamples?: number
  storeBytes?: number
}

/** A stage as progress counts it: the steps it plans (a modal stage counts as one). */
export interface StagePlan { id: string; kind: string; steps: number }

export function stagePlan(input: CarapaceInputV1): StagePlan[] {
  return input.sequence.stages.map((s) => {
    const steps = 'steps' in s && typeof s.steps === 'number' ? s.steps : s.kind === 'responseSpectrum' ? s.modes : s.kind === 'modal' ? 1 : 0
    return { id: s.id, kind: s.kind, steps }
  })
}

/** One point of the run's convergence history (one per progress record). */
export interface ProgressPoint { elapsed: number; steps: number; iterations: number; maxIterations: number; cutbacks: number }

export interface RunProgress {
  plan: StagePlan[]
  record: ProgressRecord | null
  /** Steps per second, smoothed over about the last 30 s. */
  rate: number
  history: ProgressPoint[]
}

export const emptyProgress = (plan: StagePlan[]): RunProgress => ({ plan, record: null, rate: 0, history: [] })

const RATE_WINDOW_S = 30
const HISTORY_POINTS = 600

/** Folds a new record in: the smoothed rate and the convergence history (thinned to every other point once full). */
export function nextProgress(p: RunProgress, record: ProgressRecord): RunProgress {
  const dt = Math.max(0, record.elapsed - (p.record?.elapsed ?? 0))
  const alpha = p.record ? 1 - Math.exp(-dt / RATE_WINDOW_S) : 1
  const rate = record.stepsPerSecond > 0 || dt > 0 ? p.rate + alpha * (record.stepsPerSecond - p.rate) : p.rate
  // A record with no new steps (e.g. the final one) adds no convergence point.
  if (p.record && record.steps === p.record.steps) return { ...p, record, rate }
  let history = [...p.history, { elapsed: record.elapsed, steps: record.steps, iterations: record.iterations.mean, maxIterations: record.iterations.max, cutbacks: record.cutbacks }]
  if (history.length > HISTORY_POINTS) history = history.filter((_, i) => i % 2 === 0 || i === history.length - 1)
  return { ...p, record, rate, history }
}

/** Steps done and planned over the whole run. Stages before the current one count as done (a stage that stopped early on a
 * criterion counts its planned steps). */
export function runSteps(p: RunProgress): { done: number; total: number } {
  const total = p.plan.reduce((a, s) => a + s.steps, 0)
  const r = p.record
  if (!r || r.stageIndex === null) return { done: 0, total }
  if (r.done) return { done: total, total }
  const before = p.plan.slice(0, r.stageIndex).reduce((a, s) => a + s.steps, 0)
  return { done: before + Math.min(r.stageStep, p.plan[r.stageIndex]?.steps ?? 0), total }
}

/** 0–1, or null when nothing plans steps. */
export function runFraction(p: RunProgress): number | null {
  const { done, total } = runSteps(p)
  return total > 0 ? Math.min(1, done / total) : null
}

/** Seconds left at the smoothed rate, or null until there is a rate. Approximate: steps of different stages cost differently. */
export function timeRemaining(p: RunProgress): number | null {
  const { done, total } = runSteps(p)
  if (!p.record || p.rate <= 0 || total <= 0) return null
  return (total - done) / p.rate
}

/** Each stage's state for the stage list. */
export function stageStates(p: RunProgress): { id: string; kind: string; steps: number; done: number; state: 'done' | 'running' | 'waiting' }[] {
  const r = p.record
  return p.plan.map((s, i) => {
    const current = r?.stageIndex ?? -1
    if (r?.done || i < current) return { ...s, done: s.steps, state: 'done' as const }
    if (i === current) return { ...s, done: Math.min(r!.stageStep, s.steps), state: 'running' as const }
    return { ...s, done: 0, state: 'waiting' as const }
  })
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '—'
  if (seconds < 10) return `${seconds.toFixed(1)} s`
  const s = Math.round(seconds)
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ${s % 60} s`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}
