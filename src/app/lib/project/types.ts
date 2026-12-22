import type { Model } from '@/app/types/model'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { UnderlayEntity } from '@/app/types/underlays'
import type { SavedPlot } from '@/app/types/savedPlot'
import type { PlotView } from '@/app/types/plotView'
import type { ResultsView } from '@/app/types/resultsView'
import type { ComboSet } from '@/app/types/combos'
import type { SectionCut } from '@/app/lib/sectionCuts'
import type { UnitPrefs } from '@/app/lib/units/units'
import { isFilterActive, type ViewFilter } from '@/app/lib/editor/viewFilter'
import { DEFAULT_NUMBER_FORMAT, type NumberFormat } from '@/app/lib/formatResult'
import { DEFAULT_RUN_OPTIONS, type RunOptions } from '@/app/lib/carapace/runOptions'

/** Display preferences worth keeping: nothing here depends on a run (no selection, step, playback or open panels). */
export interface ProjectDisplay {
  viewSettings: Record<string, boolean>
  /** Display unit per category (by symbol). */
  unitPrefs: UnitPrefs
  /** Significant figures for displayed results. */
  numberFormat: NumberFormat
  hiddenLoadPatterns: number[]
  /** Absent in projects saved before the view filter. */
  viewFilter?: ViewFilter
  /** How runs are made (precision, recording interval, native threads); absent = the defaults. */
  runOptions?: RunOptions
  resultsView: Partial<ResultsView>
  plotView: Partial<PlotView>
}

/** Everything a saved project restores. Computed results, undo/redo history and selections are not part of it. */
export interface ProjectDocument {
  model: Model
  /** Commands up to the cursor; opening puts the cursor on the last one. */
  analysis: AnalysisHistory
  gridlines: GridlineEntity[]
  levels: LevelEntity[]
  nextGridlineId: number
  nextLevelId: number
  /** PDF underlays by file hash; the PDFs themselves stay in the browser's underlay store. */
  underlays: UnderlayEntity[]
  nextUnderlayId: number
  savedPlots: SavedPlot[]
  nextSavedPlotId: number
  activeSavedPlotId: number | null
  /** Load combinations and envelopes (saved in the `report` directive when there are any). */
  comboSet?: ComboSet
  /** Section cuts (saved in the `report` directive when there are any). */
  sectionCuts?: SectionCut[]
  display: ProjectDisplay
}

/** The slice of store state a project is captured from. */
export interface ProjectSource {
  model: Model
  analysisHistory: AnalysisHistory
  gridlines: GridlineEntity[]
  levels: LevelEntity[]
  nextGridlineId: number
  nextLevelId: number
  underlays?: UnderlayEntity[]
  nextUnderlayId?: number
  savedPlots: SavedPlot[]
  nextSavedPlotId: number
  activeSavedPlotId: number | null
  comboSet?: ComboSet
  sectionCuts?: SectionCut[]
  viewSettings: Record<string, boolean>
  unitPrefs: UnitPrefs
  numberFormat?: NumberFormat
  hiddenLoadPatterns: number[]
  viewFilter?: ViewFilter
  runOptions?: RunOptions
  resultsView: ResultsView
  plotView: PlotView
}

/** Results-view fields kept in a project (the rest is playback or run state). */
export const RESULTS_PREF_KEYS = ['fps', 'loop', 'smooth', 'type', 'scales', 'modeSpeed', 'contour', 'contourDeformed', 'showUndeformed', 'showValues', 'showReactions', 'wallReactions', 'wallDiagrams', 'wallDiagramSize', 'fillDiagrams', 'showEdges', 'contourLines'] as const
/** Plot-overlay fields kept in a project: the plot configuration and the window geometry. */
export const PLOT_PREF_KEYS = ['pos', 'size', 'maximized', 'series', 'sharedX', 'x', 'showStageTicks', 'showStepMarker', 'showEditor', 'nextSeriesId'] as const

const pick = <T extends object>(o: T, keys: readonly (keyof T)[]): Partial<T> => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, structuredClone(o[k])])) as Partial<T>

export function captureProject(s: ProjectSource): ProjectDocument {
  const commands = s.analysisHistory.commands.slice(0, s.analysisHistory.cursor + 1)
  const resultsView = pick(s.resultsView, RESULTS_PREF_KEYS)
  // Mode shapes need a run; the saved display falls back to the plain model.
  if (resultsView.type === 'mode') resultsView.type = 'deformed'
  return {
    model: s.model, analysis: { commands, cursor: commands.length - 1 },
    gridlines: s.gridlines, levels: s.levels, nextGridlineId: s.nextGridlineId, nextLevelId: s.nextLevelId,
    underlays: s.underlays ?? [], nextUnderlayId: s.nextUnderlayId ?? 1,
    savedPlots: s.savedPlots, nextSavedPlotId: s.nextSavedPlotId, activeSavedPlotId: s.activeSavedPlotId,
    ...(s.comboSet && (s.comboSet.combos.length || s.comboSet.envelopes.length || Object.keys(s.comboSet.caseTypes).length) ? { comboSet: structuredClone(s.comboSet) } : {}),
    ...(s.sectionCuts?.length ? { sectionCuts: structuredClone(s.sectionCuts) } : {}),
    display: { viewSettings: { ...s.viewSettings }, unitPrefs: { ...s.unitPrefs }, numberFormat: { ...(s.numberFormat ?? DEFAULT_NUMBER_FORMAT) }, hiddenLoadPatterns: [...s.hiddenLoadPatterns], ...(s.viewFilter && isFilterActive(s.viewFilter) ? { viewFilter: s.viewFilter } : {}), ...(s.runOptions && JSON.stringify(s.runOptions) !== JSON.stringify(DEFAULT_RUN_OPTIONS) ? { runOptions: { ...s.runOptions } } : {}), resultsView, plotView: { ...pick(s.plotView, PLOT_PREF_KEYS), open: false } },
  }
}
