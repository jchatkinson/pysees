import type { LucideIcon } from 'lucide-react'
import {
  Paintbrush, Undo2, Redo2, SquareDashedMousePointer, SquareDashed, Grid3x3, Ruler, ZoomIn, ZoomOut, Maximize2, CircleDot, Minus, Anchor, ArrowDown, ArrowDownToLine, Hash, Tag, Tags,
  Grid2x2, Layers, Rows3, Box, LayoutGrid, Building2, Square, ChevronUp, ChevronDown, Ghost, CircleOff, Spline, MoveHorizontal, Rotate3d, Waves, Palette,
  ChartLine, Trash2, Layers3, Cuboid, SquareStack, Focus, Eye, Command, Move, Copy, FlipHorizontal2, Scissors, Merge, ArrowDownToDot, ArrowDownWideNarrow, MousePointer2, PenLine, GripHorizontal, Columns2, BrickWall, FileImage, Image, Plane, Columns3, Barcode, Frame, PaintBucket, Play, Eraser, ListPlus, ChartSpline, FlipVertical2, History, ScanLine, Grid2x2Plus,
  Crop, FunnelX, Orbit, Repeat, Keyboard, Pentagon, FilePlus, FolderOpen, Save, FileInput, FileOutput, FileCode, FileJson, FolderClock, Cpu, SlidersHorizontal, SquareSplitHorizontal, Sheet, Weight } from 'lucide-react'
import { forceIcon } from './forceIcon'
import { useAppStore, type AppStore } from '@/app/store/useAppStore'
import { stepView, validViewMode } from '@/app/lib/editor/viewCamera'
import type { ViewMode } from '@/app/lib/editor/viewSlice'
import { boxActive, EMPTY_VIEW_FILTER, isFilterActive } from '@/app/lib/editor/viewFilter'
import type { ResultType } from '@/app/types/resultsView'
import type { WallResultsMode } from '@/app/lib/studWallPierForces'
import { isShell } from '@/app/lib/commands/tables'
import type { EditDialogKind, ToolId } from '@/app/store/useAppStore'
import { formatChord } from '@/app/lib/hotkeys'
import { opContext } from '@/app/store/useAppStore'
import { opDef, opDefaults, opEnabled, type OpId } from '@/app/lib/ops/registry'
import { selectQuery } from '@/app/lib/ops/select'
import { askRunNotifications } from '@/app/lib/carapace/runAttention'
import { exportCarapaceInput, exportScriptFile, openScriptFile, saveProject, IMPORT_ACCEPT, OPEN_ACCEPT } from '@/app/lib/fileActions'

/**
 * Every command in one table: the ribbon, the hotkeys, the key tips, the palette and the context menu read from here, so a command
 * is defined once. `run` and the predicates take the store state. A command that changes the project names its operation (`op`,
 * `lib/ops`) and runs it, directly or through the dialog that gathers its parameters.
 */
export interface RibbonCommand {
  /** The command's key in `COMMANDS` (set from it). */
  id: string
  label: string
  icon: LucideIcon
  /** Longer text for the tooltip; defaults to `label`. */
  tip?: string
  /** Default shortcuts, `mod+alt+shift+key` (`mod` = Ctrl, or ⌘ on macOS); the user keymap overrides them. */
  hotkey?: string[]
  /** The operation the command runs. */
  op?: OpId
  /** Pins the command's key tip letter(s) on its ribbon tab. */
  keytip?: string
  /** Present for on/off commands (drawn as toggles). */
  isActive?: (s: AppStore) => boolean
  enabled?: (s: AppStore) => boolean
  /** Hidden (not just disabled) when false, e.g. 3D-only result types in a 2D model. */
  visible?: (s: AppStore) => boolean
  run: (s: AppStore) => void
}

type ViewKey = keyof AppStore['viewSettings']
const viewToggle = (key: ViewKey, label: string, icon: LucideIcon, tip?: string, hotkey?: string[]): RibbonCommand => ({ hotkey,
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
const resultType = (type: ResultType, label: string, icon: LucideIcon, tip: string, hotkey: string, extra: Partial<RibbonCommand> = {}): RibbonCommand => ({
  id: `result.${type}`, label, icon, tip, hotkey: [hotkey],
  isActive: (s) => hasRun(s) && s.resultsView.type === type,
  enabled: (s) => hasRun(s),
  run: (s) => s.setResultsView({ type }),
  ...extra,
})
const only3d = (s: AppStore) => ndmOf(s) === 3
const hasWoodFrame = (s: AppStore) => [...s.model.elements.values()].some((e) => e.eleType === 'studWall' || e.eleType === 'joistFloor')
/** How stud walls and joist floors draw in the N, V and M views. */
const wallResults = (mode: WallResultsMode, label: string, icon: LucideIcon, tip: string): RibbonCommand => ({
  id: `wallResults.${mode}`, label, icon, tip, visible: hasWoodFrame,
  isActive: (s) => s.resultsView.wallResults === mode,
  enabled: (s) => hasRun(s) && ['axial', 'shear', 'moment', 'shearZ', 'momentY'].includes(s.resultsView.type),
  run: (s) => s.setResultsView({ wallResults: mode }),
})

/** Quick beams need a plan, a grid elevation or a 2D model; quick columns the same but a plan above the base. */
const quickOk = (s: AppStore, tool: 'quickBeam' | 'quickColumn') => {
  if (!hasModel(s)) return false
  const m = currentView(s)
  // A column in a 3D plan goes wherever it is clicked; everything else fills a grid bay.
  if (tool === 'quickColumn' && ndmOf(s) === 3 && m.kind === 'plan') return m.level >= 0
  if (s.gridlines.length === 0) return false
  if (ndmOf(s) === 2) return true
  if (m.kind === 'plan') return tool === 'quickBeam' || m.level >= 0
  return m.kind === 'elevation' && m.gridId !== null
}
const hasSelection = (s: AppStore) => hasModel(s) && s.selectedNodeIds.length + s.selectedElementIds.length > 0
/** The operation each Edit / Assign dialog gathers parameters for. */
export const EDIT_DIALOG_OPS: Record<EditDialogKind, OpId> = { move: 'edit.move', copy: 'edit.copy', mirror: 'edit.mirror', divide: 'edit.divide', mesh: 'edit.mesh', frameMesh: 'assign.frameMesh', releases: 'assign.releases', offsets: 'assign.offsets', localAxes: 'assign.localAxes', soil: 'assign.soil', nodeSpring: 'assign.nodeSpring', nodalLoad: 'assign.nodalLoad', memberLoad: 'assign.memberLoad' }
const opOk = (s: AppStore, id: OpId) => opEnabled(opContext(s), id) === true
const dialog = (kind: EditDialogKind, label: string, icon: LucideIcon, hotkey?: string[], extra: (s: AppStore) => boolean = () => true): RibbonCommand => {
  const op = EDIT_DIALOG_OPS[kind]
  return { id: `dialog.${kind}`, label, icon, tip: opDef(op).tip, hotkey, op, enabled: (s) => hasModel(s) && opOk(s, op) && extra(s), run: (s) => s.setEditDialog(kind) }
}
/** A command generated from an operation: its label, tip and availability; runs on the selection (its defaults). */
const opCommand = (op: OpId, icon: LucideIcon, extra: Partial<RibbonCommand> = {}): RibbonCommand => {
  const d = opDef(op)
  return { id: op, label: d.label, icon, tip: d.tip, op, enabled: (s) => hasModel(s) && opOk(s, op) && opDefaults(opContext(s), op) !== undefined, run: (s) => { s.runOp(op) }, ...extra }
}
/** Repeat the last model operation on the current selection. */
function repeatLast(s: AppStore) {
  const last = s.lastOp
  if (!last) return
  const ctx = opContext(s), def = opDef(last.id)
  const prev = last.params as Record<string, unknown>
  const params = def.reselect ? def.reselect(prev, ctx) : { ...prev, ...('nodes' in prev ? { nodes: [...s.selectedNodeIds] } : {}), ...('elements' in prev ? { elements: [...s.selectedElementIds] } : {}) }
  if (params !== undefined) s.runOp(last.id, params as never)
}
const tool = (id: ToolId, label: string, icon: LucideIcon, tip: string, hotkey: string[], enabled: (s: AppStore) => boolean = hasModel): RibbonCommand => ({
  id: `tool.${id}`, label, icon, tip, hotkey, enabled, isActive: (s) => s.activeTool === id,
  run: (s) => s.setActiveTool(s.activeTool === id && id !== 'select' ? 'select' : id),
})

const COMMAND_TABLE = {
  undo: { id: 'undo', label: 'Undo', icon: Undo2, hotkey: ['mod+z'], enabled: (s) => (modelUndoable(s) ? s.modelPast.length > 0 : s.analysisHistory.cursor > -1), run: (s) => { if (modelUndoable(s)) s.modelUndo(); else s.runOp('analysis.undo') } },
  redo: { id: 'redo', label: 'Redo', icon: Redo2, hotkey: ['mod+y', 'mod+shift+z'], enabled: (s) => (modelUndoable(s) ? s.modelFuture.length > 0 : s.analysisHistory.cursor < s.analysisHistory.commands.length - 1), run: (s) => { if (modelUndoable(s)) s.modelRedo(); else s.runOp('analysis.redo') } },
  repeatLast: { id: 'repeatLast', label: 'Repeat', icon: Repeat, tip: 'Repeat the last edit on the current selection', hotkey: ['mod+.'], enabled: (s) => s.lastOp !== null && s.activePanel === 'model', run: repeatLast },
  selectAll: { id: 'selectAll', label: 'Select all', icon: SquareDashedMousePointer, tip: 'Select every node and element', hotkey: ['mod+a'], enabled: (s) => hasModel(s) && s.nodePickMode === 'none', run: (s) => s.selectAll() },
  deleteSelection: { id: 'deleteSelection', label: 'Delete', icon: Trash2, tip: 'Delete the selected nodes and elements', hotkey: ['delete'], op: 'edit.delete', enabled: (s) => s.activePanel === 'model' && s.activeTool === 'select' && s.nodePickMode === 'none' && s.selectedNodeIds.length + s.selectedElementIds.length > 0, run: (s) => { s.runOp('edit.delete') } },
  selectInvert: { id: 'selectInvert', label: 'Invert', icon: FlipVertical2, tip: 'Select everything not selected', hotkey: ['alt+i'], enabled: (s) => hasModel(s) && s.nodePickMode === 'none', run: (s) => s.setSceneSelection(selectQuery.invert(opContext(s))) },
  selectPrevious: { id: 'selectPrevious', label: 'Previous', icon: History, tip: 'Bring back the selection before the last change', hotkey: ['alt+p'], enabled: (s) => s.previousSelection !== null && s.nodePickMode === 'none', run: (s) => { const p = selectQuery.previous(opContext(s)); if (p) s.setSceneSelection(p) } },
  selectInView: {
    id: 'selectInView', label: 'In view', icon: ScanLine, tip: 'Select everything shown: the current plan (the story) or elevation, as the view filter narrows it', hotkey: ['alt+v'], enabled: (s) => (currentView(s).kind !== '3d' || isFilterActive(s.viewFilter)) && s.nodePickMode === 'none',
    run: (s) => { const v = selectQuery.inView(opContext(s)); if (v) s.setSceneSelection(v) },
  },
  isolate: { id: 'isolate', label: 'Isolate', icon: Focus, tip: 'Show only the selected objects', hotkey: ['i'], enabled: (s) => s.isolated !== null || hasSelection(s), isActive: (s) => s.isolated !== null, run: (s) => { if (s.isolated) s.setIsolated(null); else { s.setIsolated({ nodes: [...s.selectedNodeIds], elements: [...s.selectedElementIds] }); s.requestViewportAction('fit') } } },
  showAll: { id: 'showAll', label: 'Show all', icon: Eye, tip: 'Show every object again', hotkey: ['shift+i'], enabled: (s) => s.isolated !== null, run: (s) => s.setIsolated(null) },
  palette: { id: 'palette', label: 'Commands', icon: Command, tip: 'Search all commands', hotkey: ['mod+k'], run: (s) => s.setPaletteOpen(true) },
  showSprings: {
    id: 'showSprings', label: 'Springs', icon: Orbit, tip: 'Zero-length springs and links (a glyph each: hide them to see the frame of a model with many hinges)',
    isActive: (s) => !s.viewFilter.hiddenCategories.includes('springs'),
    run: (s) => s.setViewFilter((f) => ({ ...f, hiddenCategories: f.hiddenCategories.includes('springs') ? f.hiddenCategories.filter((c) => c !== 'springs') : [...f.hiddenCategories, 'springs'] })),
  },
  sectionBox: { id: 'sectionBox', label: 'Box', icon: Crop, tip: 'Section box: a box around the model that cuts the view; drag the arrow on a face to move it, with Shift to slide the box. Again removes it', enabled: hasModel, isActive: (s) => boxActive(s.viewFilter.box), run: (s) => s.toggleSectionBox() },
  clearViewFilter: { id: 'clearViewFilter', label: 'Clear', icon: FunnelX, tip: 'Clear the view filter: show every category, element type and story, and no section box', enabled: (s) => isFilterActive(s.viewFilter), run: (s) => s.setViewFilter(EMPTY_VIEW_FILTER) },
  sceneStyle: { id: 'sceneStyle', label: 'Appearance', icon: Paintbrush, tip: 'Theme presets (light, dark, One Dark, Solarized), the interface theme, and the viewport colours, opacities and sizes', run: (s) => s.setSceneStyleOpen(true) },
  shortcuts: { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard, tip: 'Keyboard shortcuts: see and change them', hotkey: ['mod+/'], run: (s) => s.setShortcutsOpen(true) },
  clearSelection: { id: 'clearSelection', label: 'Clear', icon: SquareDashed, tip: 'Clear the selection', hotkey: ['escape'], enabled: (s) => s.selectedNodeIds.length + s.selectedElementIds.length > 0, run: (s) => s.clearSceneSelection() },
  underlays: { id: 'underlays', label: 'Underlays', icon: FileImage, tip: 'PDF drawing sheets under a story plan', enabled: hasModel, run: (s) => s.setUnderlaysDialogOpen(true) },
  gridsLevels: { id: 'gridsLevels', label: 'Grids & levels', icon: Grid3x3, tip: 'Edit grid lines and story levels', run: (s) => s.setGridlinesDialogOpen(true) },
  tables: { id: 'tables', label: 'Tables', icon: Sheet, tip: 'Model tables: nodes, members, loads, materials and sections; edit cells, paste from Excel, export CSV', hotkey: ['alt+t'], enabled: hasModel, run: (s) => s.setTablesOpen(true) },
  massSource: { id: 'massSource', label: 'Mass source', icon: Weight, tip: 'Mass from load patterns: which patterns\' gravity loads become mass for modal, response spectrum and earthquake analyses', enabled: hasModel, run: (s) => s.setMassSourceOpen(true) },
  units: { id: 'units', label: 'Units', icon: Ruler, tip: 'Model and display units', enabled: hasModel, run: (s) => s.setUnitsDialogOpen(true) },

  fileNew: { id: 'fileNew', label: 'New', icon: FilePlus, tip: 'New model', hotkey: ['mod+alt+n'], op: 'project.new', run: (s) => { if (s.model.config) s.setNewModelConfirmOpen(true); else s.runOp('project.new') } },
  fileOpen: { id: 'fileOpen', label: 'Open', icon: FolderOpen, tip: 'Open a saved project (.py)', hotkey: ['mod+o'], run: () => { void openScriptFile(OPEN_ACCEPT) } },
  fileSave: { id: 'fileSave', label: 'Save', icon: Save, tip: 'Save the project (.py)', hotkey: ['mod+s'], op: 'project.save', enabled: hasModel, run: () => saveProject() },
  fileImport: { id: 'fileImport', label: 'Import', icon: FileInput, tip: 'Import an OpenSees .tcl / .py script, an ETABS model (.e2k), or a Perform-3D model from its ECHO.txt (select ECHO001.txt too for loads)', hotkey: ['mod+i'], run: () => { void openScriptFile(IMPORT_ACCEPT) } },
  fileExportTcl: { id: 'fileExportTcl', label: 'Export .tcl', icon: FileOutput, tip: 'Export an OpenSees .tcl script', hotkey: ['mod+e'], op: 'project.export', enabled: hasModel, run: () => exportScriptFile('tcl') },
  fileExportCarapace: { id: 'fileExportCarapace', label: 'Export input', icon: FileJson, tip: 'Export the model as Carapace input (.json) to run natively: carapace run --store <folder> model.carapace.json, then Results › Runs › Open results folder', enabled: hasModel, run: () => { void exportCarapaceInput() } },
  fileExportPy: { id: 'fileExportPy', label: 'Export .py', icon: FileCode, tip: 'Export a plain OpenSeesPy script (no PySees annotations)', hotkey: ['mod+shift+e'], op: 'project.export', enabled: hasModel, run: () => exportScriptFile('py') },

  editMove: { ...dialog('move', 'Move', Move, ['m']), keytip: 'M' },
  editCopy: { ...dialog('copy', 'Copy', Copy, ['shift+c']), keytip: 'C' },
  editMirror: dialog('mirror', 'Mirror', FlipHorizontal2, ['shift+m']),
  editDivide: dialog('divide', 'Divide', Scissors, ['shift+d']),
  editMesh: dialog('mesh', 'Mesh', Grid2x2Plus, ['shift+h'], (s) => s.selectedElementIds.some((id) => isShell(s.model.elements.get(id)?.eleType ?? ''))),
  editFrameMesh: dialog('frameMesh', 'Auto mesh', Spline, ['shift+k']),
  assignReleases: dialog('releases', 'Releases', CircleDot, undefined, (s) => s.selectedElementIds.some((id) => s.model.elements.get(id)?.eleType === 'ElasticBeamColumn')),
  assignOffsets: dialog('offsets', 'End offsets', MoveHorizontal),
  assignLocalAxes: { ...dialog('localAxes', 'Local axes', Rotate3d), visible: only3d },
  editToArea: opCommand('edit.toArea', Pentagon, { hotkey: ['shift+u'] }),
  editExplode: opCommand('edit.explode', Grid2x2, { hotkey: ['shift+e'] }),
  assignSoil: dialog('soil', 'Soil springs', Waves, ['shift+o']),
  assignNodeSpring: dialog('nodeSpring', 'Node springs', ArrowDownToDot, ['shift+p']),
  editMerge: opCommand('edit.merge', Merge, { hotkey: ['shift+j'] }),
  assignNodalLoad: dialog('nodalLoad', 'Nodal', ArrowDownToDot, ['shift+n']),
  assignMemberLoad: dialog('memberLoad', 'Member', ArrowDownWideNarrow, ['shift+l']),
  assignSupport: opCommand('assign.support', Anchor, { label: 'Fixed support', tip: 'Fix the selected nodes (the Supports section of the selection panel offers pinned and rollers)' }),
  removeSupport: opCommand('support.remove', Anchor),
  diaphragmRigid: opCommand('diaphragm.rigid', LayoutGrid, { visible: only3d }),
  diaphragmRemove: opCommand('diaphragm.remove', LayoutGrid, { visible: only3d }),
  analysisUndo: opCommand('analysis.undo', Undo2),
  analysisRedo: opCommand('analysis.redo', Redo2),
  toolSelect: tool('select', 'Select', MousePointer2, 'Select objects (Esc)', ['v']),
  toolFrame: tool('frame', 'Frame', PenLine, 'Draw members point to point; right-click or Esc ends the chain, Shift locks to an axis', ['l']),
  toolBeam: tool('quickBeam', 'Beams', GripHorizontal, 'Quick beams: click a grid bay (plan or elevation)', ['b'], (s) => quickOk(s, 'quickBeam')),
  toolColumn: tool('quickColumn', 'Columns', Columns2, 'Quick columns: click a point (plan) or a bay (elevation)', ['c'], (s) => quickOk(s, 'quickColumn')),
  drawAllStories: { id: 'drawAllStories', label: 'All stories', icon: Layers3, tip: 'Draw on every story at once (plan views)', hotkey: ['shift+a'], visible: only3d, isActive: (s) => s.drawAllStories, run: (s) => s.setDrawAllStories(!s.drawAllStories) },
  toolShell: tool('shell', 'Shells', SquareStack, 'Shells: click a grid cell in a plan (floor) or a panel in an elevation (wall)', ['h'], (s) => only3d(s) && s.gridlines.length > 0 && (currentView(s).kind === 'plan' || (currentView(s).kind === 'elevation' && (currentView(s) as { gridId: number | null }).gridId !== null))),
  toolArea: tool('area', 'Area', Pentagon, 'Areas: click an outline (any shape) or grid cells in a plan or elevation; meshed into shells when the model runs', ['a'], (s) => only3d(s) && (currentView(s).kind === 'plan' || currentView(s).kind === 'elevation')),
  toolStudWall: tool('studWall', 'Stud wall', BrickWall, 'Stud walls (Carapace-only): click points in a plan; each wall spans the story below', ['w'], (s) => only3d(s) && currentView(s).kind === 'plan' && (currentView(s) as { level: number }).level >= 0),
  toolFloor: tool('floor', 'Joist floor', Rows3, 'Joist floors (Carapace-only): click the outline in a plan; joists carry gravity one way to the stud walls under them', ['j'], (s) => only3d(s) && currentView(s).kind === 'plan' && (currentView(s) as { level: number }).level >= 0),
  toolSupport: tool('support', 'Support', Anchor, 'Assign a support to the clicked node', ['t']),
  view3d: { id: 'view3d', label: '3D', icon: Box, tip: '3D view', hotkey: ['alt+1'], isActive: (s) => currentView(s).kind === '3d', run: (s) => s.setViewMode({ kind: '3d' }) },
  viewPlan: {
    id: 'viewPlan', label: 'Plan', icon: LayoutGrid, tip: 'Story plan (top story first)', hotkey: ['alt+2'], visible: only3d,
    isActive: (s) => currentView(s).kind === 'plan',
    run: (s) => { if (currentView(s).kind !== 'plan') s.setViewMode({ kind: 'plan', level: s.levels.length - 1 }) },
  },
  viewElevation: {
    id: 'viewElevation', label: 'Elevation', icon: Building2, tip: 'Elevation on a grid line', hotkey: ['alt+3'],
    isActive: (s) => currentView(s).kind === 'elevation',
    run: (s) => { if (currentView(s).kind !== 'elevation') s.setViewMode({ kind: 'elevation', gridId: ndmOf(s) === 3 ? s.gridlines[0]?.id ?? null : null }) },
  },
  orthographic: { id: 'orthographic', label: 'Ortho', icon: Square, tip: 'Orthographic 3D view', hotkey: ['o'], isActive: (s) => s.orthographic, enabled: (s) => currentView(s).kind === '3d', run: (s) => s.setOrthographic(!s.orthographic) },
  fly: { id: 'fly', label: 'Fly', icon: Plane, tip: 'Fly the camera: W A S D to move, Q / E down and up, right-drag to look, wheel forward and back, Shift faster, Alt slower, Esc to stop', hotkey: ['shift+f'], isActive: (s) => s.flyMode, enabled: (s) => currentView(s).kind === '3d' && !s.orthographic, run: (s) => s.setFlyMode(!s.flyMode) },
  viewNext: { id: 'viewNext', label: 'Up / next', icon: ChevronUp, tip: 'Story above, or the next grid', hotkey: ['pageup'], enabled: (s) => step(s, 1) !== null, run: (s) => { const m = step(s, 1); if (m) s.setViewMode(m) } },
  viewPrev: { id: 'viewPrev', label: 'Down / prev', icon: ChevronDown, tip: 'Story below, or the previous grid', hotkey: ['pagedown'], enabled: (s) => step(s, -1) !== null, run: (s) => { const m = step(s, -1); if (m) s.setViewMode(m) } },
  showStoryAbove: { ...viewToggle('showStoryAbove', 'Above', Ghost, 'Show the story above a plan as dashed outlines'), visible: only3d },

  zoomIn: { id: 'zoomIn', label: 'Zoom in', icon: ZoomIn, hotkey: ['='], run: (s) => s.requestViewportAction('zoomIn') },
  zoomOut: { id: 'zoomOut', label: 'Zoom out', icon: ZoomOut, hotkey: ['-'], run: (s) => s.requestViewportAction('zoomOut') },
  fit: { id: 'fit', label: 'Fit', icon: Maximize2, tip: 'Zoom to fit the view', hotkey: ['f'], run: (s) => s.requestViewportAction('fit') },
  showExtruded: viewToggle('extruded', 'Extrude', Cuboid, 'Extruded view: members at their section shape, shells at their thickness', ['x']),
  showAnalysisMesh: { ...viewToggle('showAnalysisMesh', 'Analysis', Grid3x3, 'Show what the model becomes when it runs: the shells areas are meshed into, where members split, and soil springs', ['shift+g']), visible: (s) => [...s.model.elements.values()].some((e) => e.eleType === 'area' || e.args.autoMesh !== undefined || e.args.soil !== undefined) },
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
  showSectionCuts: viewToggle('showSectionCuts', 'Cuts', SquareSplitHorizontal, 'Section cuts in the viewport (Results › Section cuts lists them)'),
  showUnderlays3D: { ...viewToggle('showUnderlays3D', 'Sheets 3D', FileImage, 'PDF underlays in the 3D view too'), visible: only3d },

  runAnalysis: {
    id: 'runAnalysis', label: 'Run', icon: Play, tip: 'Run the analysis in Carapace (again while running: cancel)', hotkey: ['f5'],
    isActive: (s) => s.carapaceRun.status === 'compiling' || s.carapaceRun.status === 'running',
    enabled: (s) => s.carapaceRun.status === 'compiling' || s.carapaceRun.status === 'running' || s.analysisHistory.commands.length > 0,
    run: (s) => { if (s.carapaceRun.status === 'compiling' || s.carapaceRun.status === 'running') s.cancelCarapaceRun(); else { askRunNotifications(); void s.runCarapace() } },
  },
  combos: { id: 'combos', label: 'Combos', icon: ListPlus, tip: 'Load combinations and envelopes of the static cases', hotkey: ['alt+c'], enabled: hasModel, run: (s) => s.setCombosDialogOpen(true) },
  runNative: {
    id: 'runNative', label: 'Run natively', icon: Cpu,
    tip: 'Run on this computer with native Carapace (all cores, no browser memory limit) through the PySees companion: click Native in the status bar to connect it. The run goes on if the tab closes.',
    enabled: (s) => s.nativeReady && s.analysisHistory.commands.length > 0 && s.carapaceRun.status !== 'running' && s.carapaceRun.status !== 'compiling',
    run: (s) => { askRunNotifications(); void s.runNative() },
  },
  runOptions: { id: 'runOptions', label: 'Options', icon: SlidersHorizontal, tip: 'Run options: precision, steps kept, native threads, convergence diagnostics; the size of the results', enabled: hasModel, run: (s) => s.setRunOptionsOpen(true) },
  runs: { id: 'runs', label: 'Runs', icon: FolderClock, tip: 'Stored runs: show one, open the project it was made from, delete, or open a results folder', run: (s) => s.setRunsDialogOpen(true) },
  clearResults: { id: 'clearResults', label: 'Clear', icon: Eraser, tip: 'Delete the stored results', hotkey: ['shift+f5'], enabled: (s) => hasRun(s) || s.carapaceRun.status !== 'idle', run: (s) => s.clearResults() },
  resultNone: resultType('none', 'None', CircleOff, 'Show no results', '0'),
  resultDeformed: resultType('deformed', 'Deformed', Spline, 'Deformed shape', '1'),
  resultAxial: resultType('axial', 'Axial P', forceIcon('P'), 'Axial force P (tension positive)', '2'),
  resultShear: resultType('shear', 'Shear V2', forceIcon('V', '2'), 'Shear force V2, along local axis 2 (y)', '3'),
  resultShearZ: resultType('shearZ', 'Shear V3', forceIcon('V', '3'), 'Shear force V3, along local axis 3 (z)', '5', { visible: only3d }),
  resultTorsion: resultType('torsion', 'Torsion T', forceIcon('T'), 'Torsion T', '7', { visible: only3d }),
  resultMomentY: resultType('momentY', 'Moment M2', forceIcon('M', '2'), 'Bending moment M2, about local axis 2 (y)', '6', { visible: only3d }),
  resultMoment: resultType('moment', 'Moment M3', forceIcon('M', '3'), 'Bending moment M3, about local axis 3 (z)', '4'),
  resultContour: resultType('contour', 'Contour', Palette, 'Shell displacements and stress resultants', '8', { visible: (s) => only3d(s) && [...s.model.elements.values()].some((e) => isShell(e.eleType) || e.eleType === 'area') }),
  resultMode: resultType('mode', 'Modes', Waves, 'Mode shapes (modal case)', '9'),
  resultReactions: { id: 'resultReactions', label: 'Reactions', icon: Anchor, tip: 'Support reactions at the current step', hotkey: ['r'], isActive: (s) => s.resultsView.showReactions, enabled: (s) => hasRun(s), run: (s) => s.setResultsView({ showReactions: !s.resultsView.showReactions }) },
  resultValues: { id: 'resultValues', label: 'Values', icon: Hash, tip: 'Value labels on results; on a contour, the value under the pointer', hotkey: ['n'], isActive: (s) => s.resultsView.showValues, enabled: hasRun, run: (s) => s.setResultsView({ showValues: !s.resultsView.showValues }) },
  resultEdges: { id: 'resultEdges', label: 'Edges', icon: Grid3x3, tip: 'Shell and area edges on the displaced shape (contours read better without them)', isActive: (s) => s.resultsView.showEdges, enabled: hasRun, run: (s) => s.setResultsView({ showEdges: !s.resultsView.showEdges }) },
  resultUndeformed: { id: 'resultUndeformed', label: 'Undeformed', icon: Frame, tip: 'Undeformed wireframe under the deformed shape', hotkey: ['u'], isActive: (s) => s.resultsView.showUndeformed, enabled: hasRun, run: (s) => s.setResultsView({ showUndeformed: !s.resultsView.showUndeformed }) },
  resultFill: { id: 'resultFill', label: 'Fill', icon: PaintBucket, tip: 'Fill force diagrams', hotkey: ['alt+f'], isActive: (s) => s.resultsView.fillDiagrams, enabled: hasRun, run: (s) => s.setResultsView({ fillDiagrams: !s.resultsView.fillDiagrams }) },
  wallWhole: wallResults('wall', 'Overall', Square, 'Wood frame overall: each stud wall as one pier (P, V, M at its centroid); each joist floor per unit width along its centreline (M2, V3) and its load per length on each support (P)'),
  wallSegments: wallResults('piers', 'Segments', Columns3, 'Wood frame segments: each full-height wall segment between openings as a pier; one per-width floor diagram per distinct joist framing (shorter joists at openings get their own); floor loads per length on each support (P)'),
  wallMembers: wallResults('members', 'Members', Barcode, 'Wood frame members: stud, post, jack and cripple forces in P, headers in V3 and M2; every joist in V3 and M2, and each joist bearing\'s reaction in P'),
  memberDetail: {
    id: 'memberDetail', label: 'Member', icon: ChartSpline, tip: 'N, V, M and deflection along the selected beam-column, with a station cursor', hotkey: ['alt+m'], isActive: (s) => s.memberDetailId !== null,
    enabled: (s) => s.memberDetailId !== null || (hasRun(s) && s.selectedElementIds.length === 1),
    run: (s) => s.setMemberDetailId(s.memberDetailId !== null ? null : s.selectedElementIds[0] ?? null),
  },
  toolSectionCut: tool('sectionCut', 'Cut', SquareSplitHorizontal, 'Section cut: click the two ends of a line in a plan or an elevation; Results › Section cuts lists the forces across it', ['alt+x'], (s) => hasModel(s) && (ndmOf(s) === 2 || currentView(s).kind !== '3d')),
  resultPlot: { id: 'resultPlot', label: 'Plot', icon: ChartLine, tip: 'Plot results', hotkey: ['p'], isActive: (s) => s.plotView.open, enabled: hasRun, run: (s) => s.setPlotView({ open: !s.plotView.open }) },
} satisfies Record<string, RibbonCommand>

export type CommandId = keyof typeof COMMAND_TABLE
/** Every command, each with `id` set to its key. */
export const COMMANDS = Object.fromEntries(Object.entries(COMMAND_TABLE).map(([id, c]) => [id, { ...c, id }])) as unknown as Record<CommandId, RibbonCommand>

/** The parts of a custom ribbon control that key tips reach: commands it shows, or named parts its component registers (`useKeyTipAction`). */
export const CUSTOM_PARTS: Record<NonNullable<RibbonGroupDef['custom']>, { id: string; label: string }[]> = {
  stories: [{ id: 'stories.pick', label: 'Story' }, { id: 'viewNext', label: 'Up' }, { id: 'viewPrev', label: 'Down' }],
  loadPatterns: [{ id: 'loadPatterns.pick', label: 'Patterns' }],
  playback: [{ id: 'playback.first', label: 'First' }, { id: 'playback.prev', label: 'Back' }, { id: 'playback.play', label: 'Play' }, { id: 'playback.next', label: 'Next' }, { id: 'playback.last', label: 'Last' }, { id: 'playback.mode', label: 'Mode' }],
  case: [{ id: 'case.pick', label: 'Case' }, { id: 'case.only', label: 'Only' }, { id: 'combos', label: 'Combos' }],
  selectBy: [{ id: 'selectBy.pick', label: 'Select by' }],
  viewFilter: [{ id: 'viewFilter.pick', label: 'Filter' }],
}


/** A group is a row of commands, or a custom control (see `Ribbon.tsx`) for things a button can't express (pickers, playback). */
/** `grid`: a condensed group, its commands a row of small icon buttons over its custom control (or alone), one large button high. */
export interface RibbonGroupDef { label: string; commands?: CommandId[]; grid?: boolean; custom?: 'stories' | 'loadPatterns' | 'playback' | 'case' | 'selectBy' | 'viewFilter' }
export interface RibbonTabDef { id: string; label: string; groups: RibbonGroupDef[] }

export const RIBBON_TABS: RibbonTabDef[] = [
  { id: 'file', label: 'File', groups: [{ label: 'Project', commands: ['fileNew', 'fileOpen', 'fileSave'] }, { label: 'Script', commands: ['fileImport', 'fileExportTcl', 'fileExportPy', 'fileExportCarapace'] }, { label: 'Keyboard', commands: ['shortcuts', 'palette'] }] },
  { id: 'model', label: 'Model', groups: [
    { label: 'View', commands: ['view3d', 'viewPlan', 'viewElevation', 'showExtruded'], grid: true, custom: 'stories' },
    { label: 'History', commands: ['undo', 'redo'] },
    { label: 'Draw', commands: ['toolSelect', 'toolFrame', 'toolBeam', 'toolColumn', 'toolShell', 'toolArea', 'toolStudWall', 'toolFloor', 'toolSupport', 'drawAllStories'] },
    { label: 'Select', commands: ['selectAll', 'clearSelection', 'selectInvert', 'selectPrevious', 'selectInView', 'deleteSelection'], custom: 'selectBy' },
    { label: 'Define', commands: ['gridsLevels', 'underlays', 'units', 'massSource', 'tables'] },
  ] },
  { id: 'edit', label: 'Edit', groups: [
    { label: 'View', commands: ['view3d', 'viewPlan', 'viewElevation', 'showExtruded'], grid: true, custom: 'stories' },
    { label: 'History', commands: ['undo', 'redo', 'repeatLast'] },
    { label: 'Select', commands: ['toolSelect', 'selectAll', 'clearSelection', 'selectInvert', 'selectPrevious', 'selectInView', 'deleteSelection', 'isolate'], custom: 'selectBy' },
    { label: 'Modify', commands: ['editMove', 'editCopy', 'editMirror', 'editDivide', 'editMesh', 'editFrameMesh', 'assignReleases', 'assignOffsets', 'assignLocalAxes', 'editToArea', 'editExplode', 'editMerge'] },
    { label: 'Assign loads', commands: ['assignNodalLoad', 'assignMemberLoad'] },
    { label: 'Supports', commands: ['assignSupport', 'removeSupport', 'assignSoil', 'assignNodeSpring', 'diaphragmRigid', 'diaphragmRemove'] },
  ] },
  { id: 'view', label: 'View', groups: [
    { label: 'View', commands: ['view3d', 'viewPlan', 'viewElevation', 'orthographic', 'fly'] },
    { label: 'Stories', custom: 'stories' },
    { label: 'Zoom', commands: ['zoomIn', 'zoomOut', 'fit'] },
    { label: 'Show', commands: ['showExtruded', 'showAnalysisMesh', 'showNodes', 'showElements', 'showSupports'] },
    { label: 'Filter', custom: 'viewFilter', commands: ['showSprings', 'sectionBox', 'clearViewFilter'] },
    { label: 'Isolate', commands: ['isolate', 'showAll'] },
    { label: 'Loads', commands: ['showNodalLoads', 'showElementLoads', 'showLoadValues'], custom: 'loadPatterns' },
    { label: 'Labels', commands: ['showNodeIds', 'showElementIds'] },
    { label: 'Reference', commands: ['showGrid', 'showGridlines', 'showLevels', 'showUnderlays', 'showUnderlays3D', 'showSectionCuts'] },
    { label: 'Style', commands: ['sceneStyle'] },
  ] },
  { id: 'results', label: 'Results', groups: [
    { label: 'View', commands: ['view3d', 'viewPlan', 'viewElevation', 'showExtruded'], grid: true, custom: 'stories' },
    { label: 'Analysis', commands: ['runAnalysis', 'runNative', 'runOptions', 'runs', 'clearResults'] },
    { label: 'Case', custom: 'case' },
    { label: 'Show', commands: ['resultNone', 'resultDeformed', 'resultAxial', 'resultShear', 'resultShearZ', 'resultTorsion', 'resultMomentY', 'resultMoment', 'resultContour', 'resultMode'] },
    { label: 'Wood frame', commands: ['wallWhole', 'wallSegments', 'wallMembers'] },
    { label: 'Step', custom: 'playback' },
    { label: 'Display', commands: ['resultReactions', 'resultValues', 'resultUndeformed', 'resultEdges', 'resultFill', 'memberDetail', 'toolSectionCut', 'resultPlot'] },
  ] },
]

const state = () => useAppStore.getState()
/** Run a command if it is visible and enabled; returns whether it ran. */
export const runCommand = (id: CommandId): boolean => {
  const s = state(), c = COMMANDS[id]
  if (!(c.visible?.(s) ?? true) || !(c.enabled?.(s) ?? true)) return false
  c.run(s)
  return true
}

/** Display form of a chord (`Ctrl+Shift+Z` / `⌘⇧Z`). */
export const formatHotkey = (hk: string) => formatChord(hk)
