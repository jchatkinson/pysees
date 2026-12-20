export interface CarapaceRunResult {
  stagesRun: string[]
  finalStageId: string | undefined
  error: { kind: string; [key: string]: unknown } | null
  /** Recorded samples (the run's results are in its results store; query resultsStorageClient for values). */
  sampleCount: number
  /** Modal stages that finished and stored modes (see `queryModal`); a modal-only run has `sampleCount` 0. */
  modalStageCount: number
}

export type { RunProgress as CarapaceRunProgress } from '@/app/lib/carapace/runProgress'
