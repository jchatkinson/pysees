import { objectOf } from '@/app/lib/analysisModel'
import { readSceneStyle, SCENE_STYLE_KEY, type SceneStyleOverrides } from '@/app/lib/sceneStyle'
import type { StudWallTemplate } from '@/app/lib/studWalls'
import { create } from 'zustand'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import { emptyAnalysisHistory } from '@/app/types/analysisCommands'
import type { Model, ResultsState } from '@/app/types/model'
import { emptyModel } from '@/app/types/model'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { UnderlayEntity } from '@/app/types/underlays'
import { aligned, calibrated, cropFrom } from '@/app/lib/underlays/transform'
import { validateUniaxialMaterialValues } from '@/app/lib/commandSchemas'
import { previewDeleteEntity, type ModelDeletableKind } from '@/app/lib/modelWrite'
import { runMaterialPreview as runCarapaceMaterialPreview } from '@/app/lib/carapace/materialPreview'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { runErrorText } from '@/app/lib/carapace/runError'
import { runCarapaceOnWorker, nextCarapaceRunId } from '@/app/lib/carapace/carapaceWorkerClient'
import { deleteRun, getRunLayout, queryConvergence, queryConvergenceReport, queryModal } from '@/app/lib/resultsStorage/resultsStorageClient'
import { preflightDiagnostics } from '@/app/lib/resultsStore/convergence'
import { companion, engineMismatch, isNative, nativeId, useCompanion } from '@/app/lib/companion/client'
import { inputHash, runInfoFor } from '@/app/lib/resultsStore/runInfo'
import type { ProgressRecord, StagePlan } from '@/app/lib/carapace/runProgress'
import { emptyProgress, nextProgress, stagePlan } from '@/app/lib/carapace/runProgress'
import { DEFAULT_RUN_OPTIONS, recordEvery, withRunOptions, type RunOptions } from '@/app/lib/carapace/runOptions'
import { serializeProject } from '@/app/lib/project/serialize'
import type { CarapaceRunProgress, CarapaceRunResult } from '@/app/types/carapaceRun'
import { DEFAULT_RESULTS_VIEW, type ResultsView } from '@/app/types/resultsView'
import { EMPTY_COMBO_SET, type ComboSet } from '@/app/types/combos'
import type { SectionCut } from '@/app/lib/sectionCuts'
import type { SavedPlot } from '@/app/types/savedPlot'
import { restorePlot, snapshotPlot } from '@/app/lib/plot/savedPlots'
import { DEFAULT_PLOT_VIEW, SERIES_COLORS, type Channel, type PlotView, type SeriesSpec } from '@/app/types/plotView'
import { RESULTS_PREF_KEYS, PLOT_PREF_KEYS, captureProject } from '@/app/lib/project/types'
import type { Category, UnitPrefs } from '@/app/lib/units/units'
import { DEFAULT_NUMBER_FORMAT, type NumberFormat } from '@/app/lib/formatResult'
import type { CompileDiagnostic } from '@/app/lib/compileAnalysisSequence'
import type { ViewMode } from '@/app/lib/editor/viewSlice'
import { boxActive, boxAround, EMPTY_VIEW_FILTER, extentOf, type ViewFilter } from '@/app/lib/editor/viewFilter'
import type { DrawTemplate } from '@/app/lib/editor/properties'
import type { ImportPreview } from '@/app/components/ImportScriptDialog'
import { executeOp, opDef, type OpId, type OutputOf, type ParamsOf } from '@/app/lib/ops/registry'
import { hasErrors, type HistoryPolicy, type OpContext, type OpResult, type ProjectState } from '@/app/lib/ops/types'

export type EditDialogKind = 'move' | 'copy' | 'mirror' | 'divide' | 'mesh' | 'frameMesh' | 'releases' | 'offsets' | 'localAxes' | 'soil' | 'nodeSpring' | 'nodalLoad' | 'memberLoad'
export type ToolId = 'select' | 'frame' | 'quickBeam' | 'quickColumn' | 'shell' | 'area' | 'studWall' | 'floor' | 'support' | 'underlay' | 'sectionCut'
/** Points picked in the viewport to calibrate, align or crop an underlay (world X–Y on its level). Align alternates sheet point, target point. */
export interface UnderlayPick { id: number; kind: 'calibrate' | 'align' | 'crop'; points: [number, number][]; keepScale: boolean }

/** Suits both forces and displacements in most structural problems. */
export const DEFAULT_ZERO_TOLERANCE = 1e-6

export interface CarapaceRunState {
  status: 'idle' | 'compiling' | 'running' | 'done' | 'error' | 'cancelled'
  diagnostics: CompileDiagnostic[]
  result: CarapaceRunResult | null
  error: string | null
  progress: CarapaceRunProgress | null
  runId: string | null
  /** Where it runs: in this tab, or natively through the companion. */
  engine?: 'browser' | 'native'
}

const IDLE_CARAPACE_RUN: CarapaceRunState = { status: 'idle', diagnostics: [], result: null, error: null, progress: null, runId: null }
/** The run whose progress and diagnostics are shown: the current one, else the last one. */
export const shownRun = (s: { carapaceRun: CarapaceRunState; lastRun: CarapaceRunState | null }): CarapaceRunState => (s.carapaceRun.status === 'idle' && s.lastRun ? s.lastRun : s.carapaceRun)
let activeCarapaceCancel: (() => void) | null = null
/** Stops following a native run without stopping it (the run goes on; it is in the run list). */
let detachNative: (() => void) | null = null

/** Once a run's store is being written: Carapace's pre-flight warnings (from its manifest) join the run's diagnostics, each with the
 * nodes and elements it names. */
function addPreflight(runId: string) {
  // The writer describes the session before the first step; a moment's delay lets a browser run's first checkpoint land.
  setTimeout(() => {
    queryConvergenceReport(runId).then(({ report }) => {
      if (!report?.warnings.length) return
      const extra = preflightDiagnostics(report)
      useAppStore.setState((s) => (s.carapaceRun.runId === runId ? { carapaceRun: { ...s.carapaceRun, diagnostics: [...s.carapaceRun.diagnostics.filter((d) => !d.message.startsWith('Pre-flight: ')), ...extra] } } : {}))
    }).catch(() => {})
  }, 1200)
}

const DEFAULT_STRAIN_PROTOCOL = [0, 0.001, -0.001, 0.002, -0.002, 0.003, -0.003, 0]
let activePreviewJob: string | null = null
const MODEL_UNDO_DEPTH = 100

/** One model undo step: the model before (or after, on the redo stack) an operation, and the operation's label. */
export interface ModelSnapshot { label: string; model: Model }

export interface AppStore {
  model: Model
  modelPast: ModelSnapshot[]
  modelFuture: ModelSnapshot[]
  /**
   * Run an operation (`lib/ops`): every change to the project goes through here. Without `params` it runs on the operation's
   * defaults (the selection). Errors leave the store unchanged and show in the status line; the result is returned either way.
   */
  runOp: <K extends OpId>(id: K, params?: ParamsOf<K>) => OpResult<OutputOf<K>>
  /** The last operation that changed the model, for Repeat last. */
  lastOp: { id: OpId; params: unknown } | null
  /** Each operation's last parameters this session (dialogs start from them). */
  lastParams: Partial<Record<OpId, unknown>>
  setActiveSavedPlotId: (id: number | null) => void
  /** A project or script read from a file, shown for confirmation before it replaces the model (`FileDialogs`). */
  importPreview: ImportPreview | null
  setImportPreview: (preview: ImportPreview | null) => void
  newModelConfirmOpen: boolean
  setNewModelConfirmOpen: (open: boolean) => void
  /** The Keyboard shortcuts dialog. */
  shortcutsOpen: boolean
  setShortcutsOpen: (open: boolean) => void
  /** The user's shortcut changes (command id → chords; `components/ribbon/keymap.ts`), kept in this browser. */
  userKeymap: Record<string, string[]>
  setUserKeymap: (map: Record<string, string[]>) => void
  /** The user's scene colours, opacities and text size (`lib/sceneStyle.ts`; only changes from the defaults), kept in this browser. */
  sceneStyle: SceneStyleOverrides
  setSceneStyle: (style: SceneStyleOverrides) => void
  /** View › Appearance. */
  sceneStyleOpen: boolean
  setSceneStyleOpen: (open: boolean) => void
  analysisHistory: AnalysisHistory
  gridlines: GridlineEntity[]
  /** Results with |value| below this display as a plain 0 instead of scientific notation. */
  zeroTolerance: number
  /** Range of the shell contour on screen (set by the results driver; null when no contour is drawn). */
  contourRange: { min: number; max: number } | null
  setContourRange: (range: { min: number; max: number } | null) => void
  setZeroTolerance: (tol: number) => void
  nextGridlineId: number
  levels: LevelEntity[]
  nextLevelId: number
  gridlinesDialogOpen: boolean
  unitsDialogOpen: boolean
  /** The open edit / assign dialog (`EditDialog`), if any. */
  editDialog: EditDialogKind | null
  setEditDialog: (kind: EditDialogKind | null) => void
  /** A short message for the status bar (result of the last edit). */
  status: string
  setStatus: (text: string) => void
  setUnitsDialogOpen: (open: boolean) => void
  setGridlinesDialogOpen: (open: boolean) => void
  materialDialogOpen: boolean
  setMaterialDialogOpen: (open: boolean) => void
  sectionDialog: { open: boolean; editingId: number | null }
  openSectionDialog: (editingId: number | null) => void
  closeSectionDialog: () => void
  /** The fiber section whose moment–curvature / axial response the viewport's Section Preview panel shows (null: closed). */
  sectionPreviewId: number | null
  setSectionPreviewId: (id: number | null) => void
  /** PDF drawing sheets drawn under a level's plan (layout, like grids: not in the model or its undo history). */
  underlays: UnderlayEntity[]
  nextUnderlayId: number
  underlaysDialogOpen: boolean
  setUnderlaysDialogOpen: (open: boolean) => void
  /** The underlay tool's picks (`activeTool === 'underlay'`). */
  underlayPick: UnderlayPick | null
  /** Closes the dialog, shows the underlay's plan and starts picking. */
  startUnderlayPick: (id: number, kind: UnderlayPick['kind']) => void
  /** Adds a pick; align (four points) and crop (two) apply themselves when complete. */
  addUnderlayPickPoint: (p: [number, number]) => void
  setUnderlayPickKeepScale: (keepScale: boolean) => void
  /** Applies the picks: calibrate with the real `distance` between its two points; align with one pair moves the sheet only. */
  applyUnderlayPick: (distance?: number) => void
  results: ResultsState | null
  materialPreview: {
    running: boolean
    jobId: string | null
    points: { eps: number; sig: number }[]
    error: string | null
    panelOpen: boolean
    protocol: number[]
    inputMaterial: { matType: string; values: Record<string, unknown> } | null
  }
  activePanel: 'model' | 'analysis' | 'report'
  /** Labels of the Model panel's open groups; a new or loaded project starts with all collapsed. */
  openModelGroups: string[]
  setActivePanel: (panel: 'model' | 'analysis' | 'report') => void
  activeRightPanel: 'command' | 'results'
  setActiveRightPanel: (panel: 'command' | 'results') => void

  // Carapace run
  carapaceRun: CarapaceRunState
  /** The last finished run once an edit has taken its results off screen: its progress and diagnostics stay readable (`shownRun`). */
  lastRun: CarapaceRunState | null
  runCarapace: () => Promise<void>
  /** Runs the model on the companion's native Carapace (`lib/companion`); the run goes on if the tab closes. */
  /** With `options` the run's own, else the project's run options. */
  runNative: (options?: Partial<RunOptions> & { label?: string }) => Promise<void>
  /** Follows a native run (its progress, then its results): one just started, or one from the run list (`plan` from the current model). */
  followNativeRun: (runId: string, from?: { plan?: StagePlan[]; diagnostics?: CompileDiagnostic[] }) => void
  /** Stops following the native run on screen; it goes on in the companion (Results › Runs shows it). */
  detachNativeRun: () => void
  /** A companion is paired with a matching engine (mirrored from `useCompanion` so commands re-render). */
  nativeReady: boolean
  cancelCarapaceRun: () => void
  clearCarapaceRun: () => void
  /** Drop the stored results (and the run's status), keeping the display preferences. */
  clearResults: () => void

  // Model panel selection/editing
  selectedModelEntity: { kind: ModelDeletableKind; id: number } | null
  setSelectedModelEntity: (sel: { kind: ModelDeletableKind; id: number } | null) => void

  // Analysis panel selection/editing
  selectedAnalysisIndex: number | null
  analysisInsertionIndex: number | null
  setSelectedAnalysisIndex: (index: number | null) => void
  setAnalysisInsertionIndex: (index: number | null) => void

  // viewport selection: nodes and elements together (nodes alone while a form picks nodes)
  selectedNodeIds: number[]
  selectedElementIds: number[]
  /** Replace the scene selection, or add to it (`additive`). The properties panel follows when exactly one object is selected. */
  setSceneSelection: (sel: { nodes: number[]; elements: number[] }, additive?: boolean) => void
  /** Select every node and element. */
  selectAll: () => void
  /** The selection before the last change (for "Previous selection"). */
  previousSelection: { nodes: number[]; elements: number[] } | null
  setSelectedNodeIds: (ids: number[]) => void
  toggleNodeInSelection: (id: number, additive: boolean) => void
  /** Scene -> properties: after a node click or marquee, show the one selected node in the command panel (or drop a stale node view). Model panel only, and not while a form is picking nodes. */
  selectNodesFromScene: () => void
  /** Scene -> properties: a clicked element is selected (toggled into the selection when `additive`). */
  selectElementFromScene: (id: number, additive?: boolean) => void
  /** Scene -> properties: a click on empty space clears the node selection and a node/element properties view. */
  clearSceneSelection: () => void
  nodePickMode: 'none' | 'idlist' | 'vec-sequential'
  setNodePickMode: (mode: 'none' | 'idlist' | 'vec-sequential') => void
  pendingNodePick: number | null
  setPendingNodePick: (id: number | null) => void
  viewSettings: {
    showNodeIds: boolean
    showElementIds: boolean
    showNodes: boolean
    showElements: boolean
    showSupports: boolean
    showNodalLoads: boolean
    showElementLoads: boolean
    showLoadValues: boolean
    showGrid: boolean
    showGridlines: boolean
    showLevels: boolean
    /** Plan views also draw the story above as dashed, unpickable ghosts. */
    showStoryAbove: boolean
    /** Draw members at their section shape and shells at their thickness (`ExtrudedLayer`). */
    extruded: boolean
    /** PDF underlays in the plan of their level. */
    showUnderlays: boolean
    /** Underlays also in the 3D view, at their level. */
    showUnderlays3D: boolean
    /** Section cuts drawn in the viewport (always while the Section cut tool is active). */
    showSectionCuts: boolean
    /** Area objects also show the mesh they get when the model runs (`lib/autoMesh.ts`). */
    showAnalysisMesh: boolean
  }
  /** Pattern tags whose loads are hidden in the viewport; a pattern is shown unless listed, so new patterns appear by default. */
  hiddenLoadPatterns: number[]
  /** What the viewport shows by category, element type, story and section box (`lib/editor/viewFilter.ts`). */
  viewFilter: ViewFilter
  /** How runs are made (Results › Options); saved with the project's display settings. */
  runOptions: RunOptions
  setRunOptions: (patch: Partial<RunOptions>) => void
  runOptionsOpen: boolean
  setRunOptionsOpen: (open: boolean) => void
  setViewFilter: (f: ViewFilter | ((f: ViewFilter) => ViewFilter)) => void
  sectionBoxOpen: boolean
  setSectionBoxOpen: (open: boolean) => void
  /** The section box is drawn in the scene, with its drag arrows. */
  sectionBoxHandles: boolean
  setSectionBoxHandles: (on: boolean) => void
  /** The section box on or off: around the model, or what is selected (`fit`), to be dragged in the scene. */
  toggleSectionBox: (fit?: 'selection') => void
  toggleLoadPatternVisible: (id: number) => void
  viewportAction: { kind: 'zoomIn' | 'zoomOut' | 'fit'; token: number } | null

  // results display (Results ribbon tab, the right panel's Results tab, the scene)
  resultsView: ResultsView
  setResultsView: (patch: Partial<ResultsView>) => void

  // results plot overlay
  plotView: PlotView
  setPlotView: (patch: Partial<PlotView>) => void
  /** Append series (or replace them all); ids and colours are assigned here. */
  addPlotSeries: (specs: { y: Channel; x?: Channel; label?: string }[], replace?: boolean) => void
  updatePlotSeries: (id: string, patch: Partial<Omit<SeriesSpec, 'id'>>) => void
  removePlotSeries: (id: string) => void

  // report: saved plot configurations (config only; results are never stored). Cleared with the model.
  savedPlots: SavedPlot[]
  nextSavedPlotId: number
  /** Load combinations and envelopes (combined from stored results; saved in the project, not part of the model). */
  comboSet: ComboSet
  combosDialogOpen: boolean
  runsDialogOpen: boolean
  setRunsDialogOpen: (open: boolean) => void
  /** Shows a stored run (one made from the current model), as a finished run is shown. */
  showRun: (run: { runId: string; sampleCount: number; modalStageCount?: number }) => void
  /** Bumped each time a run is shown, so results views reopen it (a run still being written has grown). */
  resultsEpoch: number
  /** Shows the newest step the running run has written so far. */
  showLatestStep: () => Promise<void>
  /** High diagnostics: colour the deformed members by their regime at the shown step (Results › Convergence). */
  nonlinearityOverlay: boolean
  setNonlinearityOverlay: (on: boolean) => void
  /** A run to show once the project being opened (its own, from the run list) has replaced the current one. */
  pendingRun: { runId: string; sampleCount: number; modalStageCount?: number } | null
  setPendingRun: (run: { runId: string; sampleCount: number; modalStageCount?: number } | null) => void
  tablesOpen: boolean
  massSourceOpen: boolean
  setMassSourceOpen: (open: boolean) => void
  setTablesOpen: (open: boolean) => void
  /** The beam-column whose results along its length the member detail panel shows. */
  memberDetailId: number | null
  /** Section cuts reported in the Results panel (saved in the project, not part of the model). */
  sectionCuts: SectionCut[]
  setMemberDetailId: (id: number | null) => void
  setCombosDialogOpen: (open: boolean) => void
  /** The entry the open plot was saved to / loaded from; "Update" overwrites it. */
  activeSavedPlotId: number | null
  /** Saves the open plot as a new entry (becomes the active one). */
  savePlot: (name?: string) => void
  /** Overwrites an entry with the open plot. */
  updateSavedPlot: (id: number) => void
  /** Loads an entry into the plot overlay and opens it. */
  applySavedPlot: (id: number) => void

  // Model actions
  /** Display unit per category (symbol); a category without one follows the displayed length / force / time. Presentation only: not part of the model or its undo history. */
  unitPrefs: UnitPrefs
  setUnitPref: (cat: Category, sym: string | null) => void
  setUnitPrefs: (prefs: UnitPrefs) => void
  /** Significant figures for displayed results (presentation only, saved with the display prefs). */
  numberFormat: NumberFormat
  setNumberFormat: (f: Partial<NumberFormat>) => void
  /** File name a saved project downloads as; an opened project keeps its own. */
  projectFileName: string
  previewDeleteModelEntity: (kind: ModelDeletableKind, id: number) => string[]
  modelUndo: () => void
  modelRedo: () => void


  setViewSetting: (key: keyof AppStore['viewSettings'], value: boolean) => void
  requestViewportAction: (kind: 'zoomIn' | 'zoomOut' | 'fit') => void
  /** 3D, a story plan or a grid elevation (see `lib/editor/viewSlice.ts`). Plan and elevation use an orthographic camera. */
  viewMode: ViewMode
  setViewMode: (mode: ViewMode) => void
  /** The viewport's tool: selection, or a draw tool (see `components/r3f/ToolLayer.tsx`). Draw tools ignore scene selection clicks. */
  activeTool: ToolId
  setActiveTool: (tool: ToolId) => void
  /** What the frame / beam / column tools draw (element type and args without the transform). */
  drawTemplate: DrawTemplate | null
  setDrawTemplate: (t: DrawTemplate | null) => void
  supportPreset: 'fixed' | 'pinned' | 'roller'
  /** What the shell tool places (a shell element type and its section), and how many divisions each side of a cell is meshed into. */
  shellTemplate: DrawTemplate | null
  shellDivisions: number
  setShellTemplate: (t: DrawTemplate | null) => void
  setShellDivisions: (n: number) => void
  /** What the area tool draws (an area object, meshed at compile: section, mesh size, shell type), and whether it takes a polygon, a
   * grid cell, or (with an area selected) an opening's polygon. */
  areaTemplate: import('@/app/lib/areas').AreaTemplate | null
  setAreaTemplate: (t: import('@/app/lib/areas').AreaTemplate | null) => void
  areaShape: 'polygon' | 'cell' | 'opening' | 'wall'
  setAreaShape: (s: 'polygon' | 'cell' | 'opening' | 'wall') => void
  /** What the stud-wall tool draws (Carapace-only): a layout recipe and hold-down material. */
  wallTemplate: StudWallTemplate | null
  setWallTemplate: (t: StudWallTemplate | null) => void
  /** What the floor tool draws (a joist floor's framing). */
  floorTemplate: import('@/app/lib/floors').JoistFloorArgs | null
  setFloorTemplate: (t: import('@/app/lib/floors').JoistFloorArgs | null) => void
  /** In a plan, draw tools place the same members on every story (ETABS "All Stories") instead of only the shown one. */
  drawAllStories: boolean
  setDrawAllStories: (on: boolean) => void
  /** A length being typed while drawing a frame chain (Enter places the next point that far towards the cursor). */
  toolInput: string
  setToolInput: (text: string) => void
  setSupportPreset: (p: 'fixed' | 'pinned' | 'roller') => void
  /** "Show selection only": the viewport draws just these elements and nodes (with the elements' nodes); null shows everything. */
  isolated: { nodes: number[]; elements: number[] } | null
  setIsolated: (sel: { nodes: number[]; elements: number[] } | null) => void
  paletteOpen: boolean
  setPaletteOpen: (open: boolean) => void
  /** Orthographic projection for the 3D view. */
  orthographic: boolean
  setOrthographic: (on: boolean) => void
  /** Fly the 3D perspective camera with the keyboard and mouse (`components/r3f/FlyControls.tsx`); not saved. */
  flyMode: boolean
  setFlyMode: (on: boolean) => void
  /** Label families switched on but not drawn because the view holds too many (set by the viewport, shown next to the view name). */
  hiddenLabels: string[]
  setHiddenLabels: (names: string[]) => void
  /** Range (force per area) of the shell load contour the viewport is drawing, for its legend; null when none is drawn. */
  shellLoadRange: { min: number; max: number } | null
  setShellLoadRange: (range: { min: number; max: number } | null) => void
  importResults: (files: { name: string; data: string }[]) => void
  runMaterialPreview: (protocolOverride?: number[]) => void
  setMaterialPreviewPanelOpen: (open: boolean) => void
  setMaterialPreviewProtocol: (points: number[]) => void
  setMaterialPreviewInputMaterial: (input: { matType: string; values: Record<string, unknown> } | null) => void
  clearMaterialPreviewResult: () => void
}

function pushModelPast(past: ModelSnapshot[], model: Model, label = 'Edit'): ModelSnapshot[] {
  const next = [...past, { label, model }]
  return next.length > MODEL_UNDO_DEPTH ? next.slice(next.length - MODEL_UNDO_DEPTH) : next
}

const union = (a: number[], b: number[]) => [...new Set([...a, ...b])]

/** The properties panel follows the scene selection on the model panel: one object shows its form; anything else drops a node/element view. */
function followSelection(s: AppStore, nodes: number[], elements: number[]): Partial<AppStore> {
  if (s.activePanel !== 'model') return {}
  if (nodes.length === 1 && elements.length === 0 && s.model.nodes.has(nodes[0])) return { selectedModelEntity: { kind: 'node', id: nodes[0] } }
  if (elements.length === 1 && nodes.length === 0 && s.model.elements.has(elements[0])) return { selectedModelEntity: { kind: 'element', id: elements[0] } }
  const kind = s.selectedModelEntity?.kind
  return kind === 'node' || kind === 'element' ? { selectedModelEntity: null } : {}
}

const KEYMAP_KEY = 'pysees.keymap'
function readKeymap(): Record<string, string[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEYMAP_KEY) ?? '{}') as Record<string, unknown>
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => Array.isArray(v) && v.every((c) => typeof c === 'string'))) as Record<string, string[]>
  } catch { return {} }
}

/** The project as operations see it. */
export const projectState = (s: AppStore): ProjectState => ({
  model: s.model, analysis: s.analysisHistory,
  layout: { gridlines: s.gridlines, nextGridlineId: s.nextGridlineId, levels: s.levels, nextLevelId: s.nextLevelId, underlays: s.underlays, nextUnderlayId: s.nextUnderlayId },
  report: { comboSet: s.comboSet, sectionCuts: s.sectionCuts, savedPlots: s.savedPlots, nextSavedPlotId: s.nextSavedPlotId },
})

const nativeReadyNow = () => { const c = useCompanion.getState(); return c.status === 'paired' && !engineMismatch(c.info) }

export const opContext = (s: AppStore): OpContext => ({
  project: projectState(s), view: s.viewMode, viewFilter: s.viewFilter,
  selection: { scene: { nodes: s.selectedNodeIds, elements: s.selectedElementIds }, entity: s.selectedModelEntity, analysis: { index: s.selectedAnalysisIndex, insertAt: s.analysisInsertionIndex }, previous: s.previousSelection },
})

const keepKeys = <T extends object>(from: Partial<T>, keys: readonly (keyof T)[]) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]])) as Partial<T>

/** The store change for an operation's result, by its history policy. */
function applyOpResult(s: AppStore, label: string, history: HistoryPolicy, r: OpResult<unknown>): Partial<AppStore> {
  const out: Partial<AppStore> = {}
  const p = r.project
  if (history === 'replace' && p?.model && p.analysis && p.layout && p.report) {
    const d = r.replace?.display
    Object.assign(out, {
      model: p.model, modelPast: [], modelFuture: [], analysisHistory: p.analysis, ...p.layout, ...p.report,
      activeSavedPlotId: r.replace?.activeSavedPlotId ?? null, unitPrefs: r.replace?.unitPrefs ?? {},
      ...(r.replace?.numberFormat ? { numberFormat: r.replace.numberFormat } : {}),
      ...(d ? {
        viewSettings: { ...s.viewSettings, ...Object.fromEntries(Object.entries(d.viewSettings).filter(([k]) => k in s.viewSettings)) },
        numberFormat: d.numberFormat, hiddenLoadPatterns: d.hiddenLoadPatterns,
      } : {}),
      resultsView: d ? { ...DEFAULT_RESULTS_VIEW, ...keepKeys<ResultsView>(d.resultsView, RESULTS_PREF_KEYS) } : DEFAULT_RESULTS_VIEW,
      plotView: d ? { ...DEFAULT_PLOT_VIEW, ...keepKeys<PlotView>(d.plotView, PLOT_PREF_KEYS) } : DEFAULT_PLOT_VIEW,
      openModelGroups: [], selectedModelEntity: null, selectedAnalysisIndex: null, analysisInsertionIndex: null, selectedNodeIds: [], selectedElementIds: [], viewMode: { kind: '3d' }, isolated: null,
      // A new project (import, open, template) is framed: the camera still looks at the old one.
      viewportAction: { kind: 'fit', token: (s.viewportAction?.token ?? 0) + 1 },
      viewFilter: d?.viewFilter ?? EMPTY_VIEW_FILTER,
      runOptions: d?.runOptions ?? DEFAULT_RUN_OPTIONS,
      activeTool: 'select', underlayPick: null, drawTemplate: null, shellTemplate: null, areaTemplate: null, wallTemplate: null, floorTemplate: null, nodePickMode: 'none', pendingNodePick: null,
      results: null, lastRun: null, lastOp: null, projectFileName: r.replace?.fileName ?? s.projectFileName,
    } satisfies Partial<AppStore>)
  } else if (p) {
    if (p.model && p.model !== s.model) {
      out.model = p.model
      if (history === 'snapshot') { out.modelPast = pushModelPast(s.modelPast, s.model, label); out.modelFuture = [] }
    }
    if (p.analysis) out.analysisHistory = p.analysis
    if (p.layout) Object.assign(out, p.layout)
    if (p.report) {
      Object.assign(out, p.report)
      if (p.report.savedPlots && s.activeSavedPlotId !== null && !p.report.savedPlots.some((x) => x.id === s.activeSavedPlotId)) out.activeSavedPlotId = null
    }
  }
  const sel = r.selection
  if (sel?.scene) {
    out.selectedNodeIds = sel.scene.nodes; out.selectedElementIds = sel.scene.elements
    if (!('entity' in sel)) Object.assign(out, followSelection({ ...s, ...out } as AppStore, sel.scene.nodes, sel.scene.elements))
  }
  if (sel && 'entity' in sel) out.selectedModelEntity = sel.entity ?? null
  if (sel?.analysis) {
    if ('index' in sel.analysis) out.selectedAnalysisIndex = sel.analysis.index ?? null
    if ('insertAt' in sel.analysis) out.analysisInsertionIndex = sel.analysis.insertAt ?? null
  }
  if (r.message) out.status = r.message
  return out
}

export const useAppStore = create<AppStore>((set, get) => {
  return ({
  model: emptyModel(),
  modelPast: [],
  modelFuture: [],
  analysisHistory: emptyAnalysisHistory(),
  gridlines: [],
  zeroTolerance: DEFAULT_ZERO_TOLERANCE,
  setZeroTolerance: (zeroTolerance) => set({ zeroTolerance }),
  contourRange: null,
  setContourRange: (contourRange) => set((s) => (s.contourRange?.min === contourRange?.min && s.contourRange?.max === contourRange?.max ? s : { contourRange })),
  nextGridlineId: 1,
  gridlinesDialogOpen: false,
  setGridlinesDialogOpen: (open) => set({ gridlinesDialogOpen: open }),
  materialDialogOpen: false,
  setMaterialDialogOpen: (open) => set({ materialDialogOpen: open }),
  sectionDialog: { open: false, editingId: null },
  openSectionDialog: (editingId) => set({ sectionDialog: { open: true, editingId } }),
  closeSectionDialog: () => set({ sectionDialog: { open: false, editingId: null } }),
  sectionPreviewId: null,
  setSectionPreviewId: (id) => set({ sectionPreviewId: id }),
  levels: [],
  nextLevelId: 1,
  underlays: [],
  nextUnderlayId: 1,
  underlaysDialogOpen: false,
  setUnderlaysDialogOpen: (open) => set({ underlaysDialogOpen: open }),
  underlayPick: null,
  startUnderlayPick: (id, kind) => {
    if (get().underlays.find((x) => x.id === id)?.visible === false) get().runOp('underlay.update', { id, patch: { visible: true } })
    set((s) => {
      const u = s.underlays.find((x) => x.id === id)
      if (!u) return s
      const ndm = s.model.config?.ndm === 2 ? 2 : 3
      const index = u.level === null ? -1 : s.levels.findIndex((l) => l.id === u.level)
      if (ndm === 3 && index === -1 && u.level !== null) return { status: `${u.name} is on a deleted level: choose a level first.` }
      return {
        underlayPick: { id, kind, points: [], keepScale: false }, activeTool: 'underlay', activeRightPanel: 'command', underlaysDialogOpen: false, selectedNodeIds: [], selectedElementIds: [],
        ...(ndm === 3 ? { viewMode: { kind: 'plan', level: index } as ViewMode } : {}),
      }
    })
  },
  addUnderlayPickPoint: (p) => {
    const pick = get().underlayPick
    if (!pick) return
    const points = [...pick.points, p]
    const full = pick.kind === 'calibrate' ? 2 : pick.kind === 'crop' ? 2 : 4
    if (points.length > full) return
    set({ underlayPick: { ...pick, points } })
    if (pick.kind !== 'calibrate' && points.length === full) get().applyUnderlayPick()
  },
  setUnderlayPickKeepScale: (keepScale) => set((s) => (s.underlayPick ? { underlayPick: { ...s.underlayPick, keepScale } } : s)),
  // The pick gestures are viewport state; the placement they produce is committed by the `underlay.update` operation.
  applyUnderlayPick: (distance) => {
    const s = get()
    const pick = s.underlayPick, u = s.underlays.find((x) => x.id === pick?.id)
    if (!pick || !u) return set({ underlayPick: null, activeTool: 'select' })
    const [a, b, c, d] = pick.points
    let patch: Partial<UnderlayEntity> | null = null, done = ''
    if (pick.kind === 'calibrate' && a && b && distance !== undefined) { patch = calibrated(u, a, b, distance); done = 'scale calibrated' }
    if (pick.kind === 'align' && a && b) { patch = aligned(u, a, b, c && d ? c : undefined, c && d ? d : undefined, pick.keepScale); done = c && d ? 'aligned' : 'moved' }
    if (pick.kind === 'crop' && a && b) { const crop = cropFrom(u, u.pageSize, a, b); patch = crop && { crop }; done = 'cropped' }
    if (!patch) return set({ status: 'The picked points coincide: pick again.', underlayPick: { ...pick, points: [] } })
    s.runOp('underlay.update', { id: u.id, patch })
    set({ underlayPick: null, activeTool: 'select', status: `${u.name}: ${done}.` })
  },
  results: null,
  materialPreview: { running: false, jobId: null, points: [], error: null, panelOpen: false, protocol: [...DEFAULT_STRAIN_PROTOCOL], inputMaterial: null },
  activePanel: 'model',
  openModelGroups: [],
  setActivePanel: (panel) => set({ activePanel: panel }),
  activeRightPanel: 'command',
  setActiveRightPanel: (panel) => set({ activeRightPanel: panel }),

  carapaceRun: IDLE_CARAPACE_RUN,
  lastRun: null,
  clearCarapaceRun: () => set({ carapaceRun: IDLE_CARAPACE_RUN, lastRun: null }),
  cancelCarapaceRun: () => activeCarapaceCancel?.(),
  clearResults: () => {
    activeCarapaceCancel?.()
    const runId = get().resultsView.runId ?? get().carapaceRun.runId
    // A native run's folder is the user's, on their disk: Clear only takes it off screen (Results › Runs deletes it).
    if (runId && !isNative(runId)) void deleteRun(runId)
    set((s) => ({ carapaceRun: IDLE_CARAPACE_RUN, lastRun: null, resultsView: { ...s.resultsView, runId: null, caseStage: null, step: 0, stepFrac: 0, playing: false } }))
  },
  runCarapace: async () => {
    const { model, analysisHistory } = get()
    set({ carapaceRun: { status: 'compiling', diagnostics: [], result: null, error: null, progress: null, runId: null } })
    const compiled = compileInputV1(model, analysisHistory, { nonlinearity: get().runOptions.diagnostics === 'high' })
    const { diagnostics, recordedNodeTags, dofsPerNode, recorderPlans, rowLayout, nodeTags } = compiled
    const input = compiled.input && withRunOptions(compiled.input, get().runOptions)
    if (!input) {
      set({ carapaceRun: { status: 'error', diagnostics, result: null, error: 'Compile failed — see diagnostics.', progress: null, runId: null } })
      return
    }
    const runId = nextCarapaceRunId()
    set((s) => ({ carapaceRun: { status: 'running', diagnostics, result: null, error: null, progress: emptyProgress(stagePlan(input)), runId }, resultsView: { ...s.resultsView, runId: null, caseStage: null, step: 0, stepFrac: 0, playing: false } }))
    let project: string | null = null
    try { project = serializeProject(captureProject(get())) } catch { /* the run list then can't reopen it with its project */ }
    const shown = get().resultsView.runId
    const { promise, cancel } = runCarapaceOnWorker(runId, { input, recordedNodeTags, dofsPerNode, recorderPlans, rowLayout, nodeTags, elementRows: compiled.elementRows, materialTags: compiled.materialTags, nonlinearity: compiled.nonlinearity }, {
      onProgress: (record) => { if (!get().carapaceRun.progress?.record) addPreflight(runId); set((s) => (s.carapaceRun.runId === runId && s.carapaceRun.progress ? { carapaceRun: { ...s.carapaceRun, progress: nextProgress(s.carapaceRun.progress, record) } } : {})) },
      project, keep: shown ? [shown] : [],
      config: { precision: get().runOptions.precision, recordEvery: recordEvery(input, get().runOptions) },
    })
    activeCarapaceCancel = cancel
    // The run's own list: the pre-flight warnings joined the compile diagnostics while it ran.
    const runDiagnostics = (s: AppStore) => (s.carapaceRun.runId === runId ? s.carapaceRun.diagnostics : diagnostics)
    try {
      const result = await promise
      set((s) => ({
        carapaceRun: { status: result.error ? 'error' : 'done', diagnostics: runDiagnostics(s), result, error: result.error ? runErrorText(result.error, nodeTags, stagePlan(input).map((p) => p.id)) : null, progress: s.carapaceRun.runId === runId ? s.carapaceRun.progress : null, runId },
        // Show the finished run at its last step on the deformed shape (or the result shown before), with the right panel on its Results tab.
        // A run with only modal stages has no steps: it opens on the first mode shape instead.
        resultsView: result.sampleCount > 0
          ? { ...s.resultsView, runId, caseStage: null, step: result.sampleCount - 1, stepFrac: 0, type: s.resultsView.type === 'none' || s.resultsView.type === 'mode' ? 'deformed' : s.resultsView.type }
          : result.modalStageCount > 0 ? { ...s.resultsView, runId, step: 0, stepFrac: 0, mode: 0, caseStage: null, type: 'mode' } : s.resultsView,
        ...(result.sampleCount > 0 || result.modalStageCount > 0 ? { activeRightPanel: 'results' as const } : {}),
        resultsEpoch: s.resultsEpoch + 1,
      }))
    } catch (error) {
      const cancelled = error instanceof Error && error.message === 'cancelled'
      // Views showing this run (Show latest step) reopen it as it was left.
      set((s) => ({ carapaceRun: { status: cancelled ? 'cancelled' : 'error', diagnostics: runDiagnostics(s), result: null, error: cancelled ? null : runErrorText(error, nodeTags), progress: s.carapaceRun.runId === runId ? s.carapaceRun.progress : null, runId }, ...(s.resultsView.runId === runId ? { resultsEpoch: s.resultsEpoch + 1 } : {}) }))
    } finally {
      activeCarapaceCancel = null
    }
  },

  nativeReady: nativeReadyNow(),
  detachNativeRun: () => detachNative?.(),
  runNative: async (options = {}) => {
    const mismatch = engineMismatch(useCompanion.getState().info)
    if (useCompanion.getState().status !== 'paired' || mismatch) { set({ status: `Run natively: ${mismatch ?? 'the companion is not connected.'}` }); return }
    const { model, analysisHistory } = get()
    set({ carapaceRun: { status: 'compiling', diagnostics: [], result: null, error: null, progress: null, runId: null, engine: 'native' } })
    const compiled = compileInputV1(model, analysisHistory, { nonlinearity: { ...get().runOptions, ...options }.diagnostics === 'high' })
    const { diagnostics } = compiled
    const input = compiled.input && withRunOptions(compiled.input, { ...get().runOptions, ...options })
    if (!input) { set({ carapaceRun: { status: 'error', diagnostics, result: null, error: 'Compile failed — see diagnostics.', progress: null, runId: null, engine: 'native' } }); return }
    const runId = nextCarapaceRunId(), id = nativeId(runId)
    const hash = await inputHash(input)
    let project: string | null = null
    try { project = serializeProject(captureProject(get())) } catch { /* reopening with its project won't be offered */ }
    get().followNativeRun(runId, { plan: stagePlan(input), diagnostics })
    const stop = () => detachNative?.()
    try {
      const info = runInfoFor(id, { ...compiled, input }, hash)
      const o = { ...get().runOptions, ...options }
      await companion.runStart({ runId, input, info, project, inputHash: hash, threads: o.threads, precision: o.precision, recordEvery: recordEvery(input, o), label: options.label })
    } catch (e) {
      stop()
      set({ carapaceRun: { status: 'error', diagnostics, result: null, error: runErrorText(e, compiled.nodeTags), progress: null, runId: id, engine: 'native' } })
    }
  },

  followNativeRun: (runId, from = {}) => {
    const id = nativeId(runId)
    detachNative?.()
    const diagnostics = from.diagnostics ?? []
    let plan = from.plan
    if (!plan) {
      // Following a run started earlier (from the run list): the stages come from the current model, which made it.
      const { input } = compileInputV1(get().model, get().analysisHistory)
      plan = input ? stagePlan(input) : []
    }
    set((s) => ({ carapaceRun: { status: 'running', diagnostics, result: null, error: null, progress: emptyProgress(plan), runId: id, engine: 'native' }, resultsView: { ...s.resultsView, runId: null, caseStage: null, step: 0, stepFrac: 0, playing: false } }))
    // A run started earlier: its convergence so far, from its step table, ahead of the live records.
    if (!from.plan) void queryConvergence(id).then(({ points }) => set((s) => (s.carapaceRun.runId === id && s.carapaceRun.progress ? { carapaceRun: { ...s.carapaceRun, progress: { ...s.carapaceRun.progress, history: [...points, ...s.carapaceRun.progress.history] } } } : {}))).catch(() => {})
    const mine = () => get().carapaceRun.runId === id
    const unwatch = companion.watch(runId, (record) => { if (mine() && !get().carapaceRun.progress?.record) addPreflight(id); set((s) => (mine() && s.carapaceRun.progress ? { carapaceRun: { ...s.carapaceRun, progress: nextProgress(s.carapaceRun.progress, record as ProgressRecord) } } : {})) })
    let unstatus = () => {}
    const stop = () => { unwatch(); unstatus(); activeCarapaceCancel = null; detachNative = null }
    detachNative = () => { stop(); if (mine()) set({ carapaceRun: IDLE_CARAPACE_RUN, status: 'The native run goes on: Results › Runs shows it.' }) }
    activeCarapaceCancel = () => { void companion.cancel(runId).catch(() => {}) }
    unstatus = companion.onStatus(async (run) => {
      if (run.runId !== runId || run.status === 'running' || run.status === 'queued') return
      stop()
      if (!mine()) return
      if (run.status !== 'complete') {
        set((s) => ({ carapaceRun: { ...s.carapaceRun, status: run.status === 'cancelled' ? 'cancelled' : 'error', error: run.status === 'cancelled' ? null : runErrorText(run.error ?? run.status, compileInputV1(get().model, get().analysisHistory).nodeTags, s.carapaceRun.progress?.plan.map((p) => p.id) ?? []) }, ...(s.resultsView.runId === id ? { resultsEpoch: s.resultsEpoch + 1 } : {}) }))
        return
      }
      try {
        const { run: meta } = await getRunLayout(id)
        const modalStageCount = (await queryModal(id)).stages.length
        const sampleCount = meta?.sampleCount ?? 0
        set((s) => ({ carapaceRun: { ...s.carapaceRun, status: 'done', result: { stagesRun: s.carapaceRun.progress?.plan.map((p) => p.id) ?? [], finalStageId: undefined, error: null, sampleCount, modalStageCount } } }))
        get().showRun({ runId: id, sampleCount, modalStageCount })
      } catch (e) { set((s) => ({ carapaceRun: { ...s.carapaceRun, status: 'error', error: `The run finished, but its results could not be read: ${e}` } })) }
    })
  },

  selectedModelEntity: null,
  // The scene highlights a selected node, so a node picked from the list (or deselected) keeps `selectedNodeIds` in step.
  setSelectedModelEntity: (sel) => set((s) => {
    if (sel?.kind === 'node') return { selectedModelEntity: sel, selectedNodeIds: [sel.id], selectedElementIds: [] }
    if (sel?.kind === 'element') return { selectedModelEntity: sel, selectedNodeIds: [], selectedElementIds: [sel.id] }
    const kind = s.selectedModelEntity?.kind
    return { selectedModelEntity: sel, ...(kind === 'node' || kind === 'element' ? { selectedNodeIds: [], selectedElementIds: [] } : {}) }
  }),

  selectedAnalysisIndex: null,
  analysisInsertionIndex: null,
  setSelectedAnalysisIndex: (index) => set({ selectedAnalysisIndex: index }),
  setAnalysisInsertionIndex: (index) => set({ analysisInsertionIndex: index }),

  selectedNodeIds: [],
  selectedElementIds: [],
  previousSelection: null,
  setSelectedNodeIds: (ids) => set({ selectedNodeIds: ids }),
  setSceneSelection: (sel, additive) => set((s) => {
    if (s.activeTool !== 'select') return s
    if (s.nodePickMode !== 'none') return { selectedNodeIds: additive ? union(s.selectedNodeIds, sel.nodes) : sel.nodes }
    const nodes = additive ? union(s.selectedNodeIds, sel.nodes) : sel.nodes
    // Pieces of the analysis model (meshed areas, split members) select their object.
    const picked = [...new Set(sel.elements.map((id) => objectOf(s.model, id)))]
    const elements = additive ? union(s.selectedElementIds, picked) : picked
    return { selectedNodeIds: nodes, selectedElementIds: elements, ...followSelection(s, nodes, elements) }
  }),
  selectAll: () => set((s) => {
    if (s.nodePickMode !== 'none') return s
    const nodes = [...s.model.nodes.keys()], elements = [...s.model.elements.keys()]
    return { selectedNodeIds: nodes, selectedElementIds: elements, ...followSelection(s, nodes, elements) }
  }),
  toggleNodeInSelection: (id, additive) => set((s) => {
    if (s.activeTool !== 'select') return s
    if (!additive) return { selectedNodeIds: [id], ...(s.nodePickMode === 'none' ? { selectedElementIds: [] } : {}) }
    const has = s.selectedNodeIds.includes(id)
    return { selectedNodeIds: has ? s.selectedNodeIds.filter((x) => x !== id) : [...s.selectedNodeIds, id] }
  }),
  selectNodesFromScene: () => set((s) => (s.nodePickMode !== 'none' ? s : followSelection(s, s.selectedNodeIds, s.selectedElementIds))),
  selectElementFromScene: (picked, additive) => set((s) => {
    if (s.nodePickMode !== 'none' || s.activeTool !== 'select') return s
    const id = objectOf(s.model, picked)
    const has = s.selectedElementIds.includes(id)
    const nodes = additive ? s.selectedNodeIds : []
    const elements = !additive ? [id] : has ? s.selectedElementIds.filter((x) => x !== id) : [...s.selectedElementIds, id]
    return { selectedNodeIds: nodes, selectedElementIds: elements, ...followSelection(s, nodes, elements) }
  }),
  clearSceneSelection: () => set((s) => {
    if (s.nodePickMode !== 'none' || s.activeTool !== 'select') return s
    return { selectedNodeIds: [], selectedElementIds: [], ...followSelection(s, [], []) }
  }),
  nodePickMode: 'none',
  setNodePickMode: (mode) => set({ nodePickMode: mode }),
  pendingNodePick: null,
  setPendingNodePick: (id) => set({ pendingNodePick: id }),
  viewSettings: {
    showNodeIds: false,
    showElementIds: false,
    // Nodes and loads start hidden: on a real model they bury the members (the View tab turns them on).
    showNodes: false,
    showElements: true,
    showSupports: true,
    showNodalLoads: false,
    showElementLoads: false,
    showLoadValues: false,
    showGrid: true,
    showGridlines: true,
    showLevels: true,
    showStoryAbove: true,
    extruded: false,
    showUnderlays: true,
    showUnderlays3D: false,
    showAnalysisMesh: true,
    showSectionCuts: true,
  },
  hiddenLoadPatterns: [],
  viewFilter: EMPTY_VIEW_FILTER,
  runOptions: DEFAULT_RUN_OPTIONS,
  setRunOptions: (patch) => set((s) => ({ runOptions: { ...s.runOptions, ...patch } })),
  runOptionsOpen: false,
  setRunOptionsOpen: (runOptionsOpen) => set({ runOptionsOpen }),
  setViewFilter: (f) => set((s) => ({ viewFilter: typeof f === 'function' ? f(s.viewFilter) : f })),
  sectionBoxOpen: false,
  setSectionBoxOpen: (sectionBoxOpen) => set({ sectionBoxOpen }),
  sectionBoxHandles: true,
  setSectionBoxHandles: (sectionBoxHandles) => set({ sectionBoxHandles }),
  toggleSectionBox: (fit) => set((s) => {
    if (!fit && boxActive(s.viewFilter.box)) return { viewFilter: { ...s.viewFilter, box: null } }
    const all = extentOf(s.model.nodes.values())
    if (!all) return {}
    const ids = fit ? new Set([...s.selectedNodeIds, ...s.selectedElementIds.flatMap((id) => s.model.elements.get(id)?.nodes ?? [])]) : null
    const around = ids ? extentOf([...ids].flatMap((id) => s.model.nodes.get(id) ?? [])) : all
    return around ? { sectionBoxHandles: true, viewFilter: { ...s.viewFilter, box: boxAround(around, all, s.model.config?.ndm === 3 ? 3 : 2) } } : {}
  }),
  toggleLoadPatternVisible: (id) => set((s) => ({ hiddenLoadPatterns: s.hiddenLoadPatterns.includes(id) ? s.hiddenLoadPatterns.filter((x) => x !== id) : [...s.hiddenLoadPatterns, id] })),
  viewportAction: null,
  resultsView: DEFAULT_RESULTS_VIEW,
  setResultsView: (patch) => set((s) => ({ resultsView: { ...s.resultsView, ...patch } })),

  plotView: DEFAULT_PLOT_VIEW,
  setPlotView: (patch) => set((s) => ({ plotView: { ...s.plotView, ...patch } })),
  addPlotSeries: (specs, replace = false) => set((s) => {
    let next = replace ? 1 : s.plotView.nextSeriesId
    const base = replace ? [] : s.plotView.series
    const added: SeriesSpec[] = specs.map((spec, i) => ({
      id: `s${next++}`, label: spec.label ?? '', color: SERIES_COLORS[(base.length + i) % SERIES_COLORS.length], visible: true,
      x: spec.x ?? s.plotView.x, y: spec.y,
    }))
    return { plotView: { ...s.plotView, series: [...base, ...added], nextSeriesId: next } }
  }),
  updatePlotSeries: (id, patch) => set((s) => ({ plotView: { ...s.plotView, series: s.plotView.series.map((x) => (x.id === id ? { ...x, ...patch } : x)) } })),
  removePlotSeries: (id) => set((s) => ({ plotView: { ...s.plotView, series: s.plotView.series.filter((x) => x.id !== id) } })),

  savedPlots: [],
  nextSavedPlotId: 1,
  comboSet: EMPTY_COMBO_SET,
  combosDialogOpen: false,
  runsDialogOpen: false,
  setRunsDialogOpen: (open) => set({ runsDialogOpen: open }),
  resultsEpoch: 0,
  nonlinearityOverlay: false,
  setNonlinearityOverlay: (nonlinearityOverlay) => set({ nonlinearityOverlay }),
  showLatestStep: async () => {
    const runId = get().carapaceRun.runId
    if (!runId) return
    const { run } = await getRunLayout(runId)
    if (!run?.sampleCount) { set({ status: 'No step written yet.' }); return }
    get().showRun({ runId, sampleCount: run.sampleCount })
  },
  showRun: ({ runId, sampleCount, modalStageCount = 0 }) => set((s) => ({
    resultsEpoch: s.resultsEpoch + 1,
    // Keep the run's status and progress when it is the run that just finished; another run replaces them.
    carapaceRun: s.carapaceRun.runId === runId ? s.carapaceRun : IDLE_CARAPACE_RUN,
    resultsView: sampleCount > 0
      ? { ...s.resultsView, runId, caseStage: null, step: sampleCount - 1, stepFrac: 0, playing: false, type: s.resultsView.type === 'none' || s.resultsView.type === 'mode' ? 'deformed' : s.resultsView.type }
      : modalStageCount > 0 ? { ...s.resultsView, runId, step: 0, stepFrac: 0, mode: 0, caseStage: null, playing: false, type: 'mode' } : s.resultsView,
    ...(sampleCount > 0 || modalStageCount > 0 ? { activeRightPanel: 'results' as const } : {}),
  })),
  pendingRun: null,
  setPendingRun: (pendingRun) => set({ pendingRun }),
  tablesOpen: false,
  massSourceOpen: false,
  setMassSourceOpen: (massSourceOpen) => set({ massSourceOpen }),
  setTablesOpen: (tablesOpen) => set({ tablesOpen }),
  memberDetailId: null,
  sectionCuts: [],
  setMemberDetailId: (id) => set({ memberDetailId: id }),
  setCombosDialogOpen: (open) => set({ combosDialogOpen: open }),
  activeSavedPlotId: null,
  // Saving reads the open plot (display state), then runs the report operation and marks the entry as the one shown.
  savePlot: (name) => {
    const s = get()
    if (!s.plotView.series.length) return
    const r = s.runOp('plots.save', { config: snapshotPlot(s.plotView), name })
    if (r.output !== undefined) set({ activeSavedPlotId: r.output })
  },
  updateSavedPlot: (id) => {
    const s = get()
    if (!s.plotView.series.length) return
    if (!hasErrors(s.runOp('plots.update', { id, config: snapshotPlot(s.plotView) }).diagnostics)) set({ activeSavedPlotId: id })
  },
  applySavedPlot: (id) => set((s) => {
    const entry = s.savedPlots.find((p) => p.id === id)
    return entry ? { plotView: { ...s.plotView, ...restorePlot(entry.config) }, activeSavedPlotId: id } : s
  }),

  lastOp: null,
  lastParams: {},
  importPreview: null,
  setImportPreview: (importPreview) => set({ importPreview }),
  newModelConfirmOpen: false,
  setNewModelConfirmOpen: (newModelConfirmOpen) => set({ newModelConfirmOpen }),
  shortcutsOpen: false,
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  userKeymap: readKeymap(),
  setUserKeymap: (userKeymap) => { try { localStorage.setItem(KEYMAP_KEY, JSON.stringify(userKeymap)) } catch { /* storage unavailable */ } set({ userKeymap }) },
  sceneStyle: readSceneStyle(),
  setSceneStyle: (sceneStyle) => { try { localStorage.setItem(SCENE_STYLE_KEY, JSON.stringify(sceneStyle)) } catch { /* storage unavailable */ } set({ sceneStyle }) },
  sceneStyleOpen: false,
  setSceneStyleOpen: (sceneStyleOpen) => set({ sceneStyleOpen }),
  setActiveSavedPlotId: (activeSavedPlotId) => set({ activeSavedPlotId }),
  runOp: (id, params) => {
    const s = get()
    const r = executeOp(opContext(s), id, params)
    if (hasErrors(r.diagnostics)) { set({ status: r.diagnostics!.find((d) => d.severity === 'error')!.message }); return r }
    const def = opDef(id)
    set({ ...applyOpResult(s, def.label, def.history, r), lastParams: { ...s.lastParams, [id]: params ?? def.defaults?.(opContext(s)) }, ...(def.history === 'snapshot' && r.project?.model ? { lastOp: { id, params: params ?? def.defaults?.(opContext(s)) } } : {}) })
    return r
  },


  unitPrefs: {},
  setUnitPref: (cat, sym) => set((s) => {
    const { [cat]: _drop, ...rest } = s.unitPrefs
    void _drop
    return { unitPrefs: sym ? { ...rest, [cat]: sym } : rest }
  }),
  setUnitPrefs: (unitPrefs) => set({ unitPrefs }),
  numberFormat: DEFAULT_NUMBER_FORMAT,
  setNumberFormat: (f) => set((s) => ({ numberFormat: { ...s.numberFormat, ...f } })),

  projectFileName: 'model.py',



  previewDeleteModelEntity: (kind, id) => previewDeleteEntity(get().model, kind, id),



  modelUndo: () => set((s) => {
    if (s.modelPast.length === 0) return s
    const previous = s.modelPast[s.modelPast.length - 1]
    return { model: previous.model, modelPast: s.modelPast.slice(0, -1), modelFuture: [{ label: previous.label, model: s.model }, ...s.modelFuture], status: `Undid ${previous.label}.` }
  }),

  modelRedo: () => set((s) => {
    if (s.modelFuture.length === 0) return s
    const [next, ...rest] = s.modelFuture
    return { model: next.model, modelPast: pushModelPast(s.modelPast, s.model, next.label), modelFuture: rest, status: `Redid ${next.label}.` }
  }),

  setViewSetting: (key, value) => set((s) => ({ viewSettings: { ...s.viewSettings, [key]: value } })),

  unitsDialogOpen: false,
  editDialog: null,
  setEditDialog: (editDialog) => set({ editDialog }),
  status: '',
  setStatus: (status) => set({ status }),
  setUnitsDialogOpen: (unitsDialogOpen) => set({ unitsDialogOpen }),
  viewMode: { kind: '3d' },
  setViewMode: (viewMode) => set({ viewMode }),
  orthographic: false,
  isolated: null,
  setIsolated: (isolated) => set({ isolated }),
  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  activeTool: 'select',
  // The section-cut tool starts from the Results panel: it keeps that panel and the selection (a cut can be limited to it).
  setActiveTool: (activeTool) => set((s) => { const draws = activeTool !== 'select' && activeTool !== 'sectionCut'; return { activeTool, ...(draws ? { activeRightPanel: 'command' as const } : {}), ...(activeTool !== 'underlay' ? { underlayPick: null } : {}), ...(draws ? { selectedNodeIds: [], selectedElementIds: [], ...followSelection(s, [], []) } : {}) } }),
  drawTemplate: null,
  setDrawTemplate: (drawTemplate) => set({ drawTemplate }),
  supportPreset: 'fixed',
  drawAllStories: false,
  shellTemplate: null,
  shellDivisions: 4,
  setShellTemplate: (shellTemplate) => set({ shellTemplate }),
  wallTemplate: null,
  setWallTemplate: (wallTemplate) => set({ wallTemplate }),
  floorTemplate: null,
  setFloorTemplate: (floorTemplate) => set({ floorTemplate }),
  areaTemplate: null,
  setAreaTemplate: (areaTemplate) => set({ areaTemplate }),
  areaShape: 'polygon',
  setAreaShape: (areaShape) => set({ areaShape }),
  setShellDivisions: (shellDivisions) => set({ shellDivisions: Math.max(1, Math.min(50, Math.round(shellDivisions) || 1)) }),
  setDrawAllStories: (drawAllStories) => set({ drawAllStories }),
  toolInput: '',
  setToolInput: (toolInput) => set({ toolInput }),
  setSupportPreset: (supportPreset) => set({ supportPreset }),
  setOrthographic: (orthographic) => set({ orthographic }),
  flyMode: false,
  setFlyMode: (flyMode) => set({ flyMode }),
  hiddenLabels: [],
  shellLoadRange: null,
  setShellLoadRange: (shellLoadRange) => set({ shellLoadRange }),
  setHiddenLabels: (hiddenLabels) => set((s) => (s.hiddenLabels.join() === hiddenLabels.join() ? s : { hiddenLabels })),
  requestViewportAction: (kind) => set((s) => ({ viewportAction: { kind, token: (s.viewportAction?.token ?? 0) + 1 } })),

  importResults: (files) => set({ results: { files } }),

  runMaterialPreview: (protocolOverride) => {
    const s = get()
    const input = s.materialPreview.inputMaterial
    if (!s.model.config) return
    if (!input) {
      set((prev) => ({ materialPreview: { ...prev.materialPreview, error: 'Select or edit a uniaxialMaterial command first.' } }))
      return
    }
    const ctx = { ndm: s.model.config.ndm, ndf: s.model.config.ndf }
    const validation = validateUniaxialMaterialValues(input.values, ctx)
    if (validation) {
      set((prev) => ({ materialPreview: { ...prev.materialPreview, error: validation } }))
      return
    }
    const jobId = crypto.randomUUID()
    activePreviewJob = jobId
    const protocol = protocolOverride && protocolOverride.length ? protocolOverride : (s.materialPreview.protocol.length ? s.materialPreview.protocol : DEFAULT_STRAIN_PROTOCOL)
    set((prev) => ({ materialPreview: { ...prev.materialPreview, running: true, jobId, points: [], error: null, protocol } }))
    const material = { id: s.model.nextIds.material, kind: 'uniaxial' as const, matType: input.matType, args: input.values }
    runCarapaceMaterialPreview(material, protocol, { isCancelled: () => activePreviewJob !== jobId }, s.model.materials).then(
      (points) => {
        if (activePreviewJob !== jobId) return
        activePreviewJob = null
        set((prev) => ({ materialPreview: { ...prev.materialPreview, running: false, points } }))
      },
      (error: unknown) => {
        if (activePreviewJob !== jobId) return
        activePreviewJob = null
        set((prev) => ({ materialPreview: { ...prev.materialPreview, running: false, error: error instanceof Error ? error.message : String(error) } }))
      },
    )
  },

  clearMaterialPreviewResult: () => {
    activePreviewJob = null
    set((s) => ({ materialPreview: { ...s.materialPreview, running: false, jobId: null, points: [], error: null } }))
  },

  setMaterialPreviewPanelOpen: (open) => set((s) => ({ materialPreview: { ...s.materialPreview, panelOpen: open } })),
  setMaterialPreviewProtocol: (points) => set((s) => ({ materialPreview: { ...s.materialPreview, protocol: points } })),
  setMaterialPreviewInputMaterial: (input) => {
    const prevSig = JSON.stringify(get().materialPreview.inputMaterial)
    const nextSig = JSON.stringify(input)
    const changed = prevSig !== nextSig
    if (changed) activePreviewJob = null
    set((s) => ({
      materialPreview: {
        ...s.materialPreview,
        inputMaterial: input,
        ...(changed ? { running: false, jobId: null, points: [], error: null } : {}),
      },
    }))
  },
  })
})

/** Run an operation on the store (see `AppStore.runOp`). */
export const runOp = <K extends OpId>(id: K, params?: ParamsOf<K>) => useAppStore.getState().runOp(id, params)

// Remember the selection before each change, so "Previous selection" can bring it back (an empty one isn't worth remembering).
useAppStore.subscribe((s, prev) => {
  if (s.selectedNodeIds === prev.selectedNodeIds && s.selectedElementIds === prev.selectedElementIds) return
  if (prev.selectedNodeIds.length + prev.selectedElementIds.length === 0) return
  useAppStore.setState({ previousSelection: { nodes: prev.selectedNodeIds, elements: prev.selectedElementIds } })
})

// Results describe the model and analysis sequence they were run on, so any edit to either takes them off screen rather than
// show a shape that no longer matches. The run itself stays in the run list (with the project it was made from). Display
// preferences (type, scales, toggles) are kept.
useAppStore.subscribe((s, prev) => {
  // A project opened from the run list shows its run once it has replaced the current one (or not at all if the preview was cancelled).
  if (s.pendingRun && s.model === prev.model && prev.importPreview && !s.importPreview) { useAppStore.setState({ pendingRun: null }); return }
  if (s.model === prev.model && s.analysisHistory === prev.analysisHistory) return
  if (s.pendingRun) { const run = s.pendingRun; useAppStore.setState({ pendingRun: null }); s.showRun(run); s.requestViewportAction('fit'); return }
  // A native run goes on (it is in the run list); a browser run would describe a model that no longer exists.
  if (s.carapaceRun.engine === 'native' && detachNative) detachNative()
  else if (s.carapaceRun.status === 'running' || s.carapaceRun.status === 'compiling') s.cancelCarapaceRun()
  if (s.carapaceRun.status === 'idle' && s.resultsView.runId === null) return
  // An edit always leaves an undo or redo step; a replaced project has neither, and the old one's run says nothing about it.
  const replaced = s.model !== prev.model && !s.modelPast.length && !s.modelFuture.length
  const finished = s.carapaceRun.status === 'done' || s.carapaceRun.status === 'error' || s.carapaceRun.status === 'cancelled'
  useAppStore.setState({
    ...(finished ? { carapaceRun: IDLE_CARAPACE_RUN, lastRun: replaced ? null : s.carapaceRun } : {}),
    resultsView: { ...s.resultsView, runId: null, caseStage: null, step: 0, stepFrac: 0, playing: false },
  })
})

// Mirrored here, not in a component, so a store re-created by a hot reload still knows its companion.
useCompanion.subscribe(() => { const nativeReady = nativeReadyNow(); if (useAppStore.getState().nativeReady !== nativeReady) useAppStore.setState({ nativeReady }) })
