import { emptyModel, type MassSource, type Model } from '@/app/types/model'
import { emptyAnalysisHistory, type AnalysisCommand } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { UnderlayEntity } from '@/app/types/underlays'
import { EMPTY_COMBO_SET, type ComboSet } from '@/app/types/combos'
import { applyModelWrites, type ModelWrite } from '@/app/lib/modelWrite'
import type { BaseUnits, UnitPrefs } from '@/app/lib/units/units'
import type { ProjectDisplay, ProjectDocument } from '@/app/lib/project/types'
import { serializeProject } from '@/app/lib/project/serialize'
import { exportScript } from '@/app/lib/exportScript'
import { matFoundationTemplate } from '@/app/lib/matTemplate'
import { precastFrameTemplate } from '@/app/lib/precastFrame'
import { bracedFrameTemplate, type BracedFrameParams } from '@/app/lib/bracedFrame'
import { beamTemplate, type BeamParams } from '@/app/lib/beamTemplate'
import { coreFootingTemplate, spreadFootingsTemplate, strapFootingTemplate, wallFootingTemplate, type WallFootingParams } from '@/app/lib/footingTemplate'
import { cantileverTemplate, frame3dTemplate, frameTemplate, momentCurvatureTemplate, plateTemplate, precastWallTemplate, towerTemplate, type CantileverParams, type FrameParams, type TowerParams } from '@/app/lib/templates'
import type { PrecastWallParams } from '@/app/lib/precastWall'
import { studBuildingTemplate } from '@/app/lib/studBuildingTemplate'
import type { StudBuildingParams } from '@/app/types/model'
import { rowhouseTemplate } from '@/app/lib/rowhouseTemplate'
import { irregularSlabTemplate } from '@/app/lib/irregularSlabTemplate'
import { loadPathTemplate } from '@/app/lib/studWallTestTemplate'
import { gridTemplate, type GridTemplateParams } from '@/app/lib/gridTemplate'
import { DEFAULT_NUMBER_FORMAT } from '@/app/lib/formatResult'
import { op } from './edit'
import { error, type OpResult, type ProjectState } from './types'

const nextId = (xs: { id: number }[]) => xs.reduce((max, x) => Math.max(max, x.id + 1), 1)

export interface InitParams {
  ndm: 2 | 3; ndf: number; units?: BaseUnits; unitPrefs?: UnitPrefs
  writes?: ModelWrite[]; analysisCommands?: AnalysisCommand[]; gridlines?: GridlineEntity[]; levels?: LevelEntity[]; underlays?: Omit<UnderlayEntity, 'id'>[]
  massSource?: MassSource; comboSet?: ComboSet
}

/** A fresh project from a model's dimensions, units and starting content. */
export function initProject(p: InitParams): ProjectState {
  let model: Model = { ...emptyModel(), config: { ndm: p.ndm, ndf: p.ndf, ...(p.units ? { units: p.units } : {}) } }
  model = applyModelWrites(model, p.writes ?? [])
  if (p.massSource) model = { ...model, massSource: structuredClone(p.massSource) }
  const commands = p.analysisCommands ?? [], gridlines = p.gridlines ?? [], levels = p.levels ?? []
  const underlays = (p.underlays ?? []).map((u, i) => ({ ...u, id: i + 1 }))
  return {
    model, analysis: { commands, cursor: commands.length - 1 },
    layout: { gridlines, nextGridlineId: nextId(gridlines), levels, nextLevelId: nextId(levels), underlays, nextUnderlayId: underlays.length + 1 },
    report: { comboSet: p.comboSet ? structuredClone(p.comboSet) : EMPTY_COMBO_SET, sectionCuts: [], savedPlots: [], nextSavedPlotId: 1 },
  }
}

const replaced = (project: ProjectState, unitPrefs: UnitPrefs = {}, message?: string): OpResult => ({ project, replace: { unitPrefs }, message })

export const projectNew = op<Record<string, never>>({
  id: 'project.new', label: 'New model', tip: 'Clear the model, history and results to start again', history: 'replace', defaults: () => ({}),
  apply: () => ({
    project: { model: emptyModel(), analysis: emptyAnalysisHistory(), layout: { gridlines: [], nextGridlineId: 1, levels: [], nextLevelId: 1, underlays: [], nextUnderlayId: 1 }, report: { comboSet: EMPTY_COMBO_SET, sectionCuts: [], savedPlots: [], nextSavedPlotId: 1 } },
    replace: { unitPrefs: {}, numberFormat: DEFAULT_NUMBER_FORMAT, fileName: 'model.py' },
  }),
})

export const projectInit = op<InitParams>({
  id: 'project.init', label: 'Create model', tip: 'A new model of given dimensions and units, optionally with content', history: 'replace', internal: true,
  validate: (_c, p) => ((p.ndm === 2 && p.ndf === 3) || (p.ndm === 3 && p.ndf === 6) || p.ndf >= 1 ? [] : [error('Unsupported ndm / ndf.')]),
  apply: (_c, p) => replaced(initProject(p), p.unitPrefs),
})

/** Opens a parsed project (`parseProject`); the file's display settings come with it. */
export const projectOpen = op<{ doc: ProjectDocument; fileName?: string }>({
  id: 'project.open', label: 'Open project', history: 'replace', internal: true,
  apply: (_c, { doc, fileName }) => ({
    project: {
      model: doc.model, analysis: { commands: doc.analysis.commands, cursor: doc.analysis.commands.length - 1 },
      layout: { gridlines: doc.gridlines, nextGridlineId: doc.nextGridlineId, levels: doc.levels, nextLevelId: doc.nextLevelId, underlays: doc.underlays, nextUnderlayId: doc.nextUnderlayId },
      report: { comboSet: doc.comboSet ?? EMPTY_COMBO_SET, sectionCuts: doc.sectionCuts ?? [], savedPlots: doc.savedPlots, nextSavedPlotId: doc.nextSavedPlotId },
    },
    replace: { display: doc.display, unitPrefs: doc.display.unitPrefs, activeSavedPlotId: doc.activeSavedPlotId, ...(fileName ? { fileName } : {}) },
  }),
})

/** Templates are written in N, m, s and show stress in MPa and force in kN, unless they say otherwise. */
/** A one-storey flat plate: 3 × 3 bays of 7 m, the slab one area object meshed when the model runs. */
export const FLAT_PLATE = { stories: 1, storyH: 4, baysX: 3, bayX: 7, baysY: 3, bayY: 7, mesh: 4, core: false, areas: true }

const SI: Pick<InitParams, 'units' | 'unitPrefs'> = { units: { length: 'm', force: 'N', time: 's' }, unitPrefs: { stress: 'MPa', force: 'kN' } }
const MM: Pick<InitParams, 'unitPrefs'> = { unitPrefs: { force: 'kN', stress: 'MPa' } }

export type TemplateSpec =
  | { name: 'momentCurvature' } | { name: 'cantilever'; params: CantileverParams } | { name: 'frame'; params: FrameParams }
  | { name: 'frame3d'; params: Parameters<typeof frame3dTemplate>[0] } | { name: 'plate'; params: Parameters<typeof plateTemplate>[0] }
  | { name: 'precastWall'; params: Partial<PrecastWallParams> } | { name: 'tower'; params: TowerParams }
  | { name: 'studBuilding'; params: Partial<StudBuildingParams> } | { name: 'studTests' } | { name: 'matFoundation' }
  | { name: 'precastFrame' } | { name: 'spreadFootings' } | { name: 'coreFooting' } | { name: 'strapFooting' } | { name: 'wallFooting'; params: WallFootingParams }
  | { name: 'bracedFrame'; params: BracedFrameParams } | { name: 'beam'; params: BeamParams } | { name: 'flatPlate' } | { name: 'irregularSlab' }
  /** `sheets`: the stored drawing set's hash, when it could be fetched (`putPdf`); its sheets become underlays. */
  | { name: 'rowhouse'; sheets?: string | null }
  | { name: 'grid'; params: GridTemplateParams; units?: BaseUnits }

export function templateInit(t: TemplateSpec): InitParams {
  const base = (r: { ndm: 2 | 3; ndf: number; writes: ModelWrite[]; analysisCommands: AnalysisCommand[]; gridlines?: GridlineEntity[]; levels?: LevelEntity[] }) =>
    ({ ndm: r.ndm, ndf: r.ndf, writes: r.writes, analysisCommands: r.analysisCommands, gridlines: r.gridlines, levels: r.levels })
  switch (t.name) {
    case 'momentCurvature': { const r = momentCurvatureTemplate(); return { ...base(r), gridlines: undefined, levels: undefined, ...SI } }
    case 'cantilever': { const r = cantileverTemplate(t.params); return { ...base(r), gridlines: undefined, levels: undefined, ...SI } }
    case 'frame': return { ...base(frameTemplate(t.params)), ...SI }
    case 'frame3d': return { ...base(frame3dTemplate(t.params)), gridlines: undefined, ...SI }
    case 'plate': { const r = plateTemplate(t.params); return { ...base(r), gridlines: undefined, levels: undefined, ...SI } }
    case 'precastWall': return { ...base(precastWallTemplate(t.params)), gridlines: undefined, ...SI }
    case 'tower': return { ...base(towerTemplate(t.params)), gridlines: undefined, ...SI }
    case 'matFoundation': return { ...base(matFoundationTemplate()), ...SI }
    case 'precastFrame': return { ...base(precastFrameTemplate()), ...SI }
    case 'spreadFootings': return { ...base(spreadFootingsTemplate()), ...SI }
    case 'coreFooting': return { ...base(coreFootingTemplate()), ...SI }
    case 'strapFooting': return { ...base(strapFootingTemplate()), ...SI }
    case 'wallFooting': return { ...base(wallFootingTemplate(t.params)), gridlines: undefined, ...SI }
    case 'bracedFrame': return { ...base(bracedFrameTemplate(t.params)), ...SI }
    case 'beam': return { ...base(beamTemplate(t.params)), levels: undefined, ...SI }
    case 'flatPlate': return { ...base(towerTemplate(FLAT_PLATE)), gridlines: undefined, ...SI }
    case 'irregularSlab': return { ...base(irregularSlabTemplate()), units: { length: 'ft', force: 'kip', time: 's' } }
    case 'studBuilding': { const r = studBuildingTemplate(t.params); return { ndm: 3, ndf: 6, units: { length: 'mm', force: 'N', time: 's' }, ...MM, writes: r.writes, analysisCommands: r.analysisCommands, levels: r.levels, gridlines: r.gridlines } }
    case 'studTests': { const r = loadPathTemplate(); return { ...base(r), units: r.units, ...MM } }
    case 'rowhouse': { const r = rowhouseTemplate(); return { ...base(r), units: r.units, ...MM, ...(t.sheets ? { underlays: r.underlays(t.sheets) } : {}) } }
    case 'grid': { const r = gridTemplate(t.params); return { ndm: t.params.ndm, ndf: t.params.ndm === 3 ? 6 : 3, units: t.units, gridlines: r.gridlines, levels: r.levels } }
  }
}

export const templateApply = op<TemplateSpec>({
  id: 'template.apply', label: 'New model from template', tip: 'Replace the project with a starter model', history: 'replace', internal: true,
  apply: (_c, t) => {
    try { const p = templateInit(t); return replaced(initProject(p), p.unitPrefs) } catch (e) { return { diagnostics: [error(e instanceof Error ? e.message : String(e))] } }
  },
})

/** The project as an annotated OpenSeesPy script (what File > Save writes); `display` is the view state saved with it. */
export const projectSave = op<{ display: ProjectDisplay; activeSavedPlotId?: number | null }, string>({
  id: 'project.save', label: 'Save project text', history: 'none', internal: true,
  validate: (c) => (c.project.model.config ? [] : [error('Create a model first.')]),
  apply: ({ project: { model, analysis, layout: l, report: r } }, p) => {
    const commands = analysis.commands.slice(0, analysis.cursor + 1)
    const doc: ProjectDocument = {
      model, analysis: { commands, cursor: commands.length - 1 },
      gridlines: l.gridlines, levels: l.levels, nextGridlineId: l.nextGridlineId, nextLevelId: l.nextLevelId, underlays: l.underlays, nextUnderlayId: l.nextUnderlayId,
      savedPlots: r.savedPlots, nextSavedPlotId: r.nextSavedPlotId, activeSavedPlotId: p.activeSavedPlotId ?? null,
      ...(r.comboSet.combos.length || r.comboSet.envelopes.length || Object.keys(r.comboSet.caseTypes).length ? { comboSet: structuredClone(r.comboSet) } : {}),
      ...(r.sectionCuts.length ? { sectionCuts: structuredClone(r.sectionCuts) } : {}),
      display: p.display,
    }
    return { output: serializeProject(doc) }
  },
})

export const projectExport = op<{ lang: 'py' | 'tcl' }, string>({
  id: 'project.export', label: 'Export script text', history: 'none', internal: true,
  validate: (c) => (c.project.model.config ? [] : [error('Create a model first.')]),
  apply: ({ project: { model, analysis } }, p) => ({ output: exportScript(model, analysis, p.lang) }),
})
