import type { Model } from '@/app/types/model'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { UnderlayEntity } from '@/app/types/underlays'
import type { ComboSet } from '@/app/types/combos'
import type { SectionCut } from '@/app/lib/sectionCuts'
import type { SavedPlot } from '@/app/types/savedPlot'
import type { ModelDeletableKind } from '@/app/lib/modelWrite'
import type { ViewMode } from '@/app/lib/editor/viewSlice'
import type { ViewFilter } from '@/app/lib/editor/viewFilter'
import type { ProjectDisplay } from '@/app/lib/project/types'
import type { UnitPrefs } from '@/app/lib/units/units'
import type { NumberFormat } from '@/app/lib/formatResult'

/** Grids, levels and PDF underlays: drawing aids saved with the project but outside the model. */
export interface Layout {
  gridlines: GridlineEntity[]; nextGridlineId: number
  levels: LevelEntity[]; nextLevelId: number
  underlays: UnderlayEntity[]; nextUnderlayId: number
}

/** Report definitions saved with the project (not results). */
export interface Report { comboSet: ComboSet; sectionCuts: SectionCut[]; savedPlots: SavedPlot[]; nextSavedPlotId: number }

/** Everything an operation can read or change. Display state (view, toggles, results view, panels, camera) is not part of it. */
export interface ProjectState { model: Model; analysis: AnalysisHistory; layout: Layout; report: Report }

/** The slices an operation changed; a slice left out is unchanged. */
export interface ProjectPatch { model?: Model; analysis?: AnalysisHistory; layout?: Partial<Layout>; report?: Partial<Report> }

export interface SceneSelection { nodes: number[]; elements: number[] }
export type EntitySelection = { kind: ModelDeletableKind; id: number } | null

export interface Selection {
  scene: SceneSelection
  /** The left panel's selected entity (material, pattern, section, ...). */
  entity: EntitySelection
  /** The analysis panel's selected command and insertion point. */
  analysis: { index: number | null; insertAt: number | null }
  previous: SceneSelection | null
}

/** A selection change an operation asks for; the store applies it through its own selection rules. */
export interface SelectionIntent { scene?: SceneSelection; entity?: EntitySelection; analysis?: Partial<Selection['analysis']> }

/** `viewFilter`: what the viewport filters out (display state; only Select › In view reads it). */
export interface OpContext { project: ProjectState; selection: Selection; view: ViewMode; viewFilter?: ViewFilter }

/**
 * How the store records an operation:
 * - `snapshot`: a model change, one labelled undo step;
 * - `cursor`: moves the analysis cursor (analysis undo/redo);
 * - `replace`: replaces the whole project and resets results, selection, view and undo;
 * - `none`: applied without an undo step (selection, layout, report and analysis edits, outputs).
 */
export type HistoryPolicy = 'snapshot' | 'cursor' | 'replace' | 'none'

export interface Diagnostic { severity: 'error' | 'warning'; message: string; param?: string }

/** A created or touched entity: by id, by node id for fixes and masses, by parent and index for pattern/section children. */
export type EntityRef = { kind: string; id: number } | { kind: 'patternChild' | 'sectionChild'; parent: number; index: number }

export interface OpResult<O = void> {
  project?: ProjectPatch
  selection?: SelectionIntent
  refs?: { created: EntityRef[]; reused: EntityRef[] }
  output?: O
  diagnostics?: Diagnostic[]
  /** Status line text ("Merged 4 coincident nodes."). */
  message?: string
  /** For `replace` operations: display state restored with the project, and its file name. */
  replace?: { display?: ProjectDisplay; unitPrefs?: UnitPrefs; numberFormat?: NumberFormat; fileName?: string; activeSavedPlotId?: number | null }
}

export interface OpDef<P, O = void> {
  id: string
  label: string
  tip?: string
  history: HistoryPolicy
  /** Reached only through its own form or tool with data the user enters there; it gets no generated command. */
  internal?: boolean
  /** Complete parameters from the context (usually the selection), when the operation can run without a form. */
  defaults?: (ctx: OpContext) => P | undefined
  /** `true`, or why the operation can't run now. */
  enabled?: (ctx: OpContext) => true | string
  /** Checks parameter values (ranges, existence); errors stop the operation. */
  validate?: (ctx: OpContext, params: P) => Diagnostic[]
  /** Pure: no store, React, DOM, IndexedDB, worker or network access. */
  apply: (ctx: OpContext, params: P) => OpResult<O>
  /** Parameters to repeat the operation on the current selection (Repeat last); by default `nodes` / `elements` become the selection. */
  reselect?: (prev: P, ctx: OpContext) => P | undefined
}

export const error = (message: string, param?: string): Diagnostic => ({ severity: 'error', message, ...(param ? { param } : {}) })
export const hasErrors = (d: Diagnostic[] | undefined) => !!d?.some((x) => x.severity === 'error')
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
