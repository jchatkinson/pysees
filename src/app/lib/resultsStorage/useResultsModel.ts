import { useAppStore } from '@/app/store/useAppStore'
import { withJoistElements } from '@/app/lib/joistElements'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import type { Model } from '@/app/types/model'

/** The model results are drawn on: while a run is shown, the authored model plus what the compiler generated for it (areas meshed into shells, members split at them, soil springs, joist elements),
 * so their recorded forces have elements to draw on. Cached per model, so every caller shares one. */
export function useResultsModel(): Model {
  const model = useAppStore((s) => s.model)
  const shown = useAppStore((s) => s.resultsView.runId !== null)
  return shown ? withJoistElements(withAnalysisModel(model).model).model : model
}
