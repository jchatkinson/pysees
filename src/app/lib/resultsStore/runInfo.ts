import type { CarapaceInputV1 } from '@/app/types/carapaceInputV1'
import type { NonlinearityRecorder, RecorderPlan } from '@/app/lib/carapace/compileInputV1'
import type { RowLayout } from '@/app/lib/resultsStorage/recorderRows'
import type { PyseesRunInfo } from './storeRun'

/** What a compiled model contributes to a run's `pysees.json`. */
export interface CompiledRun {
  input: CarapaceInputV1
  recordedNodeTags: number[]
  dofsPerNode: number
  recorderPlans: RecorderPlan[]
  rowLayout: RowLayout
  nodeTags: number[]
  elementRows?: Record<string, number[]>
  materialTags?: number[]
  nonlinearity?: NonlinearityRecorder[]
}

/** SHA-256 of the compiled input, hex: what ties stored results to the model they came from. */
export async function inputHash(input: CarapaceInputV1): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input)))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The run's metadata and row layout, as stored next to its results. */
export function runInfoFor(runId: string, c: CompiledRun, modelHash: string, label?: string): PyseesRunInfo {
  const { input, rowLayout } = c
  return {
    run: {
      runId, modelHash, sequenceHash: modelHash, schemaVersion: input.header.schemaVersion, engineVersion: input.header.engineVersion,
      startedAt: Date.now(), status: 'running', dofsPerNode: c.dofsPerNode, nodeCount: c.recordedNodeTags.length, columnCount: rowLayout.width,
      nodeTags: c.nodeTags, sampleCount: 0,
    },
    stages: input.sequence.stages.map((stage, stageIndex) => ({ runId, stageIndex, stageId: stage.id, kind: stage.kind, status: 'pending' })),
    recorders: c.recorderPlans.map((plan, nodeIndex) => ({ runId, recorderId: plan.recorderId, nodeIndex, componentLayout: plan.componentLayout, kind: plan.kind, columnOffset: plan.columnOffset })),
    rowColumns: rowLayout.columns.map((columns) => Array.from(columns)),
    width: rowLayout.width,
    ...(c.elementRows ? { elementRows: c.elementRows } : {}),
    ...(c.materialTags ? { materialTags: c.materialTags } : {}),
    ...(c.nonlinearity?.length ? { nonlinearity: c.nonlinearity } : {}),
    ...(label ? { label } : {}),
  }
}
