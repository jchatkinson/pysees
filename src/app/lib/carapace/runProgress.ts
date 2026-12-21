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
  /** The transient step under way between the attempts of its recovery (`stageStep` 1-based; the piece size is `dt / 2^halvings`). */
  inStep?: InStep
  /** Steps recovery took so far. */
  recovered?: number
  /** The last step with a failed attempt. */
  lastFailure?: { stageId: string | null; stageStep: number; time: number; verdict?: string; failedAttempts: number; deepestHalving: number }
  /** The costliest step so far (engine seconds). */
  worst?: { stageId: string | null; stageStep: number; time: number; seconds: number }
  /** The recovery piece size being carried across steps (`dt / 2^pieceHalvings`; 0 = whole steps). */
  pieceHalvings?: number
}

export interface InStep { stageStep: number; attempts: number; failedAttempts: number; halvings: number; fraction: number; nextAlgorithm: string; seconds: number }

/** What a failed attempt's verdict means, in one line. */
export const VERDICT_HINTS: Record<string, string> = {
  diverging: 'the corrections grow: a smaller step, or a mechanism or missing mass',
  oscillating: 'the corrections go up and down, often a material flipping between loading and unloading; a line search usually helps',
  stalling: 'the corrections stay the same size: a stale tangent (Newton instead of a reused one)',
  slow: 'the corrections fall steadily but ran out of iterations: more iterations',
  singular: 'the tangent would not factor: a mechanism, released or massless DOFs',
}

/** Colour per verdict (Tailwind text/fill classes), used by the chart markers and the Convergence timeline. */
export const VERDICT_COLORS: Record<string, string> = { diverging: '#dc2626', oscillating: '#d97706', stalling: '#7c3aed', slow: '#2563eb', singular: '#111827' }

/** Where a carried piece size started: the pseudo-time of the first record that carried it (kept by `nextProgress`). */
export interface CarriedSince { halvings: number; since: number }

/** Each stage's steps and the transient `dt` of each, for in-step and carried-size text. */
export function stageDt(input: CarapaceInputV1): (number | null)[] {
  return input.sequence.stages.map((s) => (s.kind === 'transient' ? s.dt : null))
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
export interface ProgressPoint { elapsed: number; steps: number; iterations: number; maxIterations: number; cutbacks: number; recovered?: number; verdict?: string }

export interface RunProgress {
  plan: StagePlan[]
  record: ProgressRecord | null
  /** Steps per second, smoothed over about the last 30 s. */
  rate: number
  history: ProgressPoint[]
  /** Since when the current carried piece size has run, or null when steps are whole. */
  carried?: CarriedSince | null
}

export const emptyProgress = (plan: StagePlan[]): RunProgress => ({ plan, record: null, rate: 0, history: [] })

const RATE_WINDOW_S = 30
const HISTORY_POINTS = 600

/** Folds a new record in: the smoothed rate and the convergence history (thinned to every other point once full). */
export function nextProgress(p: RunProgress, record: ProgressRecord): RunProgress {
  const dt = Math.max(0, record.elapsed - (p.record?.elapsed ?? 0))
  const alpha = p.record ? 1 - Math.exp(-dt / RATE_WINDOW_S) : 1
  // While a long step is under way the rate isn't fed zeros: the time left pauses instead of growing absurd.
  const inLongStep = !!record.inStep && record.steps === p.record?.steps
  const rate = !inLongStep && (record.stepsPerSecond > 0 || dt > 0) ? p.rate + alpha * (record.stepsPerSecond - p.rate) : p.rate
  const h = record.pieceHalvings ?? 0
  const carried = h > 0 ? (p.carried && p.carried.halvings > 0 ? { halvings: h, since: p.carried.since } : { halvings: h, since: record.pseudoTime }) : null
  // A record with no new steps (e.g. the final one) adds no convergence point.
  if (p.record && record.steps === p.record.steps) return { ...p, record, rate, carried }
  const newlyRecovered = (record.recovered ?? 0) - (p.record?.recovered ?? 0)
  const failure = record.lastFailure && record.lastFailure.stageStep !== p.record?.lastFailure?.stageStep ? record.lastFailure : null
  let history = [...p.history, { elapsed: record.elapsed, steps: record.steps, iterations: record.iterations.mean, maxIterations: record.iterations.max, cutbacks: record.cutbacks, ...(newlyRecovered > 0 ? { recovered: newlyRecovered, verdict: failure?.verdict } : {}) }]
  if (history.length > HISTORY_POINTS) history = history.filter((_, i) => i % 2 === 0 || i === history.length - 1)
  return { ...p, record, rate, history, carried }
}

/** A run's convergence history rebuilt from its step table (`steps.dat`), for a run followed after it started: about `points` points,
 * each the mean and most iterations and the cutbacks of a run of consecutive steps. Samples without a step (a stage's initial state, a
 * modal stage) are left out. */
export function historyFromSteps(t: { count: number; iterations: Uint16Array; retries: Uint16Array; elapsed: Float32Array; flags: Uint32Array; recoveryDetail?: Uint16Array }, points = 300): ProgressPoint[] {
  const out: ProgressPoint[] = []
  const per = Math.max(1, Math.ceil(t.count / points))
  let n = 0, sum = 0, max = 0, cut = 0, steps = 0, rec = 0, verdict = 0
  const push = (elapsed: number) => {
    out.push({ elapsed, steps, iterations: sum / n, maxIterations: max, cutbacks: cut, ...(rec ? { recovered: rec, ...(verdict ? { verdict: VERDICT_NAMES[verdict] } : {}) } : {}) })
    n = sum = max = cut = rec = verdict = 0
  }
  for (let i = 0; i < t.count; i++) {
    if (t.iterations[i] === 0 || (t.flags[i] & 4) !== 0) continue
    steps++; n++; sum += t.iterations[i]; max = Math.max(max, t.iterations[i]); cut += t.retries[i]
    if (t.recoveryDetail?.[i]) { rec++; verdict = ((t.flags[i] >>> 8) & 7) || verdict }
    if (n === per) push(t.elapsed[i])
  }
  if (n) push(t.elapsed[t.count - 1])
  return out
}

const VERDICT_NAMES = ['', 'diverging', 'oscillating', 'stalling', 'slow', 'singular']

/** Steps done and planned over the whole run. Stages before the current one count as done (a stage that stopped early on a
 * criterion counts its planned steps). */
export function runSteps(p: RunProgress): { done: number; total: number } {
  const total = p.plan.reduce((a, s) => a + s.steps, 0)
  const r = p.record
  if (!r || r.stageIndex === null) return { done: 0, total }
  if (r.done) return { done: total, total }
  const before = p.plan.slice(0, r.stageIndex).reduce((a, s) => a + s.steps, 0)
  // A step under way counts the share of it already converged, so the bar moves during a long recovering step.
  const partial = r.inStep ? r.inStep.fraction : 0
  return { done: before + Math.min(r.stageStep + partial, p.plan[r.stageIndex]?.steps ?? 0), total }
}

/** 0–1, or null when nothing plans steps. */
export function runFraction(p: RunProgress): number | null {
  const { done, total } = runSteps(p)
  return total > 0 ? Math.min(1, done / total) : null
}

/** Piece size as text: `dt/8`. */
export const pieceText = (halvings: number) => (halvings > 0 ? `dt/${2 ** halvings}` : 'dt')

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
