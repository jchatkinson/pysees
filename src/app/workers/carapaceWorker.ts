import { nextStepBudget } from '@/app/lib/carapace/stepBudget'
import { openRunSink, QUOTA_MARK, RUN_INFO, RUN_PROJECT, runDir, writeFileSync } from '@/app/lib/resultsStore/opfs'
import type { PyseesRunInfo } from '@/app/lib/resultsStore/storeRun'
import type { CarapaceInputV1 } from '@/app/types/carapaceInputV1'
import type { CarapaceRunResult } from '@/app/types/carapaceRun'
import type { StoreConfig } from '@/app/carapace/wasm/carapace_wasm'
import type { ProgressRecord } from '@/app/lib/carapace/runProgress'
import { thrownText } from '@/app/lib/carapace/runError'

/** Coarse, run-oriented messages, each carrying a runId so the UI can ignore responses for a run it's no longer displaying. A run
 * writes its results straight to its OPFS directory (`lib/resultsStore/opfs.ts`): Carapace's store writer is attached to the
 * session, so no step data crosses into JS or to the main thread. */
type InMsg =
  | { type: 'run'; runId: string; input: CarapaceInputV1; info: PyseesRunInfo; project: string | null; config: StoreConfig }
  | { type: 'cancel'; runId: string }

type OutMsg =
  | { type: 'accepted'; runId: string }
  | { type: 'progress'; runId: string; record: ProgressRecord }
  | { type: 'complete'; runId: string; result: CarapaceRunResult }
  | { type: 'cancelled'; runId: string }
  | { type: 'error'; runId: string; error: string }

const ctx = self as unknown as {
  postMessage: (msg: OutMsg) => void
  onmessage: ((e: MessageEvent<InMsg>) => void) | null
}

const PROGRESS_INTERVAL_MS = 250
// A live reader (the results worker) sees samples, the step table and running summaries up to the last checkpoint.
const CHECKPOINT_INTERVAL_MS = 1000

let wasmModule: typeof import('@/app/carapace/wasm/carapace_wasm.js') | null = null
async function loadWasm() {
  if (!wasmModule) {
    const mod = await import('@/app/carapace/wasm/carapace_wasm.js')
    await mod.default()
    wasmModule = mod
  }
  return wasmModule
}

/** Yields to the worker's event loop between advance() calls so a queued `cancel` message (a macrotask, like this one) gets a
 * chance to run; a microtask (bare `await Promise.resolve()`) would not. */
function yieldToEventLoop() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0))
}

const cancelledRuns = new Set<string>()

// The part of `carapace_wasm`'s store-mode `advance()` result this worker reads.
interface WasmStepOutcome {
  done: boolean
  stepsTaken: number
  error: CarapaceRunResult['error']
  recordedSamples: number
}

async function runOne(runId: string, input: CarapaceInputV1, info: PyseesRunInfo, project: string | null, config: StoreConfig) {
  const { decodeInput } = await loadWasm()
  const dir = await runDir(runId, true)
  await writeFileSync(dir, RUN_INFO, JSON.stringify(info))
  if (project) await writeFileSync(dir, RUN_PROJECT, project)
  const { sink, close } = await openRunSink(dir)
  let session: ReturnType<typeof decodeInput> | null = null
  try {
    session = decodeInput(input)
    session.attachStore(sink, config)
    const stagesRun: string[] = []
    let error: CarapaceRunResult['error'] = null
    let lastProgressAt = 0, lastCheckpointAt = performance.now(), budget = 1, recordedSamples = 0
    let status: 'complete' | 'failed' | 'cancelled' = 'complete'
    for (;;) {
      if (cancelledRuns.has(runId)) { cancelledRuns.delete(runId); status = 'cancelled'; break }
      const stageId = session.currentStageId()
      if (stageId && stagesRun[stagesRun.length - 1] !== stageId) stagesRun.push(stageId)
      const started = performance.now()
      const outcome = session.advance(budget) as unknown as WasmStepOutcome
      const now = performance.now()
      budget = nextStepBudget(budget, outcome.stepsTaken, now - started)
      recordedSamples = outcome.recordedSamples
      if (outcome.error) { error = outcome.error; status = 'failed'; break }
      if (now - lastCheckpointAt > CHECKPOINT_INTERVAL_MS) { session.checkpointStore(); lastCheckpointAt = now }
      if (now - lastProgressAt > PROGRESS_INTERVAL_MS) {
        ctx.postMessage({ type: 'progress', runId, record: session.progress() as ProgressRecord })
        lastProgressAt = now
      }
      if (outcome.done) break
      await yieldToEventLoop()
    }
    // Modes of every modal stage that finished are kept even if a later stage failed or the run was cancelled.
    session.finishStore(status, error ?? undefined)
    ctx.postMessage({ type: 'progress', runId, record: { ...(session.progress() as ProgressRecord), done: status === 'complete' } })
    // Counted from the sequence: `modalResults()` would copy every mode shape out of the engine. The last stage of a run that stopped
    // early didn't finish.
    const finished = new Set(status === 'complete' ? stagesRun : stagesRun.slice(0, -1))
    const modalStageCount = input.sequence.stages.filter((s) => (s.kind === 'modal' || s.kind === 'responseSpectrum') && finished.has(s.id)).length
    if (status === 'cancelled') { ctx.postMessage({ type: 'cancelled', runId }); return }
    const result: CarapaceRunResult = { stagesRun, finalStageId: session.currentStageId(), error, sampleCount: recordedSamples, modalStageCount }
    ctx.postMessage({ type: 'complete', runId, result })
  } catch (e) {
    // Leave a readable store that says why it stopped.
    try { session?.finishStore('failed', { kind: 'exception', detail: thrownText(e) }) } catch { /* the store itself failed */ }
    throw e
  } finally {
    close()
  }
}

ctx.onmessage = (e) => {
  const msg = e.data
  if (msg.type === 'run') {
    ctx.postMessage({ type: 'accepted', runId: msg.runId })
    runOne(msg.runId, msg.input, msg.info, msg.project, msg.config).catch((error) => {
      const text = thrownText(error)
      ctx.postMessage({ type: 'error', runId: msg.runId, error: text.includes(QUOTA_MARK) ? 'Browser storage is full: delete older runs (Results › Runs) or record fewer steps, then run again.' : text })
    })
  } else if (msg.type === 'cancel') {
    cancelledRuns.add(msg.runId)
  }
}
