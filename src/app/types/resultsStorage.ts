// Frozen wire protocol between the analysis worker and the results-storage worker, and the
// schema the storage worker persists to IndexedDB (db `pysees-results`). Mirrors
// carapace/docs/results-storage-indexeddb.md's "IndexedDB layout" and "Cross-worker protocol"
// sections exactly — keep both in sync, do not fork the shape here without updating that doc.
// `interrupted` is written only by the storage worker's startup reconciliation pass (see
// "Interrupted runs" in that doc), never sent over this protocol by a caller.
//
// Every recorded node always captures its full displacement vector (no per-recorder DOF
// selection — every node/disp recorder just requests every DOF), so every recorded node has the
// same width (`dofsPerNode`, the model's `ndf`). That makes the run's `responseBlocks` a single
// dense time-major layout per run — no per-recorder blocks, no offset table: sample row stride is
// `1 + nodeCount * dofsPerNode` (`[pseudoTime, node0.dof0..dof(D-1), node1.dof0.., ...]`), and a
// given node's columns start at `1 + nodeIndex * dofsPerNode`. This is what lets "give me every
// node's displacement at time T" (deformed-shape scrubbing, the hot path) be a single row fetch
// instead of one fetch per node; a single node's time-history instead scans the run's blocks and
// slices its own columns out of each row.

import type { ModalStageResult } from '@/app/carapace/wasm/carapace_wasm'

export type { ModalStageResult }

export type RunStatus = 'running' | 'complete' | 'failed' | 'cancelled' | 'storage-failed' | 'interrupted'

// runs(runId)
export interface RunMetadata {
  runId: string
  modelHash: string
  sequenceHash: string
  schemaVersion: number
  engineVersion: string
  startedAt: number
  completedAt?: number
  status: RunStatus
  finalStageId?: string
  errorDetail?: string
  storageFailureDetail?: string
  /** The model's ndf — every recorded node's fixed component width. */
  dofsPerNode: number
  /** Number of recorded nodes. */
  nodeCount: number
  /** Scalar data columns per step (displacements, then reactions, then element forces); the dense
   * per-step row is `1 + columnCount` wide. Absent on runs stored before reactions/forces existed,
   * where it is `nodeCount * dofsPerNode`. */
  columnCount?: number
  /** Every model node tag in input node-table order (ascending) — what a `ModalStageResult` shape's node-major layout is indexed by. Absent on older runs. */
  nodeTags?: number[]
  /** Modal stages whose modes are stored (see `queryModal`). Set by `writeModal`; a modal-only run has `sampleCount` 0. */
  modalStageCount?: number
  /** Samples committed so far — shared across every node, since they're recorded on one timeline. */
  sampleCount: number
}

// stages([runId, stageIndex])
export interface StageMetadata {
  runId: string
  stageIndex: number
  stageId: string
  kind: string
  status: 'pending' | 'running' | 'complete' | 'failed'
}

// recorders([runId, recorderId]). One row per recorded node — recorderId is that node's tag
// (as a string). `nodeIndex` is this node's position in the dense per-step row.
export interface RecorderMetadata {
  runId: string
  recorderId: string
  nodeIndex: number
  componentLayout: string[]
  /** Absent on runs stored before reactions/forces existed (all node displacements). */
  kind?: RecorderKind
  /** First data column (after pseudoTime) of this recorder's `componentLayout.length` columns.
   * Absent on older runs, where it is `nodeIndex * dofsPerNode`. */
  columnOffset?: number
}

/** Node displacements are keyed by `String(nodeTag)`; reactions, forces and shell resultants by `reaction:<nodeTag>`,
 * `force:<elementTag>` and `shell:<elementTag>`. A shell recorder holds the element's stress resultants (Nx Ny Nxy Mx My Mxy
 * Qx Qy, OpenSees' order and sign, in the element's local axes) at its 4 Gauss points: 32 columns, point-major, labelled `Nx#1`..`Qy#4`. */
export type RecorderKind = 'disp' | 'vel' | 'accel' | 'reaction' | 'force' | 'shell' | 'studWall' | 'joistFloor'

// responseBlocks([runId, blockIndex]) — one row per chunk, covering every recorded node.
export interface ResultBlock {
  blockIndex: number
  firstSample: number
  sampleCount: number
  stageIndex: number
  /** Transferred, not cloned, between workers. Row-major Float64, stride
   * `1 + nodeCount * dofsPerNode` per sample (nodeCount/dofsPerNode from the run's RunMetadata). */
  data: ArrayBuffer
}

export interface ResultSample {
  pseudoTime: number
  /** One recorder's own `dofsPerNode` values, sliced out of the dense row. */
  components: number[]
}

/** One (node, step) observation, unpivoted out of a run's dense response blocks — the row shape
 * the results-browser data table pools across every run. `stageIndex` and `step` (the run-wide
 * sample index) come straight from the owning `ResultBlock`; `components` line up 1:1 with that
 * node's `RecorderMetadata.componentLayout`. */
export interface JointDisplacementRow {
  runId: string
  stageIndex: number
  step: number
  pseudoTime: number
  node: string
  components: number[]
}

/** Max |value| over every step of a run, per recorder kind and component label (e.g. `extents.disp.dx`) —
 * what autoscaling needs so a fixed scale doesn't pulse while animating. */
export type RunExtents = Record<RecorderKind, Record<string, number>>

export type StorageRequest =
  | { type: 'beginRun'; requestId: string; run: RunMetadata; stages: StageMetadata[]; recorders: RecorderMetadata[] }
  | { type: 'writeBlocks'; requestId: string; runId: string; batchId: string; blocks: ResultBlock[] }
  /** Modal-stage results (modes, shapes, participation); not part of the step timeline. */
  | { type: 'writeModal'; requestId: string; runId: string; stages: ModalStageResult[] }
  | { type: 'queryModal'; requestId: string; runId: string }
  | { type: 'query'; requestId: string; runId: string; recorderId: string; firstSample?: number; limit?: number }
  | { type: 'finishRun'; requestId: string; runId: string; status: 'complete' | 'failed' | 'cancelled' | 'storage-failed'; detail?: string }
  | { type: 'deleteRun'; requestId: string; runId: string }
  | { type: 'clearAllRuns'; requestId: string }
  | { type: 'listRuns'; requestId: string }
  | { type: 'queryJointDisplacements'; requestId: string; runId: string; kind?: RecorderKind }
  | { type: 'getRunLayout'; requestId: string; runId: string }
  | { type: 'queryBlock'; requestId: string; runId: string; sample: number }
  /** Max |value| per kind/label; with `firstSample`/`lastSample` (inclusive) only over those steps — one case's extents — and with
   * `kinds` only for those recorder kinds. */
  | { type: 'queryRunExtents'; requestId: string; runId: string; firstSample?: number; lastSample?: number; kinds?: RecorderKind[] }
  | { type: 'queryColumns'; requestId: string; runId: string; columns: number[] }

// Every reply carries the requestId of the StorageRequest it answers. `storageError` can be
// sent in place of any other reply for the same requestId when the underlying transaction fails.
export type StorageReply =
  | { type: 'beginRunAck'; requestId: string; runId: string }
  | { type: 'writeBlocksAck'; requestId: string; runId: string; batchId: string; committedBlockKeys: [runId: string, blockIndex: number][]; committedSampleCount: number }
  | { type: 'writeModalAck'; requestId: string; runId: string }
  /** `nodeTags[i]` is node `i` of every stage's node-major shape. */
  | { type: 'queryModalResult'; requestId: string; runId: string; nodeTags: number[]; stages: ModalStageResult[] }
  | { type: 'queryResult'; requestId: string; runId: string; recorderId: string; samples: ResultSample[]; nextFirstSample?: number }
  | { type: 'finishRunAck'; requestId: string; runId: string; status: RunStatus }
  | { type: 'deleteRunAck'; requestId: string; runId: string }
  | { type: 'clearAllRunsAck'; requestId: string }
  | { type: 'listRunsResult'; requestId: string; runs: RunMetadata[] }
  | { type: 'queryJointDisplacementsResult'; requestId: string; runId: string; recorders: RecorderMetadata[]; rows: JointDisplacementRow[] }
  | { type: 'getRunLayoutResult'; requestId: string; runId: string; run: RunMetadata | null; recorders: RecorderMetadata[]; stages: StageMetadata[] }
  /** The block containing `sample`, or null if none does. `data` is transferred, not cloned. */
  | { type: 'queryBlockResult'; requestId: string; runId: string; block: ResultBlock | null }
  | { type: 'queryRunExtentsResult'; requestId: string; runId: string; extents: RunExtents }
  /** Every step's value of each requested row index (`columns[i]` -> `data[i]`), plus the pseudo-time and stage index of each step
   * (with no columns, read from the per-block timeline without loading block data). All buffers are transferred. */
  | { type: 'queryColumnsResult'; requestId: string; runId: string; sampleCount: number; pseudoTime: Float64Array; stage: Uint16Array; data: Float64Array[] }
  | { type: 'storageError'; requestId: string; runId: string; detail: string }
