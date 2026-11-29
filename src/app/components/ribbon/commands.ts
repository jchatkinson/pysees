import type { LucideIcon } from 'lucide-react'
import {
  Undo2, Redo2, SquareDashedMousePointer, SquareDashed, Grid3x3, Ruler, ZoomIn, ZoomOut, Maximize2, CircleDot, Minus, Anchor, ArrowDown, ArrowDownToLine, Hash, Tag, Tags,
  Grid2x2, Layers, Rows3, Box, LayoutGrid, Building2, Square, ChevronUp, ChevronDown, Ghost, CircleOff, Spline, MoveHorizontal, Activity, RotateCw, Waves, Palette,
  ChartLine, Sigma, Trash2, Layers3, Cuboid, SquareStack, Focus, Eye, Command, Move, Copy, FlipHorizontal2, Scissors, Merge, ArrowDownToDot, ArrowDownWideNarrow, MousePointer2, PenLine, GripHorizontal, Columns2, BrickWall, FileImage, Image, Plane, Columns3, Barcode, Frame, PaintBucket, Play, Eraser, ListPlus, ChartSpline, FlipVertical2, History, ScanLine, Grid2x2Plus } from 'lucide-react'
import { useAppStore, type AppStore } from '@/app/store/useAppStore'
import { stepView, validViewMode } from '@/app/lib/editor/viewCamera'
import type { ViewMode } from '@/app/lib/editor/viewSlice'
import type { ResultType } from '@/app/types/resultsView'
import type { WallResultsMode } from '@/app/lib/studWallPierForces'
import { isShell } from '@/app/lib/commands/tables'
import type { EditDialogKind, ToolId } from '@/app/store/useAppStore'
import { mergeNodes } from '@/app/lib/editor/edit'
import { elementsInView, invertSelection } from '@/app/lib/editor/selectBy'

/**
 * Every toolbar command in one table: the ribbon and the hotkeys read from here, so a command is defined once.
 * `run` and the predicates take the store state; `hotkey` is `mod+key` style (`mod` = Ctrl, or Cmd on macOS).
 */
export interface RibbonCommand {
  id: string
  label: string
  icon: LucideIcon
  /** Longer text for the tooltip; defaults to `label`. */
  tip?: string
  hotkey?: string[]
  /** Present for on/off commands (drawn as toggles). */
  isActive?: (s: AppStore) => boolean
  enabled?: (s: AppStore) => boolean
  /** Hidden (not just disabled) when false, e.g. 3D-only result types in a 2D model. */
  visible?: (s: AppStore) => boolean
  run: (s: AppStore) => void
}

type ViewKey = keyof AppStore['viewSettings']
const viewToggle = (key: ViewKey, label: string, icon: LucideIcon, tip?: string): RibbonCommand => ({
  id: key, label, icon, tip,
  isActive: (s) => s.viewSettings[key],
  run: (s) => s.setViewSetting(key, !s.viewSettings[key]),
})

const modelUndoable = (s: AppStore) => s.activePanel === 'model'
const hasModel = (s: AppStore) => !!s.model.config
const ndmOf = (s: AppStore): 2 | 3 => (s.model.config?.ndm === 2 ? 2 : 3)
/** The view actually shown (a stale level or grid falls back to 3D). */
export const currentView = (s: AppStore): ViewMode => validViewMode(s.viewMode, s.levels, s.gridlines, ndmOf(s))
const step = (s: AppStore, delta: 1 | -1) => stepView(currentView(s), s.levels, s.gridlines, delta)

const hasRun = (s: AppStore) => s.resultsView.runId !== null
const resultType = (type: ResultType, label: string, icon: LucideIcon, tip: string, extra: Partial<RibbonCommand> = {}): RibbonCommand => ({
  id: `result.${type}`, label, icon, tip,
  isActive: (s) => hasRun(s) && s.resultsView.type === type,
  enabled: (s) => hasRun(s),
  run: (s) => s.setResultsView({ type }),
  ...extra,
})
const only3d = (s: AppStore) => ndmOf(s) === 3
const hasStudWalls = (s: AppStore) => [...s.model.elements.values()].some((e) => e.eleType === 'studWall')
/** How stud walls draw in the N, V and M views. */
const wallResults = (mode: WallResultsMode, label: string, icon: LucideIcon, tip: string): RibbonCommand => ({
  id: `wallResults.${mode}`, label, icon, tip, visible: hasStudWalls,
  isActive: (s) => s.resultsView.wallResults === mode,
  enabled: (s) => hasRun(s) && ['axial', 'shear', 'moment', 'shearZ', 'momentY'].includes(s.resultsView.type),
  run: (s) => s.setResultsView({ wallResults: mode }),
})

/** Quick beams need a plan, a grid elevation or a 2D model; quick columns the same but a plan above the base. */
const quickOk = (s: AppStore, tool: 'quickBeam' | 'quickColumn') => {
  if (!hasModel(s) || s.gridlines.length === 0) return false
  const m = currentView(s)
  if (ndmOf(s) === 2) return true
  if (m.kind === 'plan') return tool === 'quickBeam' || m.level >= 0
  return m.kind === 'elevation' && m.gridId !== null
}
const hasSelection = (s: AppStore) => hasModel(s) && s.selectedNodeIds.length + s.selectedElementIds.length > 0
const dialog = (kind: EditDialogKind, label: string, icon: LucideIcon, tip: string, enabled: (s: AppStore) => boolean): RibbonCommand => ({ id: `dialog.${kind}`, label, icon, tip, enabled, run: (s) => s.setEditDialog(kind) })
const tool = (id: ToolId, label: string, icon: LucideIcon, tip: string, enabled: (s: AppStore) => boolean = hasModel): RibbonCommand => ({
  id: `tool.${id}`, label, icon, tip, enabled, isActive: (s) => s.activeTool === id,
  run: (s) => s.setActiveTool(s.activeTool === id && id !== 'select' ? 'select' : id),
})

export const COMMANDS = {
  undo: { id: 'undo', label: 'Undo', icon: Undo2, hotkey: ['mod+z'], enabled: (s) => (modelUndoable(s) ? s.modelPast.length > 0 : s.analysisHistory.cursor > -1), run: (s) => (modelUndoable(s) ? s.modelUndo() : s.analysisUndo()) },
  redo: { id: 'redo', label: 'Redo', icon: Redo2, hotkey: ['mod+y', 'mod+shift+z'], enabled: (s) => (modelUndoable(s) ? s.modelFuture.length > 0 : s.analysisHistory.cursor < s.analysisHistory.commands.length - 1), run: (s) => (modelUndoable(s) ? s.modelRedo() : s.analysisRedo()) },
  selectAll: { id: 'selectAll', label: 'Select all', icon: SquareDashedMousePointer, tip: 'Select every node and element', hotkey: ['mod+a'], enabled: (s) => hasModel(s) && s.nodePickMode === 'none', run: (s) => s.selectAll() },
  deleteSelection: { id: 'deleteSelection', label: 'Delete', icon: Trash2, tip: 'Delete the selected nodes and elements', hotkey: ['delete'], enabled: (s) => s.activePanel === 'model' && s.activeTool === 'select' && s.nodePickMode === 'none' && s.selectedNodeIds.length + s.selectedElementIds.length > 0, run: (s) => s.deleteSelection() },
  selectInvert: { id: 'selectInvert', label: 'Invert', icon: FlipVertical2, tip: 'Select everything not selected', enabled: (s) => hasModel(s) && s.nodePickMode === 'none', run: (s) => { const inv = invertSelection(s.model, s.selectedNodeIds, s.selectedElementIds); s.setSceneSelection(inv) } },
  selectPrevious: { id: 'selectPrevious', label: 'Previous', icon: History, tip: 'Bring back the selection before the last change', enabled: (s) => s.previousSelection !== null && s.nodePickMode === 'none', run: (s) => { if (s.previousSelection) s.setSceneSelection({ nodes: s.previousSelection.nodes.filter((id) => s.model.nodes.has(id)), elements: s.previousSelection.elements.filter((id) => s.model.elements.has(id)) }) } },
  selectInView: {
    id: 'selectInView', label: 'In view', icon: ScanLine, tip: 'Select everything in the current plan (the story) or elevation', enabled: (s) => currentView(s).kind !== '3d' && s.nodePickMode === 'none',
    run: (s) => { const v = elementsInView(s.model, currentView(s), s.levels, s.gridlines); if (v) s.setSceneSelection(v) },
  },
  isolate: { id: 'isolate', label: 'Isolate', icon: Focus, tip: 'Show only the selected objects', enabled: (s) => s.isolated !== null || hasSelection(s), isActive: (s) => s.isolated !== null, run: (s) => { if (s.isolated) s.setIsolated(null); else { s.setIsolated({ nodes: [...s.selectedNodeIds], elements: [...s.selectedElementIds] }); s.requestViewportAction('fit') } } },
  showAll: { id: 'showAll', label: 'Show all', icon: Eye, tip: 'Show every object again', enabled: (s) => s.isolated !== null, run: (s) => s.setIsolated(null) },
  palette: { id: 'palette', label: 'Commands', icon: Command, tip: 'Search all commands', hotkey: ['mod+k'], run: (s) => s.setPaletteOpen(true) },
  clearSelection: { id: 'clearSelection', label: 'Clear', icon: SquareDashed, tip: 'Clear the selection', hotkey: ['escape'], enabled: (s) => s.selectedNodeIds.length + s.selectedElementIds.length > 0, run: (s) => s.clearSceneSelection() },
  underlays: { id: 'underlays', label: 'Underlays', icon: FileImage, tip: 'PDF drawing sheets under a story plan', enabled: hasModel, run: (s) => s.setUnderlaysDialogOpen(true) },
  gridsLevels: { id: 'gridsLevels', label: 'Grids & levels', icon: Grid3x3, tip: 'Edit grid lines and story levels', run: (s) => s.setGridlinesDialogOpen(true) },
  units: { id: 'units', label: 'Units', icon: Ruler, tip: 'Model and display units', enabled: hasModel, run: (s) => s.setUnitsDialogOpen(true) },

  editMove: dialog('move', 'Move', Move, 'Move the selection by an offset', hasSelection),
  editCopy: dialog('copy', 'Copy', Copy, 'Copy or replicate the selection by an offset', hasSelection),
  editMirror: dialog('mirror', 'Mirror', FlipHorizontal2, 'Mirror a copy of the selection across a plane', hasSelection),
  editDivide: dialog('divide', 'Divide', Scissors, 'Split the selected members into equal parts', (s) => s.selectedElementIds.length > 0),
  editMesh: dialog('mesh', 'Mesh', Grid2x2Plus, 'Mesh the selected shells: n × n or to a target size, quads or triangles, optionally connected to members crossing them', (s) => s.selectedElementIds.some((id) => isShell(s.model.elements.get(id)?.eleType ?? ''))),
  editMerge: {
    id: 'editMerge', label: 'Merge', icon: Merge, tip: 'Merge coincident nodes (in the selection, or the whole model when nothing is selected)', enabled: hasModel,
    run: (s) => {
      const r = mergeNodes(s.model, s.selectedNodeIds.length + s.selectedElementIds.length ? [...new Set([...s.selectedNodeIds, ...s.selectedElementIds.flatMap((id) => s.model.elements.get(id)?.nodes ?? [])])] : undefined)
      if (r.merged) s.editModel(() => r.model)
      s.setStatus(r.merged ? `Merged ${r.merged} coincident node${r.merged === 1 ? '' : 's'}.` : 'No coincident nodes to merge.')
    },
  },
  assignNodalLoad: dialog('nodalLoad', 'Nodal', ArrowDownToDot, 'Add a nodal load to the selected nodes', (s) => s.selectedNodeIds.length > 0),
  assignMemberLoad: dialog('memberLoad', 'Member', ArrowDownWideNarrow, 'Add a uniform load to the selected members', (s) => s.selectedElementIds.length > 0),
  toolSelect: tool('select', 'Select', MousePointer2, 'Select objects (Esc)'),
  toolFrame: tool('frame', 'Frame', PenLine, 'Draw members point to point; right-click or Esc ends the chain, Shift locks to an axis'),
  toolBeam: tool('quickBeam', 'Beams', GripHorizontal, 'Quick beams: click a grid bay (plan or elevation)', (s) => quickOk(s, 'quickBeam')),
  toolColumn: tool('quickColumn', 'Columns', Columns2, 'Quick columns: click a grid intersection (plan) or a bay (elevation)', (s) => quickOk(s, 'quickColumn')),
  drawAllStories: { id: 'drawAllStories', label: 'All stories', icon: Layers3, tip: 'Draw on every story at once (plan views)', visible: only3d, isActive: (s) => s.drawAllStories, run: (s) => s.setDrawAllStories(!s.drawAllStories) },
  toolShell: tool('shell', 'Shells', SquareStack, 'Shells: click a grid cell in a plan (floor) or a panel in an elevation (wall)', (s) => only3d(s) && s.gridlines.length > 0 && (currentView(s).kind === 'plan' || (currentView(s).kind === 'elevation' && (currentView(s) as { gridId: number | null }).gridId !== null))),
  toolStudWall: tool('studWall', 'Stud wall', BrickWall, 'Stud walls (Carapace-only): click points in a plan; each wall spans the story below', (s) => only3d(s) && currentView(s).kind === 'plan' && (currentView(s) as { level: number }).level >= 0),
  toolFloor: tool('floor', 'Joist floor', Rows3, 'Joist floors (Carapace-only): click the outline in a plan; joists carry gravity one way to the stud walls under them', (s) => only3d(s) && currentView(s).kind === 'plan' && (currentView(s) as { level: number }).level >= 0),
  toolSupport: tool('support', 'Support', Anchor, 'Assign a support to the clicked node'),
  view3d: { id: 'view3d', label: '3D', icon: Box, tip: '3D view', isActive: (s) => currentView(s).kind === '3d', run: (s) => s.setViewMode({ kind: '3d' }) },
  viewPlan: {
    id: 'viewPlan', label: 'Plan', icon: LayoutGrid, tip: 'Story plan (top story first)', visible: only3d,
    isActive: (s) => currentView(s).kind === 'plan',
    run: (s) => { if (currentView(s).kind !== 'plan') s.setViewMode({ kind: 'plan', level: s.levels.length - 1 }) },
  },
  viewElevation: {
    id: 'viewElevation', label: 'Elevation', icon: Building2, tip: 'Elevation on a grid line',
    isActive: (s) => currentView(s).kind === 'elevation',
    run: (s) => { if (currentView(s).kind !== 'elevation') s.setViewMode({ kind: 'elevation', gridId: ndmOf(s) === 3 ? s.gridlines[0]?.id ?? null : null }) },
  },
  orthographic: { id: 'orthographic', label: 'Ortho', icon: Square, tip: 'Orthographic 3D view', isActive: (s) => s.orthographic, enabled: (s) => currentView(s).kind === '3d', run: (s) => s.setOrthographic(!s.orthographic) },
  fly: { id: 'fly', label: 'Fly', icon: Plane, tip: 'Fly the camera: W A S D to move, Q / E down and up, right-drag to look, wheel forward and back, Shift faster, Alt slower, Esc to stop', hotkey: ['shift+f'], isActive: (s) => s.flyMode, enabled: (s) => currentView(s).kind === '3d' && !s.orthographic, run: (s) => s.setFlyMode(!s.flyMode) },
  viewNext: { id: 'viewNext', label: 'Up / next', icon: ChevronUp, tip: 'Story above, or the next grid', hotkey: ['pageup'], enabled: (s) => step(s, 1) !== null, run: (s) => { const m = step(s, 1); if (m) s.setViewMode(m) } },
  viewPrev: { id: 'viewPrev', label: 'Down / prev', icon: ChevronDown, tip: 'Story below, or the previous grid', hotkey: ['pagedown'], enabled: (s) => step(s, -1) !== null, run: (s) => { const m = step(s, -1); if (m) s.setViewMode(m) } },
  showStoryAbove: { ...viewToggle('showStoryAbove', 'Above', Ghost, 'Show the story above a plan as dashed outlines'), visible: only3d },

  zoomIn: { id: 'zoomIn', label: 'Zoom in', icon: ZoomIn, run: (s) => s.requestViewportAction('zoomIn') },
  zoomOut: { id: 'zoomOut', label: 'Zoom out', icon: ZoomOut, run: (s) => s.requestViewportAction('zoomOut') },
  fit: { id: 'fit', label: 'Fit', icon: Maximize2, tip: 'Zoom to fit the view', hotkey: ['f'], run: (s) => s.requestViewportAction('fit') },
  showExtruded: viewToggle('extruded', 'Extrude', Cuboid, 'Extruded view: members at their section shape, shells at their thickness'),
  showNodes: viewToggle('showNodes', 'Nodes', CircleDot),
  showElements: viewToggle('showElements', 'Elements', Minus),
  showSupports: viewToggle('showSupports', 'Supports', Anchor),
  showNodalLoads: viewToggle('showNodalLoads', 'Nodal', ArrowDown, 'Nodal loads'),
  showElementLoads: viewToggle('showElementLoads', 'Element', ArrowDownToLine, 'Element loads'),
  showLoadValues: viewToggle('showLoadValues', 'Values', Hash, 'Load values'),
  showNodeIds: viewToggle('showNodeIds', 'Node IDs', Tag),
  showElementIds: viewToggle('showElementIds', 'Element IDs', Tags),
  showGrid: viewToggle('showGrid', 'Ground', Grid2x2, 'Ground grid'),
  showGridlines: viewToggle('showGridlines', 'Grids', Rows3, 'Grid lines'),
  showLevels: viewToggle('showLevels', 'Levels', Layers, 'Story levels'),
  showUnderlays: viewToggle('showUnderlays', 'Sheets', Image, 'PDF underlays in their level\'s plan'),
  showUnderlays3D: { ...viewToggle('showUnderlays3D', 'Sheets 3D', FileImage, 'PDF underlays in the 3D view too'), visible: only3d },

  runAnalysis: {
    id: 'runAnalysis', label: 'Run', icon: Play, tip: 'Run the analysis in Carapace (again while running: cancel)', hotkey: ['f5'],
    isActive: (s) => s.carapaceRun.status === 'compiling' || s.carapaceRun.status === 'running',
    enabled: (s) => s.carapaceRun.status === 'compiling' || s.carapaceRun.status === 'running' || s.analysisHistory.commands.length > 0,
    run: (s) => { if (s.carapaceRun.status === 'compiling' || s.carapaceRun.status === 'running') s.cancelCarapaceRun(); else void s.runCarapace() },
  },
  combos: { id: 'combos', label: 'Combos', icon: ListPlus, tip: 'Load combinations and envelopes of the static cases', enabled: hasModel, run: (s) => s.setCombosDialogOpen(true) },
  clearResults: { id: 'clearResults', label: 'Clear', icon: Eraser, tip: 'Delete the stored results', enabled: (s) => hasRun(s) || s.carapaceRun.status !== 'idle', run: (s) => s.clearResults() },
  resultNone: resultType('none', 'None', CircleOff, 'Show no results'),
  resultDeformed: resultType('deformed', 'Deformed', Spline, 'Deformed shape'),
  resultAxial: resultType('axial', 'N', MoveHorizontal, 'Axial force'),
  resultShear: resultType('shear', 'V', Activity, 'Shear force (Vy in 3D)'),
  resultShearZ: resultType('shearZ', 'Vz', Activity, 'Shear force Vz', { visible: only3d }),
  resultMoment: resultType('moment', 'M', Sigma, 'Bending moment (Mz in 3D)'),
  resultMomentY: resultType('momentY', 'My', Sigma, 'Bending moment My', { visible: only3d }),
  resultTorsion: resultType('torsion', 'T', RotateCw, 'Torsion', { visible: only3d }),
  resultContour: resultType('contour', 'Contour', Palette, 'Shell stress resultants', { visible: (s) => only3d(s) && [...s.model.elements.values()].some((e) => isShell(e.eleType)) }),
  resultMode: resultType('mode', 'Modes', Waves, 'Mode shapes (modal case)'),
  resultReactions: { id: 'resultReactions', label: 'Reactions', icon: Anchor, tip: 'Support reactions at the current step', isActive: (s) => s.resultsView.showReactions, enabled: (s) => hasRun(s), run: (s) => s.setResultsView({ showReactions: !s.resultsView.showReactions }) },
  resultValues: { id: 'resultValues', label: 'Values', icon: Hash, tip: 'Value labels on results', isActive: (s) => s.resultsView.showValues, enabled: hasRun, run: (s) => s.setResultsView({ showValues: !s.resultsView.showValues }) },
  resultUndeformed: { id: 'resultUndeformed', label: 'Undeformed', icon: Frame, tip: 'Undeformed wireframe under the deformed shape', isActive: (s) => s.resultsView.showUndeformed, enabled: hasRun, run: (s) => s.setResultsView({ showUndeformed: !s.resultsView.showUndeformed }) },
  resultFill: { id: 'resultFill', label: 'Fill', icon: PaintBucket, tip: 'Fill force diagrams', isActive: (s) => s.resultsView.fillDiagrams, enabled: hasRun, run: (s) => s.setResultsView({ fillDiagrams: !s.resultsView.fillDiagrams }) },
  wallWhole: wallResults('wall', 'Wall', Square, 'Stud walls as piers: P, V, M of the whole wall at its centroid'),
  wallSegments: wallResults('piers', 'Segments', Columns3, 'Stud walls as piers: each full-height segment between openings'),
  wallMembers: wallResults('members', 'Members', Barcode, 'Stud-wall framing: stud, post, jack and cripple forces in N; headers in Vz and My, like level beams'),
  memberDetail: {
    id: 'memberDetail', label: 'Member', icon: ChartSpline, tip: 'N, V, M and deflection along the selected beam-column, with a station cursor', isActive: (s) => s.memberDetailId !== null,
    enabled: (s) => s.memberDetailId !== null || (hasRun(s) && s.selectedElementIds.length === 1),
    run: (s) => s.setMemberDetailId(s.memberDetailId !== null ? null : s.selectedElementIds[0] ?? null),
  },
  resultPlot: { id: 'resultPlot', label: 'Plot', icon: ChartLine, tip: 'Plot results', isActive: (s) => s.plotView.open, enabled: hasRun, run: (s) => s.setPlotView({ open: !s.plotView.open }) },
} satisfies Record<string, RibbonCommand>

export type CommandId = keyof typeof COMMANDS

/** A group is a row of commands, or a custom control (see `Ribbon.tsx`) for things a button can't express (pickers, playback). */
export interface RibbonGroupDef { label: string; commands?: CommandId[]; custom?: 'stories' | 'loadPatterns' | 'playback' | 'file' | 'case' | 'selectBy' }
export interface RibbonTabDef { id: string; label: string; groups: RibbonGroupDef[] }

export const RIBBON_TABS: RibbonTabDef[] = [
  { id: 'file', label: 'File', groups: [{ label: 'Project', custom: 'file' }] },
  { id: 'model', label: 'Model', groups: [
    { label: 'History', commands: ['undo', 'redo'] },
    { label: 'Draw', commands: ['toolSelect', 'toolFrame', 'toolBeam', 'toolColumn', 'toolShell', 'toolStudWall', 'toolFloor', 'toolSupport', 'drawAllStories'] },
    { label: 'View', commands: ['view3d', 'viewPlan', 'viewElevation', 'showExtruded'], custom: 'stories' },
    { label: 'Select', commands: ['selectAll', 'clearSelection', 'selectInvert', 'selectPrevious', 'selectInView', 'deleteSelection'], custom: 'selectBy' },
    { label: 'Define', commands: ['gridsLevels', 'underlays', 'units'] },
  ] },
  { id: 'edit', label: 'Edit', groups: [
    { label: 'History', commands: ['undo', 'redo'] },
    { label: 'Select', commands: ['toolSelect', 'selectAll', 'clearSelection', 'selectInvert', 'selectPrevious', 'selectInView', 'deleteSelection', 'isolate'], custom: 'selectBy' },
    { label: 'Modify', commands: ['editMove', 'editCopy', 'editMirror', 'editDivide', 'editMesh', 'editMerge'] },
    { label: 'Assign loads', commands: ['assignNodalLoad', 'assignMemberLoad'] },
    { label: 'View', commands: ['view3d', 'viewPlan', 'viewElevation', 'showExtruded'], custom: 'stories' },
  ] },
  { id: 'view', label: 'View', groups: [
    { label: 'View', commands: ['view3d', 'viewPlan', 'viewElevation', 'orthographic', 'fly'] },
    { label: 'Stories', custom: 'stories' },
    { label: 'Zoom', commands: ['zoomIn', 'zoomOut', 'fit'] },
    { label: 'Show', commands: ['showExtruded', 'showNodes', 'showElements', 'showSupports'] },
    { label: 'Isolate', commands: ['isolate', 'showAll'] },
    { label: 'Loads', commands: ['showNodalLoads', 'showElementLoads', 'showLoadValues'], custom: 'loadPatterns' },
    { label: 'Labels', commands: ['showNodeIds', 'showElementIds'] },
    { label: 'Reference', commands: ['showGrid', 'showGridlines', 'showLevels', 'showUnderlays', 'showUnderlays3D'] },
  ] },
  { id: 'results', label: 'Results', groups: [
    { label: 'Analysis', commands: ['runAnalysis', 'clearResults'] },
    { label: 'Case', custom: 'case' },
    { label: 'Show', commands: ['resultNone', 'resultDeformed', 'resultAxial', 'resultShear', 'resultShearZ', 'resultMoment', 'resultMomentY', 'resultTorsion', 'resultContour', 'resultMode'] },
    { label: 'Stud walls', commands: ['wallWhole', 'wallSegments', 'wallMembers'] },
    { label: 'Step', custom: 'playback' },
    { label: 'Display', commands: ['resultReactions', 'resultValues', 'resultUndeformed', 'resultFill', 'memberDetail', 'resultPlot'] },
    { label: 'View', commands: ['view3d', 'viewPlan', 'viewElevation'], custom: 'stories' },
  ] },
]

const state = () => useAppStore.getState()
export const runCommand = (id: CommandId) => { const s = state(); const c: RibbonCommand = COMMANDS[id]; if (c.enabled?.(s) ?? true) c.run(s) }

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
/** Display form of a hotkey, e.g. `Ctrl+Shift+Z` / `⌘⇧Z`. */
export function formatHotkey(hk: string): string {
  const parts = hk.split('+')
  const raw = parts.pop()!
  const key = raw.length === 1 ? raw.toUpperCase() : raw[0].toUpperCase() + raw.slice(1)
  if (isMac) return parts.map((p) => (p === 'mod' ? '⌘' : p === 'shift' ? '⇧' : p === 'alt' ? '⌥' : p)).join('') + key
  return [...parts.map((p) => (p === 'mod' ? 'Ctrl' : p[0].toUpperCase() + p.slice(1))), key].join('+')
}
export const parseHotkey = (hk: string) => {
  const parts = hk.split('+')
  return { key: parts[parts.length - 1], mod: parts.includes('mod'), shift: parts.includes('shift'), alt: parts.includes('alt'), isMac }
}
