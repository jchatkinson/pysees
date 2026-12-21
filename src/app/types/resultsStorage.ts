// The results worker's protocol (workers/resultsStorageWorker.ts). Runs are Carapace results stores in OPFS
// (lib/resultsStore/), read as PySees' dense step rows: `[pseudoTime, ...columns]`, `1 + columnCount` wide, the layout
// `compileInputV1`'s recorder plans describe (`RecorderMetadata.columnOffset`).

import type { ModalStageResult } from '@/app/carapace/wasm/carapace_wasm'
import type { ProgressPoint } from '@/app/lib/carapace/runProgress'
import type { ConvergenceReport, ElementState } from '@/app/lib/resultsStore/convergence'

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
  /** Modal stages whose modes are stored (see `queryModal`); a modal-only run has `sampleCount` 0. */
  modalStageCount?: number
  /** Samples committed so far — shared across every node, since they're recorded on one timeline. */
  sampleCount: number
  /** A label for the run list. */
  label?: string
  /** The project the run was made from is stored with it (`project.pysees.py`). */
  hasProject?: boolean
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
  | { type: 'queryModal'; requestId: string; runId: string }
  | { type: 'deleteRun'; requestId: string; runId: string }
  | { type: 'clearAllRuns'; requestId: string }
  /** Deletes all but the newest `keep` runs (and any in `except`). */
  | { type: 'pruneRuns'; requestId: string; keep: number; except: string[] }
  /** Drops the worker's open copy of a run, so the next read sees it as now written. */
  | { type: 'forgetRun'; requestId: string; runId: string }
  | { type: 'listRuns'; requestId: string }
  | { type: 'queryJointDisplacements'; requestId: string; runId: string; kind?: RecorderKind }
  | { type: 'getRunLayout'; requestId: string; runId: string }
  | { type: 'queryBlock'; requestId: string; runId: string; sample: number }
  /** Max |value| per kind/label; with `firstSample`/`lastSample` (inclusive) only over those steps — one case's extents — and with
   * `kinds` only for those recorder kinds. Whole stages come from the store's summaries. */
  | { type: 'queryRunExtents'; requestId: string; runId: string; firstSample?: number; lastSample?: number; kinds?: RecorderKind[] }
  | { type: 'queryColumns'; requestId: string; runId: string; columns: number[] }
  /** A stage's first and last rows, from its summary. */
  | { type: 'queryStageEnds'; requestId: string; runId: string; stageIndex: number }
  /** Opens a results store from files the user picked (read in place, for this session only) as run `runId`. Its own
   * `pysees.json` if it has one, else `info` (the current model's), which the store's input hash must match. */
  | { type: 'openFolder'; requestId: string; runId: string; files: File[]; info: unknown }
  /** Opens the companion's data socket (a one-time ticket from the tab's control connection) for native runs (`native:<id>`). */
  | { type: 'companion'; requestId: string; port: number; ticket: string }
  /** The run's convergence history so far, from its step table (`historyFromSteps`). */
  | { type: 'queryConvergence'; requestId: string; runId: string }
  | { type: 'queryConvergenceReport'; requestId: string; runId: string }
  | { type: 'queryNonlinearity'; requestId: string; runId: string; sample: number }
  /** A text file next to a run's store (`project.pysees.py`), or null. */
  | { type: 'runText'; requestId: string; runId: string; file: string }

// Every reply carries the requestId of the StorageRequest it answers. `storageError` can be sent in place of any other reply.
export type StorageReply =
  /** `nodeTags[i]` is node `i` of every stage's node-major shape. */
  | { type: 'queryModalResult'; requestId: string; runId: string; nodeTags: number[]; stages: ModalStageResult[] }
  | { type: 'deleteRunAck'; requestId: string; runId: string }
  | { type: 'clearAllRunsAck'; requestId: string }
  | { type: 'pruneRunsAck'; requestId: string; deleted: string[] }
  | { type: 'forgetRunAck'; requestId: string; runId: string }
  | { type: 'listRunsResult'; requestId: string; runs: RunMetadata[] }
  /** `stepsShown` < the run's steps when the table was thinned (a large run). */
  | { type: 'queryJointDisplacementsResult'; requestId: string; runId: string; recorders: RecorderMetadata[]; rows: JointDisplacementRow[]; stepsShown: number }
  | { type: 'getRunLayoutResult'; requestId: string; runId: string; run: RunMetadata | null; recorders: RecorderMetadata[]; stages: StageMetadata[] }
  /** The block containing `sample`, or null if none does. `data` is transferred, not cloned. */
  | { type: 'queryBlockResult'; requestId: string; runId: string; block: ResultBlock | null }
  | { type: 'queryRunExtentsResult'; requestId: string; runId: string; extents: RunExtents }
  /** Every step's value of each requested row index (`columns[i]` -> `data[i]`), plus the pseudo-time and stage index of each step.
   * All buffers are transferred. */
  | { type: 'queryColumnsResult'; requestId: string; runId: string; sampleCount: number; pseudoTime: Float64Array; stage: Uint16Array; data: Float64Array[] }
  | { type: 'queryStageEndsResult'; requestId: string; runId: string; ends: { initial: Float64Array; last: Float64Array } | null }
  | { type: 'openFolderResult'; requestId: string; runId: string; run: RunMetadata }
  | { type: 'companionAck'; requestId: string }
  | { type: 'runTextResult'; requestId: string; runId: string; text: string | null }
  | { type: 'queryConvergenceResult'; requestId: string; runId: string; points: ProgressPoint[] }
  | { type: 'queryConvergenceReportResult'; requestId: string; runId: string; report: ConvergenceReport | null }
  | { type: 'queryNonlinearityResult'; requestId: string; runId: string; state: { top: ElementState[]; regimes: number[]; tags: number[]; tagRegimes: number[] } | null }
  | { type: 'storageError'; requestId: string; runId: string; detail: string }
