import type { RecorderKind, StorageReply, StorageRequest } from '@/app/types/resultsStorage'
import { companion, useCompanion } from '@/app/lib/companion/client'
import { isNative } from '@/app/lib/companion/ids'

let worker: Worker | null = null
/** Requests awaiting a reply, by request id: one listener routes every reply, rather than one listener per request checking each. */
const pending = new Map<string, { resolve: (reply: StorageReply) => void; reject: (error: Error) => void }>()
function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('@/app/workers/resultsStorageWorker.ts', import.meta.url), { type: 'module' })
    worker.addEventListener('message', (e: MessageEvent<StorageReply>) => {
      const reply = e.data, waiting = pending.get(reply.requestId)
      if (!waiting) return
      pending.delete(reply.requestId)
      if (reply.type === 'storageError') waiting.reject(new Error(reply.detail))
      else waiting.resolve(reply)
    })
  }
  return worker
}

let requestCounter = 0
function nextRequestId(): string {
  return `req-${Date.now()}-${requestCounter++}`
}

function post<R extends StorageReply>(request: StorageRequest): Promise<R> {
  const w = getWorker()
  return new Promise((resolve, reject) => {
    pending.set(request.requestId, { resolve: (reply) => resolve(reply as R), reject })
    w.postMessage(request)
  })
}

// Native runs are read over the companion's data socket, which the worker opens with a ticket from the tab's control connection.
let companionReady: Promise<void> | null = null
function ensureCompanionData(): Promise<void> {
  companionReady ??= (async () => {
    const port = useCompanion.getState().port
    if (port === null || useCompanion.getState().status !== 'paired') throw new Error('The companion is not connected: start pysees-mcp to read native runs.')
    const ticket = await companion.dataTicket()
    await post({ type: 'companion', requestId: nextRequestId(), port, ticket })
  })().catch((e) => { companionReady = null; throw e })
  return companionReady
}

async function send<R extends StorageReply>(request: StorageRequest): Promise<R> {
  if (!('runId' in request) || !isNative(request.runId) || request.type === 'openFolder') return post<R>(request)
  await ensureCompanionData()
  try { return await post<R>(request) } catch (e) {
    if (!String(e).includes('companion not connected')) throw e
    // The data socket closed (companion restarted): once more with a new one.
    companionReady = null
    await ensureCompanionData()
    return post<R>({ ...request, requestId: nextRequestId() })
  }
}

/** Main-thread client of the results worker (resultsStorageWorker.ts), which reads runs' results stores from OPFS. Runs
 * are written by the Carapace worker directly; nothing here writes results. */
export function queryModal(runId: string) {
  return send<Extract<StorageReply, { type: 'queryModalResult' }>>({ type: 'queryModal', requestId: nextRequestId(), runId })
}

export function deleteRun(runId: string) {
  return send<Extract<StorageReply, { type: 'deleteRunAck' }>>({ type: 'deleteRun', requestId: nextRequestId(), runId })
}

export function clearAllRuns() {
  return send<Extract<StorageReply, { type: 'clearAllRunsAck' }>>({ type: 'clearAllRuns', requestId: nextRequestId() })
}

/** Deletes all but the newest `keep` runs, never one in `except`. */
export function pruneRuns(keep: number, except: string[]) {
  return send<Extract<StorageReply, { type: 'pruneRunsAck' }>>({ type: 'pruneRuns', requestId: nextRequestId(), keep, except })
}

/** Tells the worker a run's writer has finished, so it rereads the run. */
export function forgetRun(runId: string) {
  return send<Extract<StorageReply, { type: 'forgetRunAck' }>>({ type: 'forgetRun', requestId: nextRequestId(), runId })
}

export function listRuns() {
  return send<Extract<StorageReply, { type: 'listRunsResult' }>>({ type: 'listRuns', requestId: nextRequestId() })
}

export function queryJointDisplacements(runId: string, kind?: RecorderKind) {
  return send<Extract<StorageReply, { type: 'queryJointDisplacementsResult' }>>({ type: 'queryJointDisplacements', requestId: nextRequestId(), runId, kind })
}

export function getRunLayout(runId: string) {
  return send<Extract<StorageReply, { type: 'getRunLayoutResult' }>>({ type: 'getRunLayout', requestId: nextRequestId(), runId })
}

export function queryBlock(runId: string, sample: number) {
  return send<Extract<StorageReply, { type: 'queryBlockResult' }>>({ type: 'queryBlock', requestId: nextRequestId(), runId, sample })
}

export function queryColumns(runId: string, columns: number[]) {
  return send<Extract<StorageReply, { type: 'queryColumnsResult' }>>({ type: 'queryColumns', requestId: nextRequestId(), runId, columns })
}

export function queryRunExtents(runId: string, range?: { first: number; last: number }, kinds?: RecorderKind[]) {
  return send<Extract<StorageReply, { type: 'queryRunExtentsResult' }>>({ type: 'queryRunExtents', requestId: nextRequestId(), runId, firstSample: range?.first, lastSample: range?.last, kinds })
}

/** Opens a results store from picked files (this session only) as run `runId`. */
export function openFolder(runId: string, files: File[], info: unknown) {
  return send<Extract<StorageReply, { type: 'openFolderResult' }>>({ type: 'openFolder', requestId: nextRequestId(), runId, files, info })
}

/** A stage's first and last rows (pseudo-time NaN), from the store's summary; null when it has none. */
export function queryStageEnds(runId: string, stageIndex: number) {
  return send<Extract<StorageReply, { type: 'queryStageEndsResult' }>>({ type: 'queryStageEnds', requestId: nextRequestId(), runId, stageIndex })
}

/** A run's convergence history so far, from its step table. */
export function queryConvergence(runId: string) {
  return send<Extract<StorageReply, { type: 'queryConvergenceResult' }>>({ type: 'queryConvergence', requestId: nextRequestId(), runId })
}

/** A run's convergence report: its step table, failed attempts, events, recovery totals and pre-flight warnings. */
export function queryConvergenceReport(runId: string) {
  return send<Extract<StorageReply, { type: 'queryConvergenceReportResult' }>>({ type: 'queryConvergenceReport', requestId: nextRequestId(), runId })
}

/** High diagnostics: the most nonlinear elements at a recorded sample and the count in each regime. */
export function queryNonlinearity(runId: string, sample: number) {
  return send<Extract<StorageReply, { type: 'queryNonlinearityResult' }>>({ type: 'queryNonlinearity', requestId: nextRequestId(), runId, sample })
}

/** A text file next to a run's store (`project.pysees.py`), browser or native. */
export function runText(runId: string, file: string) {
  return send<Extract<StorageReply, { type: 'runTextResult' }>>({ type: 'runText', requestId: nextRequestId(), runId, file })
}
