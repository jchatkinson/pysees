import type { StudWallTemplate } from '@/app/lib/studWalls'
import { create } from 'zustand'
import type { AnalysisCommand, AnalysisHistory } from '@/app/types/analysisCommands'
import { emptyAnalysisHistory } from '@/app/types/analysisCommands'
import type { Model, ResultsState } from '@/app/types/model'
import { emptyModel } from '@/app/types/model'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { UnderlayEntity } from '@/app/types/underlays'
import { aligned, calibrated, cropFrom } from '@/app/lib/underlays/transform'
import { validateUniaxialMaterialValues } from '@/app/lib/commandSchemas'
import { applyModelWrite, applyModelWrites, deleteEntity, previewDeleteEntity, removeModelChild, type ModelDeletableKind, type ModelWrite } from '@/app/lib/modelWrite'
import { runMaterialPreview as runCarapaceMaterialPreview } from '@/app/lib/carapace/materialPreview'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { runCarapaceOnWorker, nextCarapaceRunId } from '@/app/lib/carapace/carapaceWorkerClient'
import { clearAllRuns } from '@/app/lib/resultsStorage/resultsStorageClient'
import type { CarapaceRunProgress, CarapaceRunResult } from '@/app/types/carapaceRun'
import { DEFAULT_RESULTS_VIEW, type ResultsView } from '@/app/types/resultsView'
import { EMPTY_COMBO_SET, type ComboSet } from '@/app/types/combos'
import type { SectionCut } from '@/app/lib/sectionCuts'
import type { SavedPlot } from '@/app/types/savedPlot'
import { plotNameFor, restorePlot, snapshotPlot, uniqueName } from '@/app/lib/plot/savedPlots'
import { DEFAULT_PLOT_VIEW, SERIES_COLORS, type Channel, type PlotView, type SeriesSpec } from '@/app/types/plotView'
import { RESULTS_PREF_KEYS, PLOT_PREF_KEYS, type ProjectDocument } from '@/app/lib/project/types'
import type { BaseUnits, Category, UnitPrefs } from '@/app/lib/units/units'
import { DEFAULT_NUMBER_FORMAT, type NumberFormat } from '@/app/lib/formatResult'
import type { CompileDiagnostic } from '@/app/lib/compileAnalysisSequence'
import type { ViewMode } from '@/app/lib/editor/viewSlice'
import type { DrawTemplate } from '@/app/lib/editor/properties'

export type EditDialogKind = 'move' | 'copy' | 'mirror' | 'divide' | 'mesh' | 'nodalLoad' | 'memberLoad'
export type ToolId = 'select' | 'frame' | 'quickBeam' | 'quickColumn' | 'shell' | 'studWall' | 'floor' | 'support' | 'underlay'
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
}

const IDLE_CARAPACE_RUN: CarapaceRunState = { status: 'idle', diagnostics: [], result: null, error: null, progress: null, runId: null }
let activeCarapaceCancel: (() => void) | null = null

const DEFAULT_STRAIN_PROTOCOL = [0, 0.001, -0.001, 0.002, -0.002, 0.003, -0.003, 0]
let activePreviewJob: string | null = null
const MODEL_UNDO_DEPTH = 100

export interface AppStore {
  model: Model
  modelPast: Model[]
  modelFuture: Model[]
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
  setGridlines: (gridlines: GridlineEntity[]) => void
  addGridline: (entity: Omit<GridlineEntity, 'id'>) => void
  updateGridline: (id: number, patch: Partial<Omit<GridlineEntity, 'id'>>) => void
  removeGridline: (id: number) => void
  setLevels: (levels: LevelEntity[]) => void
  addLevel: (entity: Omit<LevelEntity, 'id'>) => void
  updateLevel: (id: number, patch: Partial<Omit<LevelEntity, 'id'>>) => void
  removeLevel: (id: number) => void
  moveLevel: (id: number, direction: 'up' | 'down') => void
  /** PDF drawing sheets drawn under a level's plan (layout, like grids: not in the model or its undo history). */
  underlays: UnderlayEntity[]
  nextUnderlayId: number
  addUnderlay: (entity: Omit<UnderlayEntity, 'id'>) => void
  updateUnderlay: (id: number, patch: Partial<Omit<UnderlayEntity, 'id'>>) => void
  removeUnderlay: (id: number) => void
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
  setActivePanel: (panel: 'model' | 'analysis' | 'report') => void
  activeRightPanel: 'command' | 'results'
  setActiveRightPanel: (panel: 'command' | 'results') => void

  // Carapace run
  carapaceRun: CarapaceRunState
  runCarapace: () => Promise<void>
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
  }
  /** Pattern tags whose loads are hidden in the viewport; a pattern is shown unless listed, so new patterns appear by default. */
  hiddenLoadPatterns: number[]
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
  setComboSet: (patch: Partial<ComboSet>) => void
  combosDialogOpen: boolean
  /** The beam-column whose results along its length the member detail panel shows. */
  memberDetailId: number | null
  /** Section cuts reported in the Results panel (saved in the project, not part of the model). */
  sectionCuts: SectionCut[]
  setSectionCuts: (cuts: SectionCut[]) => void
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
  renameSavedPlot: (id: number, name: string) => void
  deleteSavedPlot: (id: number) => void

  // Model actions
  /** Display unit per category (symbol); a category without one follows the displayed length / force / time. Presentation only: not part of the model or its undo history. */
  unitPrefs: UnitPrefs
  setUnitPref: (cat: Category, sym: string | null) => void
  setUnitPrefs: (prefs: UnitPrefs) => void
  /** Significant figures for displayed results (presentation only, saved with the display prefs). */
  numberFormat: NumberFormat
  setNumberFormat: (f: Partial<NumberFormat>) => void
  /** Declares the system an unitless model's numbers are already in. Changes no value; a model that has units keeps them. */
  assignUnits: (units: BaseUnits) => void
  initModel: (ndm: 2 | 3, ndf: number, extra?: { units?: BaseUnits; unitPrefs?: UnitPrefs; writes?: ModelWrite[]; analysisCommands?: AnalysisCommand[]; gridlines?: GridlineEntity[]; levels?: LevelEntity[] }) => void
  newModel: () => void
  /** File name a saved project downloads as; an opened project keeps its own. */
  projectFileName: string
  /** Replaces the whole authored project in one update (model, analysis, layout, report, display preferences) and resets results, undo history and selections. */
  loadProject: (project: ProjectDocument, fileName?: string) => void
  writeModelEntity: (write: ModelWrite) => void
  /** Replace the model with `edit(model)` as one undo step (for edits that are not plain writes, e.g. several deletes). */
  editModel: (edit: (model: Model) => Model) => void
  /** Delete the selected elements and nodes (with what references them) as one undo step. */
  deleteSelection: () => void
  /** Apply several writes as one edit (one undo step). */
  writeModelEntities: (writes: ModelWrite[]) => void
  previewDeleteModelEntity: (kind: ModelDeletableKind, id: number) => string[]
  deleteModelEntity: (kind: ModelDeletableKind, id: number) => void
  removeModelEntityChild: (parent: 'section' | 'pattern', parentId: number, childIndex: number) => void
  modelUndo: () => void
  modelRedo: () => void

  // Analysis actions
  pushAnalysisCommand: (cmd: AnalysisCommand) => void
  insertAnalysisCommandAt: (cmd: AnalysisCommand, index: number | null) => void
  updateAnalysisCommandAt: (index: number, cmd: AnalysisCommand) => void
  toggleAnalysisCommandDisabled: (index: number) => void
  moveAnalysisCommand: (fromIndex: number, toIndex: number) => void
  deleteAnalysisCommandAt: (index: number) => void
  analysisUndo: () => void
  analysisRedo: () => void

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

function pushModelPast(past: Model[], model: Model): Model[] {
  const next = [...past, model]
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
  setGridlines: (gridlines) => set({
    gridlines,
    nextGridlineId: gridlines.reduce((max, g) => Math.max(max, g.id + 1), 1),
  }),
  addGridline: (entity) => set((s) => ({
    gridlines: [...s.gridlines, { ...entity, id: s.nextGridlineId }],
    nextGridlineId: s.nextGridlineId + 1,
  })),
  updateGridline: (id, patch) => set((s) => ({
    gridlines: s.gridlines.map((g) => (g.id === id ? { ...g, ...patch } : g)),
  })),
  removeGridline: (id) => set((s) => ({
    gridlines: s.gridlines.filter((g) => g.id !== id),
  })),
  levels: [],
  nextLevelId: 1,
  setLevels: (levels) => set({
    levels,
    nextLevelId: levels.reduce((max, l) => Math.max(max, l.id + 1), 1),
  }),
  addLevel: (entity) => set((s) => ({
    levels: [...s.levels, { ...entity, id: s.nextLevelId }],
    nextLevelId: s.nextLevelId + 1,
  })),
  updateLevel: (id, patch) => set((s) => ({
    levels: s.levels.map((l) => (l.id === id ? { ...l, ...patch } : l)),
  })),
  removeLevel: (id) => set((s) => ({
    levels: s.levels.filter((l) => l.id !== id),
  })),
  moveLevel: (id, direction) => set((s) => {
    const index = s.levels.findIndex((l) => l.id === id)
    if (index === -1) return s
    const target = direction === 'up' ? index + 1 : index - 1
    if (target < 0 || target >= s.levels.length) return s
    const next = [...s.levels]
    ;[next[index], next[target]] = [next[target], next[index]]
    return { levels: next }
  }),
  underlays: [],
  nextUnderlayId: 1,
  addUnderlay: (entity) => set((s) => ({ underlays: [...s.underlays, { ...entity, id: s.nextUnderlayId }], nextUnderlayId: s.nextUnderlayId + 1 })),
  updateUnderlay: (id, patch) => set((s) => ({ underlays: s.underlays.map((u) => (u.id === id ? { ...u, ...patch } : u)) })),
  removeUnderlay: (id) => set((s) => ({ underlays: s.underlays.filter((u) => u.id !== id) })),
  underlaysDialogOpen: false,
  setUnderlaysDialogOpen: (open) => set({ underlaysDialogOpen: open }),
  underlayPick: null,
  startUnderlayPick: (id, kind) => set((s) => {
    const u = s.underlays.find((x) => x.id === id)
    if (!u) return s
    const ndm = s.model.config?.ndm === 2 ? 2 : 3
    const index = u.level === null ? -1 : s.levels.findIndex((l) => l.id === u.level)
    if (ndm === 3 && index === -1 && u.level !== null) return { status: `${u.name} is on a deleted level: choose a level first.` }
    return {
      underlayPick: { id, kind, points: [], keepScale: false }, activeTool: 'underlay', activeRightPanel: 'command', underlaysDialogOpen: false, selectedNodeIds: [], selectedElementIds: [],
      ...(ndm === 3 ? { viewMode: { kind: 'plan', level: index } as ViewMode } : {}),
      ...(u.visible ? {} : { underlays: s.underlays.map((x) => (x.id === id ? { ...x, visible: true } : x)) }),
    }
  }),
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
  applyUnderlayPick: (distance) => set((s) => {
    const pick = s.underlayPick, u = s.underlays.find((x) => x.id === pick?.id)
    if (!pick || !u) return { underlayPick: null, activeTool: 'select' }
    const [a, b, c, d] = pick.points
    let patch: Partial<UnderlayEntity> | null = null, done = ''
    if (pick.kind === 'calibrate' && a && b && distance !== undefined) { patch = calibrated(u, a, b, distance); done = 'scale calibrated' }
    if (pick.kind === 'align' && a && b) { patch = aligned(u, a, b, c && d ? c : undefined, c && d ? d : undefined, pick.keepScale); done = c && d ? 'aligned' : 'moved' }
    if (pick.kind === 'crop' && a && b) { const crop = cropFrom(u, u.pageSize, a, b); patch = crop && { crop }; done = 'cropped' }
    if (!patch) return { status: 'The picked points coincide: pick again.', underlayPick: { ...pick, points: [] } }
    return { underlays: s.underlays.map((x) => (x.id === u.id ? { ...x, ...patch } : x)), underlayPick: null, activeTool: 'select', status: `${u.name}: ${done}.` }
  }),
  results: null,
  materialPreview: { running: false, jobId: null, points: [], error: null, panelOpen: false, protocol: [...DEFAULT_STRAIN_PROTOCOL], inputMaterial: null },
  activePanel: 'model',
  setActivePanel: (panel) => set({ activePanel: panel }),
  activeRightPanel: 'command',
  setActiveRightPanel: (panel) => set({ activeRightPanel: panel }),

  carapaceRun: IDLE_CARAPACE_RUN,
  clearCarapaceRun: () => set({ carapaceRun: IDLE_CARAPACE_RUN }),
  cancelCarapaceRun: () => activeCarapaceCancel?.(),
  clearResults: () => {
    activeCarapaceCancel?.()
    void clearAllRuns()
    set((s) => ({ carapaceRun: IDLE_CARAPACE_RUN, resultsView: { ...s.resultsView, runId: null, caseStage: null, step: 0, stepFrac: 0, playing: false } }))
  },
  runCarapace: async () => {
    const { model, analysisHistory } = get()
    set({ carapaceRun: { status: 'compiling', diagnostics: [], result: null, error: null, progress: null, runId: null } })
    const { input, diagnostics, recordedNodeTags, dofsPerNode, recorderPlans, rowLayout, nodeTags } = compileInputV1(model, analysisHistory)
    if (!input) {
      set({ carapaceRun: { status: 'error', diagnostics, result: null, error: 'Compile failed — see diagnostics.', progress: null, runId: null } })
      return
    }
    const runId = nextCarapaceRunId()
    set((s) => ({ carapaceRun: { status: 'running', diagnostics, result: null, error: null, progress: null, runId }, resultsView: { ...s.resultsView, runId: null, caseStage: null, step: 0, stepFrac: 0, playing: false } }))
    const { promise, cancel } = runCarapaceOnWorker(runId, input, recordedNodeTags, dofsPerNode, recorderPlans, rowLayout, nodeTags, {
      onProgress: (progress) => set((s) => (s.carapaceRun.runId === runId ? { carapaceRun: { ...s.carapaceRun, progress } } : {})),
    })
    activeCarapaceCancel = cancel
    try {
      const result = await promise
      set((s) => ({
        carapaceRun: { status: result.error ? 'error' : 'done', diagnostics, result, error: result.error ? JSON.stringify(result.error) : null, progress: null, runId },
        // Show the finished run at its last step on the deformed shape (or the result shown before), with the right panel on its Results tab.
        // A run with only modal stages has no steps: it opens on the first mode shape instead.
        resultsView: result.sampleCount > 0
          ? { ...s.resultsView, runId, caseStage: null, step: result.sampleCount - 1, stepFrac: 0, type: s.resultsView.type === 'none' || s.resultsView.type === 'mode' ? 'deformed' : s.resultsView.type }
          : result.modalStageCount > 0 ? { ...s.resultsView, runId, step: 0, stepFrac: 0, mode: 0, caseStage: null, type: 'mode' } : s.resultsView,
        ...(result.sampleCount > 0 || result.modalStageCount > 0 ? { activeRightPanel: 'results' as const } : {}),
      }))
    } catch (error) {
      const cancelled = error instanceof Error && error.message === 'cancelled'
      set({ carapaceRun: { status: cancelled ? 'cancelled' : 'error', diagnostics, result: null, error: cancelled ? null : String(error), progress: null, runId } })
    } finally {
      activeCarapaceCancel = null
    }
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
    const elements = additive ? union(s.selectedElementIds, sel.elements) : sel.elements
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
  selectElementFromScene: (id, additive) => set((s) => {
    if (s.nodePickMode !== 'none' || s.activeTool !== 'select') return s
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
  },
  hiddenLoadPatterns: [],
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
  setComboSet: (patch) => set((s) => ({ comboSet: { ...s.comboSet, ...patch } })),
  combosDialogOpen: false,
  memberDetailId: null,
  sectionCuts: [],
  setSectionCuts: (sectionCuts) => set({ sectionCuts }),
  setMemberDetailId: (id) => set({ memberDetailId: id }),
  setCombosDialogOpen: (open) => set({ combosDialogOpen: open }),
  activeSavedPlotId: null,
  savePlot: (name) => set((s) => {
    if (!s.plotView.series.length) return s
    const config = snapshotPlot(s.plotView)
    const id = s.nextSavedPlotId
    const entry: SavedPlot = { kind: 'plot', id, name: uniqueName(name?.trim() || plotNameFor(config), s.savedPlots), config }
    return { savedPlots: [...s.savedPlots, entry], nextSavedPlotId: id + 1, activeSavedPlotId: id }
  }),
  updateSavedPlot: (id) => set((s) => (s.plotView.series.length && s.savedPlots.some((p) => p.id === id)
    ? { savedPlots: s.savedPlots.map((p) => (p.id === id ? { ...p, config: snapshotPlot(s.plotView) } : p)), activeSavedPlotId: id }
    : s)),
  applySavedPlot: (id) => set((s) => {
    const entry = s.savedPlots.find((p) => p.id === id)
    return entry ? { plotView: { ...s.plotView, ...restorePlot(entry.config) }, activeSavedPlotId: id } : s
  }),
  renameSavedPlot: (id, name) => set((s) => (name.trim() ? { savedPlots: s.savedPlots.map((p) => (p.id === id ? { ...p, name: uniqueName(name.trim(), s.savedPlots, id) } : p)) } : s)),
  deleteSavedPlot: (id) => set((s) => ({ savedPlots: s.savedPlots.filter((p) => p.id !== id), activeSavedPlotId: s.activeSavedPlotId === id ? null : s.activeSavedPlotId })),

  initModel: (ndm, ndf, extra) => set(() => {
    void clearAllRuns()
    let model = emptyModel()
    model = { ...model, config: { ndm, ndf, ...(extra?.units ? { units: extra.units } : {}) } }
    model = applyModelWrites(model, extra?.writes ?? [])
    const analysisCommands = extra?.analysisCommands ?? []
    const gridlines = extra?.gridlines ?? []
    const levels = extra?.levels ?? []
    return {
      model,
      unitPrefs: extra?.unitPrefs ?? {},
      modelPast: [],
      modelFuture: [],
      analysisHistory: { commands: analysisCommands, cursor: analysisCommands.length - 1 },
      gridlines,
      nextGridlineId: gridlines.reduce((max, g) => Math.max(max, g.id + 1), 1),
      levels,
      nextLevelId: levels.reduce((max, l) => Math.max(max, l.id + 1), 1),
      underlays: [], nextUnderlayId: 1,
      selectedModelEntity: null, selectedNodeIds: [], selectedElementIds: [], viewMode: { kind: '3d' }, isolated: null, activeTool: 'select', underlayPick: null, drawTemplate: null, shellTemplate: null, wallTemplate: null, floorTemplate: null,
      selectedAnalysisIndex: null,
      analysisInsertionIndex: null,
      resultsView: DEFAULT_RESULTS_VIEW,
      plotView: DEFAULT_PLOT_VIEW,
      savedPlots: [],
      nextSavedPlotId: 1,
      activeSavedPlotId: null,
      comboSet: EMPTY_COMBO_SET, sectionCuts: [],
    }
  }),

  unitPrefs: {},
  setUnitPref: (cat, sym) => set((s) => {
    const { [cat]: _drop, ...rest } = s.unitPrefs
    void _drop
    return { unitPrefs: sym ? { ...rest, [cat]: sym } : rest }
  }),
  setUnitPrefs: (unitPrefs) => set({ unitPrefs }),
  numberFormat: DEFAULT_NUMBER_FORMAT,
  setNumberFormat: (f) => set((s) => ({ numberFormat: { ...s.numberFormat, ...f } })),
  assignUnits: (units) => set((s) => (s.model.config && !s.model.config.units ? { model: { ...s.model, config: { ...s.model.config, units } } } : s)),

  projectFileName: 'model.py',
  loadProject: (project, fileName) => {
    void clearAllRuns()
    const keep = <T extends object>(from: Partial<T>, keys: readonly (keyof T)[]) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]])) as Partial<T>
    set((s) => ({
      model: project.model, modelPast: [], modelFuture: [],
      analysisHistory: { commands: project.analysis.commands, cursor: project.analysis.commands.length - 1 },
      gridlines: project.gridlines, nextGridlineId: project.nextGridlineId, levels: project.levels, nextLevelId: project.nextLevelId,
      underlays: project.underlays, nextUnderlayId: project.nextUnderlayId,
      savedPlots: project.savedPlots, nextSavedPlotId: project.nextSavedPlotId, activeSavedPlotId: project.activeSavedPlotId, comboSet: project.comboSet ?? EMPTY_COMBO_SET, sectionCuts: project.sectionCuts ?? [],
      viewSettings: { ...s.viewSettings, ...Object.fromEntries(Object.entries(project.display.viewSettings).filter(([k]) => k in s.viewSettings)) },
      unitPrefs: project.display.unitPrefs, numberFormat: project.display.numberFormat,
      hiddenLoadPatterns: project.display.hiddenLoadPatterns,
      resultsView: { ...DEFAULT_RESULTS_VIEW, ...keep<ResultsView>(project.display.resultsView, RESULTS_PREF_KEYS) },
      plotView: { ...DEFAULT_PLOT_VIEW, ...keep<PlotView>(project.display.plotView, PLOT_PREF_KEYS) },
      selectedModelEntity: null, selectedAnalysisIndex: null, analysisInsertionIndex: null, selectedNodeIds: [], selectedElementIds: [], viewMode: { kind: '3d' }, isolated: null, activeTool: 'select', underlayPick: null, drawTemplate: null, shellTemplate: null, wallTemplate: null, floorTemplate: null, nodePickMode: 'none', pendingNodePick: null,
      results: null, projectFileName: fileName ?? s.projectFileName,
    }))
  },

  newModel: () => {
    void clearAllRuns()
    set({
      model: emptyModel(),
      modelPast: [],
      modelFuture: [],
      unitPrefs: {}, numberFormat: DEFAULT_NUMBER_FORMAT,
      analysisHistory: emptyAnalysisHistory(),
      gridlines: [],
      nextGridlineId: 1,
      levels: [],
      nextLevelId: 1,
      underlays: [], nextUnderlayId: 1,
      selectedModelEntity: null,
      selectedAnalysisIndex: null,
      analysisInsertionIndex: null,
      selectedNodeIds: [], selectedElementIds: [], viewMode: { kind: '3d' }, isolated: null, activeTool: 'select', underlayPick: null, drawTemplate: null, shellTemplate: null, wallTemplate: null, floorTemplate: null,
      nodePickMode: 'none',
      pendingNodePick: null,
      results: null,
      resultsView: DEFAULT_RESULTS_VIEW,
      plotView: DEFAULT_PLOT_VIEW,
      savedPlots: [],
      nextSavedPlotId: 1,
      activeSavedPlotId: null,
      comboSet: EMPTY_COMBO_SET, sectionCuts: [],
      projectFileName: 'model.py',
    })
  },

  writeModelEntity: (write) => set((s) => ({
    model: applyModelWrite(s.model, write),
    modelPast: pushModelPast(s.modelPast, s.model),
    modelFuture: [],
  })),
  editModel: (edit) => set((s) => { const model = edit(s.model); return model === s.model ? s : { model, modelPast: pushModelPast(s.modelPast, s.model), modelFuture: [] } }),
  deleteSelection: () => set((s) => {
    if (s.selectedNodeIds.length + s.selectedElementIds.length === 0) return s
    let model = s.model
    for (const id of s.selectedElementIds) if (model.elements.has(id)) model = deleteEntity(model, 'element', id)
    for (const id of s.selectedNodeIds) if (model.nodes.has(id)) model = deleteEntity(model, 'node', id)
    const kind = s.selectedModelEntity?.kind
    return { model, modelPast: pushModelPast(s.modelPast, s.model), modelFuture: [], selectedNodeIds: [], selectedElementIds: [], ...(kind === 'node' || kind === 'element' ? { selectedModelEntity: null } : {}) }
  }),
  writeModelEntities: (writes) => set((s) => (writes.length === 0 ? s : {
    model: applyModelWrites(s.model, writes),
    modelPast: pushModelPast(s.modelPast, s.model),
    modelFuture: [],
  })),

  previewDeleteModelEntity: (kind, id) => previewDeleteEntity(get().model, kind, id),

  deleteModelEntity: (kind, id) => set((s) => ({
    model: deleteEntity(s.model, kind, id),
    modelPast: pushModelPast(s.modelPast, s.model),
    modelFuture: [],
    selectedModelEntity: s.selectedModelEntity?.kind === kind && s.selectedModelEntity.id === id ? null : s.selectedModelEntity,
    ...(kind === 'node' ? { selectedNodeIds: s.selectedNodeIds.filter((x) => x !== id) } : kind === 'element' ? { selectedElementIds: s.selectedElementIds.filter((x) => x !== id) } : {}),
  })),

  removeModelEntityChild: (parent, parentId, childIndex) => set((s) => ({
    model: removeModelChild(s.model, parent, parentId, childIndex),
    modelPast: pushModelPast(s.modelPast, s.model),
    modelFuture: [],
  })),

  modelUndo: () => set((s) => {
    if (s.modelPast.length === 0) return s
    const previous = s.modelPast[s.modelPast.length - 1]
    return {
      model: previous,
      modelPast: s.modelPast.slice(0, -1),
      modelFuture: [s.model, ...s.modelFuture],
    }
  }),

  modelRedo: () => set((s) => {
    if (s.modelFuture.length === 0) return s
    const [next, ...rest] = s.modelFuture
    return {
      model: next,
      modelPast: pushModelPast(s.modelPast, s.model),
      modelFuture: rest,
    }
  }),

  pushAnalysisCommand: (cmd) => set((s) => {
    const trimmed = s.analysisHistory.commands.slice(0, s.analysisHistory.cursor + 1)
    trimmed.push(cmd)
    return { analysisHistory: { commands: trimmed, cursor: trimmed.length - 1 }, selectedAnalysisIndex: null, analysisInsertionIndex: null }
  }),

  insertAnalysisCommandAt: (cmd, index) => set((s) => {
    const active = s.analysisHistory.commands.slice(0, s.analysisHistory.cursor + 1)
    const at = Math.max(0, Math.min(active.length, index ?? active.length))
    const commands = [...active.slice(0, at), cmd, ...active.slice(at)]
    return {
      analysisHistory: { commands, cursor: s.analysisHistory.cursor + 1 },
      selectedAnalysisIndex: null,
      analysisInsertionIndex: at + 1,
    }
  }),

  updateAnalysisCommandAt: (index, cmd) => set((s) => {
    if (index < 0 || index >= s.analysisHistory.commands.length) return s
    const commands = [...s.analysisHistory.commands]
    // Editing a command's parameters must not silently re-enable it.
    commands[index] = commands[index].disabled && cmd.disabled === undefined ? { ...cmd, disabled: true } : cmd
    return { analysisHistory: { ...s.analysisHistory, commands } }
  }),

  toggleAnalysisCommandDisabled: (index) => set((s) => {
    const old = s.analysisHistory.commands[index]
    if (!old) return s
    const commands = [...s.analysisHistory.commands]
    commands[index] = { ...old, disabled: old.disabled ? undefined : true }
    return { analysisHistory: { ...s.analysisHistory, commands } }
  }),

  moveAnalysisCommand: (fromIndex, toIndex) => set((s) => {
    if (fromIndex === toIndex) return s
    const { commands } = s.analysisHistory
    if (fromIndex < 0 || fromIndex >= commands.length) return s
    const to = Math.max(0, Math.min(commands.length, toIndex))
    const next = [...commands]
    const [item] = next.splice(fromIndex, 1)
    const insertAt = to > fromIndex ? to - 1 : to
    next.splice(insertAt, 0, item)

    let cursor = s.analysisHistory.cursor
    if (fromIndex <= cursor && insertAt > cursor) cursor -= 1
    else if (fromIndex > cursor && insertAt <= cursor) cursor += 1

    const remapIndex = (idx: number | null) => {
      if (idx === null) return null
      if (idx === fromIndex) return insertAt
      if (fromIndex < idx && idx < to) return idx - 1
      if (to <= idx && idx < fromIndex) return idx + 1
      return idx
    }

    return {
      analysisHistory: { commands: next, cursor },
      selectedAnalysisIndex: remapIndex(s.selectedAnalysisIndex),
      analysisInsertionIndex: to,
    }
  }),

  deleteAnalysisCommandAt: (index) => set((s) => {
    const { commands, cursor } = s.analysisHistory
    if (index < 0 || index >= commands.length) return s
    const next = commands.filter((_, i) => i !== index)
    const nextCursor = index <= cursor ? Math.max(-1, cursor - 1) : cursor
    return {
      analysisHistory: { commands: next, cursor: Math.min(nextCursor, next.length - 1) },
      selectedAnalysisIndex: null,
      analysisInsertionIndex: null,
    }
  }),

  analysisUndo: () => set((s) => ({ analysisHistory: { ...s.analysisHistory, cursor: Math.max(-1, s.analysisHistory.cursor - 1) } })),
  analysisRedo: () => set((s) => ({ analysisHistory: { ...s.analysisHistory, cursor: Math.min(s.analysisHistory.commands.length - 1, s.analysisHistory.cursor + 1) } })),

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
  setActiveTool: (activeTool) => set((s) => ({ activeTool, ...(activeTool !== 'select' ? { activeRightPanel: 'command' as const } : {}), ...(activeTool !== 'underlay' ? { underlayPick: null } : {}), ...(activeTool !== 'select' ? { selectedNodeIds: [], selectedElementIds: [], ...followSelection(s, [], []) } : {}) })),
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

// Remember the selection before each change, so "Previous selection" can bring it back (an empty one isn't worth remembering).
useAppStore.subscribe((s, prev) => {
  if (s.selectedNodeIds === prev.selectedNodeIds && s.selectedElementIds === prev.selectedElementIds) return
  if (prev.selectedNodeIds.length + prev.selectedElementIds.length === 0) return
  useAppStore.setState({ previousSelection: { nodes: prev.selectedNodeIds, elements: prev.selectedElementIds } })
})

// Stored results describe the model and analysis sequence they were run on, and runs aren't hashed
// (see `runMetadataFor`), so any edit to either makes them stale: drop them rather than show a
// shape that no longer matches. Display preferences (type, scales, toggles) are kept.
useAppStore.subscribe((s, prev) => {
  if (s.model === prev.model && s.analysisHistory === prev.analysisHistory) return
  if (s.carapaceRun.status === 'running' || s.carapaceRun.status === 'compiling') s.cancelCarapaceRun()
  if (s.carapaceRun.status === 'idle' && s.resultsView.runId === null) return
  void clearAllRuns()
  useAppStore.setState({
    carapaceRun: s.carapaceRun.status === 'done' ? IDLE_CARAPACE_RUN : s.carapaceRun,
    resultsView: { ...s.resultsView, runId: null, caseStage: null, step: 0, stepFrac: 0, playing: false },
  })
})
