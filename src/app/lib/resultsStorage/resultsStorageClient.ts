import type { RecorderKind, RecorderMetadata, ResultBlock, RunMetadata, StageMetadata, StorageReply, StorageRequest } from '@/app/types/resultsStorage'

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

function send<R extends StorageReply>(request: StorageRequest): Promise<R> {
  const w = getWorker()
  return new Promise((resolve, reject) => {
    pending.set(request.requestId, { resolve: (reply) => resolve(reply as R), reject })
    w.postMessage(request)
  })
}

/** Main-thread client for the results-storage worker (resultsStorageWorker.ts). Stage 4 of
 * carapace/docs/results-storage-indexeddb.md's delivery plan replaces most of this traffic with
 * a direct analysis-worker\<->storage-worker `MessagePort` for writes/progress; this client stays
 * the path for query/delete/export calls the main thread makes on its own. */
export function beginRun(run: RunMetadata, stages: StageMetadata[], recorders: RecorderMetadata[]) {
  return send<Extract<StorageReply, { type: 'beginRunAck' }>>({ type: 'beginRun', requestId: nextRequestId(), run, stages, recorders })
}

export function writeBlocks(runId: string, batchId: string, blocks: ResultBlock[]) {
  return send<Extract<StorageReply, { type: 'writeBlocksAck' }>>({ type: 'writeBlocks', requestId: nextRequestId(), runId, batchId, blocks })
}

export function queryModal(runId: string) {
  return send<Extract<StorageReply, { type: 'queryModalResult' }>>({ type: 'queryModal', requestId: nextRequestId(), runId })
}

export function queryResults(runId: string, recorderId: string, firstSample?: number, limit?: number) {
  return send<Extract<StorageReply, { type: 'queryResult' }>>({ type: 'query', requestId: nextRequestId(), runId, recorderId, firstSample, limit })
}

export function finishRun(runId: string, status: 'complete' | 'failed' | 'cancelled' | 'storage-failed', detail?: string) {
  return send<Extract<StorageReply, { type: 'finishRunAck' }>>({ type: 'finishRun', requestId: nextRequestId(), runId, status, detail })
}

export function deleteRun(runId: string) {
  return send<Extract<StorageReply, { type: 'deleteRunAck' }>>({ type: 'deleteRun', requestId: nextRequestId(), runId })
}

export function clearAllRuns() {
  return send<Extract<StorageReply, { type: 'clearAllRunsAck' }>>({ type: 'clearAllRuns', requestId: nextRequestId() })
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

/** Hands one side of a `MessageChannel` to the storage worker (see resultsStorageWorker.ts's
 * `{ type: 'connect' }` handling) so the analysis worker, given the other side, can send
 * `writeBlocks` directly instead of relaying every batch through the main thread. */
export function connect(port: MessagePort) {
  getWorker().postMessage({ type: 'connect', port }, [port])
}
