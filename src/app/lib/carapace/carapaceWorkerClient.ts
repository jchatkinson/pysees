import type { CarapaceRunResult } from '@/app/types/carapaceRun'
import type { ProgressRecord } from '@/app/lib/carapace/runProgress'
import type { StoreConfig } from '@/app/carapace/wasm/carapace_wasm'
import { inputHash, runInfoFor, type CompiledRun } from '@/app/lib/resultsStore/runInfo'
import * as results from '@/app/lib/resultsStorage/resultsStorageClient'

let worker: Worker | null = null
function getWorker(): Worker {
  if (!worker) worker = new Worker(new URL('@/app/workers/carapaceWorker.ts', import.meta.url), { type: 'module' })
  return worker
}

let runCounter = 0
export function nextCarapaceRunId(): string {
  return `run-${Date.now()}-${runCounter++}`
}

/** Browser runs kept in OPFS; older ones are deleted when a new run starts (never the one being shown). */
export const KEEP_BROWSER_RUNS = 5

export interface RunCarapaceOnWorkerOptions {
  /** Carapace's progress record, about every 250 ms and once at the end. */
  onProgress?: (record: ProgressRecord) => void
  /** The project the run is made from (`project.pysees.py` next to its results). */
  project?: string | null
  label?: string
  /** Run ids the pruning must keep (the run on screen). */
  keep?: string[]
  config?: StoreConfig
}

/** Runs a compiled model on the shared Carapace worker, which writes the results store to the run's OPFS directory
 * (`lib/resultsStore/opfs.ts`); the results worker reads it from there. */
export function runCarapaceOnWorker(runId: string, compiled: CompiledRun, options: RunCarapaceOnWorkerOptions = {}): { promise: Promise<CarapaceRunResult>; cancel: () => void } {
  const w = getWorker()
  const promise = (async () => {
    const hash = await inputHash(compiled.input)
    await results.pruneRuns(KEEP_BROWSER_RUNS - 1, options.keep ?? []).catch(() => {})
    // Kept runs shouldn't be evicted under storage pressure; the browser may grant this silently or not at all.
    void navigator.storage?.persist?.().catch(() => false)
    const info = runInfoFor(runId, compiled, hash, options.label)
    const config: StoreConfig = { precision: 'f32', inputHash: hash, ...options.config }
    return new Promise<CarapaceRunResult>((resolve, reject) => {
      const onMessage = (e: MessageEvent) => {
        const msg = e.data
        if (msg.runId !== runId) return
        switch (msg.type) {
          case 'progress':
            options.onProgress?.(msg.record)
            return
          case 'complete': cleanup(); resolve(msg.result); return
          case 'cancelled': cleanup(); reject(new Error('cancelled')); return
          case 'error': cleanup(); reject(new Error(msg.error)); return
        }
      }
      const cleanup = () => { w.removeEventListener('message', onMessage); void results.forgetRun(runId).catch(() => {}) }
      w.addEventListener('message', onMessage)
      w.postMessage({ type: 'run', runId, input: compiled.input, info, project: options.project ?? null, config })
    })
  })()
  const cancel = () => w.postMessage({ type: 'cancel', runId })
  return { promise, cancel }
}
