// A run's convergence report, read from its results store (Carapace `docs/results-store.md`): one entry per engine step with its
// cost and recovery, the failed attempts (`attempts.jsonl`), high diagnostics' events, each stage's recovery totals and the pre-flight
// warnings, plus the maps from Carapace's node, element-row and material indices to the model's tags.

import { STEP_CARRIED, STEP_INITIAL, stepVerdict, unpackRecoveryDetail, VERDICTS, type AttemptEntry, type EventEntry, type InstallState, type PreflightWarning, type StageConvergence, type StoreReader } from './reader'
import type { PyseesRunInfo } from './storeRun'

/** One engine step of a static or transient stage. `seconds` is its cost (the difference of consecutive `elapsed`); `stageStep` 1-based. */
export interface ConvergenceStep {
  index: number; stage: number; stageStep: number; time: number; recorded: number; iterations: number; factorizations: number
  failedAttempts: number; seconds: number; verdict: string | null; carried: boolean; deepest: number; end: number; rung: number; recovered: boolean
}

export interface ConvergenceReport {
  diagnostics: 'normal' | 'high'
  stages: { index: number; id: string; kind: string }[]
  steps: ConvergenceStep[]
  attempts: AttemptEntry[]
  events: EventEntry[]
  convergence: StageConvergence[]
  warnings: PreflightWarning[]
  installState: InstallState[]
  /** Model node tag of each Carapace node index. */
  nodeTags: number[]
  /** Per wire element table, the element tag of each row (absent for runs made before it was recorded). */
  elementRows: Record<string, number[]>
  materialTags: number[]
}

export async function convergenceReport(reader: StoreReader, info: PyseesRunInfo): Promise<ConvergenceReport> {
  const t = await reader.steps()
  const steps: ConvergenceStep[] = []
  const count = new Map<number, number>()
  let previous = 0
  for (let i = 0; i < t.count; i++) {
    const elapsed = t.elapsed[i], seconds = Math.max(0, elapsed - previous)
    previous = elapsed
    // The stage's initial sample and modal or reset samples took no step.
    if ((t.flags[i] & STEP_INITIAL) !== 0 || t.iterations[i] === 0) continue
    const stage = t.stage[i], stageStep = (count.get(stage) ?? 0) + 1
    count.set(stage, stageStep)
    const d = unpackRecoveryDetail(t.recoveryDetail[i]), v = stepVerdict(t.flags[i])
    steps.push({
      index: i, stage, stageStep, time: t.time[i], recorded: t.recorded[i], iterations: t.iterations[i], factorizations: t.factorizations[i],
      failedAttempts: t.retries[i], seconds, verdict: v ? VERDICTS[v] : null, carried: (t.flags[i] & STEP_CARRIED) !== 0, ...d,
      recovered: t.recoveryDetail[i] !== 0 || v !== 0,
    })
  }
  const m = reader.manifest
  return {
    diagnostics: m.diagnostics ?? 'normal',
    stages: m.stages.map((s) => ({ index: s.index, id: s.id, kind: s.kind })),
    steps,
    attempts: await reader.attempts(),
    events: await reader.events(),
    convergence: m.convergence ?? [],
    warnings: m.warnings ?? [],
    installState: m.installState ?? [],
    nodeTags: info.run.nodeTags ?? [],
    elementRows: info.elementRows ?? {},
    materialTags: info.materialTags ?? [],
  }
}

/** A stage's recovery totals computed from its steps, for stores without the manifest's `convergence` (or to cross-check it). */
export function stepTotals(steps: ConvergenceStep[]) {
  const byVerdict: Record<string, number> = {}
  let recovered = 0, failed = 0, seconds = 0, deepest = 0
  for (const s of steps) {
    seconds += s.seconds
    if (!s.recovered) continue
    recovered++; failed += s.failedAttempts; deepest = Math.max(deepest, s.deepest)
    if (s.verdict) byVerdict[s.verdict] = (byVerdict[s.verdict] ?? 0) + 1
  }
  return { recovered, failed, seconds, deepest, byVerdict }
}

/** Carapace's pre-flight warnings as run diagnostics, naming the model's nodes, elements and materials. */
export function preflightDiagnostics(r: ConvergenceReport) {
  return r.warnings.map((w) => {
    const nodes = w.nodes.map((n) => r.nodeTags[n]).filter((t): t is number => t !== undefined)
    const elements = w.elements.map(([k, row]) => elementTagOf(r, k, row)).filter((t): t is number => t !== null)
    const materials = w.materials.map((m) => r.materialTags[m] ?? m)
    const named = [nodes.length ? `nodes ${list(nodes)}` : '', elements.length ? `elements ${list(elements)}` : '', materials.length ? `materials ${list(materials)}` : ''].filter(Boolean).join('; ')
    return { severity: 'warning' as const, message: `Pre-flight: ${w.message}${named ? ` (${named})` : ''}`, commandIndex: -1, ...(nodes.length || elements.length ? { select: { nodes, elements } } : {}) }
  })
}
const list = (tags: number[]) => (tags.length > 8 ? `${tags.slice(0, 8).join(', ')} … +${tags.length - 8}` : tags.join(', '))

/** The model's element tag for Carapace's `[kind, row]`, or null. */
export const elementTagOf = (r: ConvergenceReport, kind: string, row: number): number | null => r.elementRows[kind]?.[row] ?? null

/** An element's state at one recorded sample, from the `nonlinearity` channels (high diagnostics). */
export interface ElementState { kind: string; row: number; tag: number | null; tangentRatio: number; regime: number }

/** The most nonlinear elements at recorded sample `sample` (smallest tangent ratio first, `limit` of them) and how many are in each
 * regime; null when the run recorded no nonlinearity. */
export async function nonlinearityAt(reader: StoreReader, info: PyseesRunInfo, sample: number, limit = 30): Promise<{ top: ElementState[]; regimes: number[]; tags: number[]; tagRegimes: number[] } | null> {
  const recs = info.nonlinearity ?? []
  if (!recs.length || sample < 0 || sample >= reader.recordedSamples) return null
  const row = await reader.rows(sample, 1)
  const states: ElementState[] = [], regimes = [0, 0, 0, 0]
  for (const rec of recs) {
    const ch = reader.manifest.channels[rec.recorder]
    if (!ch) continue
    rec.rows.forEach((r, k) => {
      const ratio = row[ch.column + 2 * k], regime = row[ch.column + 2 * k + 1]
      if (!Number.isFinite(ratio) || !Number.isFinite(regime)) return
      regimes[regime] = (regimes[regime] ?? 0) + 1
      if (regime !== 0) states.push({ kind: rec.kind, row: r, tag: info.elementRows?.[rec.kind]?.[r] ?? null, tangentRatio: ratio, regime })
    })
  }
  states.sort((a, b) => a.tangentRatio - b.tangentRatio)
  // Every element off the elastic branch, for the viewport overlay.
  const off = states.filter((e) => e.tag !== null)
  return { top: states.slice(0, limit), regimes, tags: off.map((e) => e.tag!), tagRegimes: off.map((e) => e.regime) }
}
