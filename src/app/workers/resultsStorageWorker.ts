import type { RunMetadata, StorageReply, StorageRequest } from '@/app/types/resultsStorage'
import { deleteRunDir, FilesSource, OpfsSource, readText, RUN_INFO, RUN_PROJECT, runDir, runIds } from '@/app/lib/resultsStore/opfs'
import { StoreReader } from '@/app/lib/resultsStore/reader'
import { CompanionData, CompanionSource } from '@/app/lib/resultsStore/companionSource'
import { companionRunId, isNative } from '@/app/lib/companion/ids'
import { StoreRun, type PyseesRunInfo } from '@/app/lib/resultsStore/storeRun'
import { historyFromSteps } from '@/app/lib/carapace/runProgress'
import { convergenceReport, nonlinearityAt } from '@/app/lib/resultsStore/convergence'

/** The results worker: reads runs' results stores from OPFS (`lib/resultsStore/`) and answers the main thread's queries as
 * PySees' dense step rows (`StoreRun`). Runs still being written are reread as they grow. */
const ctx = self as unknown as {
  postMessage: (msg: StorageReply, transfer?: Transferable[]) => void
  onmessage: ((e: MessageEvent<StorageRequest>) => void) | null
}

// Results from before the results store (an IndexedDB database) are no longer read.
try { indexedDB.deleteDatabase('pysees-results') } catch { /* no IndexedDB */ }

const open = new Map<string, Promise<StoreRun | null>>()
let companionData: CompanionData | null = null
const companionSource = (runId: string) => {
  if (!companionData || companionData.closed) throw new Error('companion not connected')
  return new CompanionSource(companionData, companionRunId(runId))
}

async function info(runId: string): Promise<PyseesRunInfo | null> {
  try { const text = await readText(await runDir(runId), RUN_INFO); return text ? JSON.parse(text) as PyseesRunInfo : null } catch { return null }
}

/** The run, opened once; a run still being written is refreshed on each call, so it reads at its current length. */
async function storeRun(runId: string): Promise<StoreRun | null> {
  let p = open.get(runId)
  if (!p) {
    p = (async () => {
      if (isNative(runId)) {
        const source = companionSource(runId), text = await source.text(RUN_INFO)
        if (!text) return null
        const i = JSON.parse(text) as PyseesRunInfo
        return StoreRun.open(source, { ...i, run: { ...i.run, runId } })
      }
      const i = await info(runId)
      return i ? StoreRun.open(new OpfsSource(await runDir(runId)), i) : null
    })()
    p.catch(() => open.delete(runId))
    open.set(runId, p)
    return p
  }
  const run = await p
  if (run && run.reader.manifest.status === 'running') await run.refresh()
  return run
}

/** A run's metadata with what the run list shows: its modal stage count and whether its project is stored. */
async function listed(run: StoreRun, dir?: FileSystemDirectoryHandle): Promise<RunMetadata> {
  const modal = await run.modal().catch(() => ({ stages: [] }))
  const hasProject = dir ? (await readText(dir, RUN_PROJECT)) !== null : false
  return { ...run.metadata(), modalStageCount: modal.stages.length, hasProject, ...(run.info.label ? { label: run.info.label } : {}) }
}

async function listRuns(): Promise<RunMetadata[]> {
  const runs: RunMetadata[] = []
  for (const runId of await runIds()) {
    try { const run = await storeRun(runId); if (run) runs.push(await listed(run, await runDir(runId))) } catch { /* not a readable run: skipped */ }
  }
  return runs.sort((a, b) => b.startedAt - a.startedAt)
}

async function deleteRun(runId: string) {
  open.delete(runId)
  await deleteRunDir(runId)
}

async function handle(request: StorageRequest): Promise<StorageReply> {
  const { requestId } = request
  switch (request.type) {
    case 'listRuns': return { type: 'listRunsResult', requestId, runs: await listRuns() }
    case 'deleteRun': await deleteRun(request.runId); return { type: 'deleteRunAck', requestId, runId: request.runId }
    case 'clearAllRuns': for (const id of await runIds()) await deleteRun(id); return { type: 'clearAllRunsAck', requestId }
    case 'forgetRun': open.delete(request.runId); return { type: 'forgetRunAck', requestId, runId: request.runId }
    case 'pruneRuns': {
      // Newest first by start time; a run with no readable info sorts last and goes first.
      const ids = await runIds(), started = new Map<string, number>()
      for (const id of ids) started.set(id, (await info(id))?.run.startedAt ?? 0)
      const old = ids.filter((id) => !request.except.includes(id)).sort((a, b) => started.get(b)! - started.get(a)!).slice(Math.max(0, request.keep))
      for (const id of old) await deleteRun(id)
      return { type: 'pruneRunsAck', requestId, deleted: old }
    }
    case 'companion': {
      companionData?.close()
      companionData = await CompanionData.open(request.port, request.ticket)
      // Native runs opened over an earlier socket read through a closed one: reopen them.
      for (const id of [...open.keys()]) if (isNative(id)) open.delete(id)
      return { type: 'companionAck', requestId }
    }
    case 'runText': {
      const text = isNative(request.runId) ? await companionSource(request.runId).text(request.file) : await readText(await runDir(request.runId), request.file)
      return { type: 'runTextResult', requestId, runId: request.runId, text }
    }
    case 'openFolder': {
      const source = new FilesSource(request.files)
      const own = source.text(RUN_INFO)
      const info = (own ? JSON.parse(await own) : request.info) as PyseesRunInfo | null
      if (!info) throw new Error('This folder has no pysees.json, and there is no model to read it with.')
      const manifest = (await StoreReader.open(source)).manifest
      if (!own && manifest.inputHash && manifest.inputHash !== info.run.modelHash) throw new Error('These results were run on a different model (its input hash differs from the current model\'s).')
      const run = await StoreRun.open(source, { ...info, run: { ...info.run, runId: request.runId } })
      open.set(request.runId, Promise.resolve(run))
      return { type: 'openFolderResult', requestId, runId: request.runId, run: await listed(run) }
    }
    default: break
  }
  const run = await storeRun(request.runId)
  const runId = request.runId
  switch (request.type) {
    case 'getRunLayout':
      return run ? { type: 'getRunLayoutResult', requestId, runId, run: run.metadata(), recorders: run.info.recorders, stages: run.info.stages } : { type: 'getRunLayoutResult', requestId, runId, run: null, recorders: [], stages: [] }
    case 'queryBlock': return { type: 'queryBlockResult', requestId, runId, block: run ? await run.block(request.sample) : null }
    case 'queryColumns': {
      if (!run) return { type: 'queryColumnsResult', requestId, runId, sampleCount: 0, pseudoTime: new Float64Array(0), stage: new Uint16Array(0), data: request.columns.map(() => new Float64Array(0)) }
      return { type: 'queryColumnsResult', requestId, runId, ...(await run.columns(request.columns)) }
    }
    case 'queryRunExtents': {
      const range = request.firstSample === undefined || request.lastSample === undefined ? undefined : { first: request.firstSample, last: request.lastSample }
      return { type: 'queryRunExtentsResult', requestId, runId, extents: run ? await run.extents(range, request.kinds) : { disp: {}, vel: {}, accel: {}, reaction: {}, force: {}, shell: {}, studWall: {}, joistFloor: {} } }
    }
    case 'queryConvergence': return { type: 'queryConvergenceResult', requestId, runId, points: run ? historyFromSteps(await run.reader.steps()) : [] }
    case 'queryConvergenceReport': {
      if (!run) return { type: 'queryConvergenceReportResult', requestId, runId, report: null }
      await run.reader.refresh()
      return { type: 'queryConvergenceReportResult', requestId, runId, report: await convergenceReport(run.reader, run.info) }
    }
    case 'queryNonlinearity': return { type: 'queryNonlinearityResult', requestId, runId, state: run ? await nonlinearityAt(run.reader, run.info, request.sample) : null }
    case 'queryStageEnds': return { type: 'queryStageEndsResult', requestId, runId, ends: run ? await run.stageEnds(request.stageIndex) : null }
    case 'queryModal': return { type: 'queryModalResult', requestId, runId, ...(run ? await run.modal() : { nodeTags: [], stages: [] }) }
    case 'queryJointDisplacements': return { type: 'queryJointDisplacementsResult', requestId, runId, ...(run ? await run.jointDisplacements(request.kind) : { recorders: [], rows: [], stepsShown: 0 }) }
  }
}

function transferList(reply: StorageReply): Transferable[] {
  if (reply.type === 'queryBlockResult') return reply.block ? [reply.block.data] : []
  if (reply.type === 'queryColumnsResult') return [...new Set([reply.pseudoTime.buffer, reply.stage.buffer, ...reply.data.map((d) => d.buffer)])] as ArrayBuffer[]
  if (reply.type === 'queryStageEndsResult' && reply.ends) return [reply.ends.initial.buffer, reply.ends.last.buffer] as ArrayBuffer[]
  return []
}

ctx.onmessage = (e) => {
  const request = e.data
  handle(request)
    .then((reply) => ctx.postMessage(reply, transferList(reply)))
    .catch((error: unknown) => ctx.postMessage({ type: 'storageError', requestId: request.requestId, runId: 'runId' in request ? request.runId : '', detail: String(error) }))
}
