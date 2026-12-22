import { describe, expect, it } from 'vitest'
import { emptyModel, type Model } from '@/app/types/model'
import { applyModelWrite } from '@/app/lib/modelWrite'
import { DrawBatch } from '@/app/lib/editor/draw'
import { parseProject } from '@/app/lib/project/parse'
import { captureProject } from '@/app/lib/project/types'
import { DEFAULT_RESULTS_VIEW } from '@/app/types/resultsView'
import { DEFAULT_PLOT_VIEW } from '@/app/types/plotView'
import { executeOp, OPS, type OpId, type ParamsOf } from './registry'
import { initProject } from './project'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { OpContext, ProjectState } from './types'
import { COMMANDS } from '@/app/components/ribbon/commands'
import { wallOutline } from '@/app/lib/areas'
import { localAxesAngle } from '@/app/lib/editor/memberAxes'

const elastic = { eleType: 'ElasticBeamColumn', args: { A: 0.1, E: 200e9, G: 80e9, J: 1e-4, Iy: 1e-4, Iz: 2e-4 } }

/** A column and a beam: nodes 1 (0,0,0, fixed), 2 (0,0,3), 3 (6,0,3); elements 1 (column), 2 (beam); a Plain pattern 1. */
function frame(): Model {
  const b = new DrawBatch({ ...emptyModel(), config: { ndm: 3, ndf: 6 } })
  b.member(elastic, [0, 0, 0], [0, 0, 3]); b.member(elastic, [0, 0, 3], [6, 0, 3])
  b.support(1, [1, 2, 3, 4, 5, 6])
  return applyModelWrite(b.model, { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [] } })
}

const ctxOf = (model: Model, scene = { nodes: [] as number[], elements: [] as number[] }, project?: Partial<ProjectState>): OpContext => ({
  project: { ...initProject({ ndm: 3, ndf: 6 }), model, ...project },
  selection: { scene, entity: null, analysis: { index: null, insertAt: null }, previous: null },
  view: { kind: '3d' },
})

/** Run an operation and fold its result into the context, as the store would. */
function run<K extends OpId>(ctx: OpContext, id: K, params?: ParamsOf<K>): OpContext {
  const r = executeOp(ctx, id, params)
  expect(r.diagnostics?.filter((d) => d.severity === 'error') ?? []).toEqual([])
  const p = r.project ?? {}
  return {
    ...ctx,
    project: { ...ctx.project, ...(p.model ? { model: p.model } : {}), ...(p.analysis ? { analysis: p.analysis } : {}), layout: { ...ctx.project.layout, ...p.layout }, report: { ...ctx.project.report, ...p.report } },
    selection: { ...ctx.selection, ...(r.selection?.scene ? { scene: r.selection.scene } : {}) },
  }
}

describe('registry', () => {
  it('each operation is listed under its own id, with a history policy', () => {
    for (const [id, def] of Object.entries(OPS)) {
      expect(def.id).toBe(id)
      expect(['snapshot', 'cursor', 'replace', 'none']).toContain(def.history)
    }
  })

  it('every operation a user can run from the selection has a command', () => {
    const referenced = new Set(Object.values(COMMANDS).map((c) => c.op).filter(Boolean))
    const missing = (Object.keys(OPS) as OpId[]).filter((id) => !OPS[id].internal && !referenced.has(id))
    expect(missing).toEqual([])
  })

  it('every command op exists', () => {
    for (const c of Object.values(COMMANDS)) if (c.op) expect(OPS).toHaveProperty([c.op])
  })
})

describe('edit operations', () => {
  it('move, copy and mirror report their created entities', () => {
    let ctx = ctxOf(frame())
    ctx = run(ctx, 'edit.move', { nodes: [], elements: [2], offset: [0, 0, 1] })
    expect(ctx.project.model.nodes.get(3)!.coords).toEqual([6, 0, 4])
    const r = executeOp(ctx, 'edit.copy', { nodes: [], elements: [1, 2], offset: [6, 0, 0], count: 1 })
    expect(r.output?.elements).toHaveLength(2)
    expect(r.refs?.created.filter((x) => x.kind === 'element')).toHaveLength(2)
  })

  it('copies the selection to the stories picked, each copy spanning its own story', () => {
    const levels = [{ id: 1, label: 'L1', height: 3 }, { id: 2, label: 'L2', height: 3 }, { id: 3, label: 'L3', height: 4 }]
    const ctx = ctxOf(frame(), undefined, { layout: { ...initProject({ ndm: 3, ndf: 6 }).layout, levels, nextLevelId: 4 } })
    // The selection's own story (L1) is skipped; L3 is taller, so its column stretches from 6 to 10.
    const c = run(ctx, 'edit.copy', { nodes: [], elements: [1, 2], stories: [0, 1, 2] })
    const m = c.project.model, at = (id: number) => m.elements.get(id)!.nodes.map((n) => m.nodes.get(n)!.coords)
    expect(m.elements.size).toBe(6)
    expect([3, 4, 5, 6].map(at)).toEqual([[[0, 0, 3], [0, 0, 6]], [[0, 0, 6], [6, 0, 6]], [[0, 0, 6], [0, 0, 10]], [[0, 0, 10], [6, 0, 10]]])
    expect(m.fixes.size).toBe(1) // the copies stand on the story below, not on new supports
    // A selection whose top is on no level has no story to copy from.
    const off = run(ctx, 'edit.move', { nodes: [], elements: [2], offset: [0, 0, 0.5] })
    expect(executeOp(off, 'edit.copy', { nodes: [], elements: [2], stories: [1] }).diagnostics?.[0].message).toMatch(/not on a level/)
    expect(executeOp(ctx, 'edit.copy', { nodes: [], elements: [2], stories: [] }).diagnostics?.[0].param).toBe('stories')
  })

  it('checks parameters before doing anything', () => {
    const ctx = ctxOf(frame())
    expect(executeOp(ctx, 'edit.copy', { nodes: [], elements: [1], offset: [1, 0, 0], count: 500 }).diagnostics?.[0].param).toBe('count')
    expect(executeOp(ctx, 'edit.move', { nodes: [], elements: [], offset: [1, 0, 0] }).project).toBeUndefined()
    expect(executeOp(ctx, 'edit.divide', { elements: [2], n: 1 }).diagnostics?.[0].message).toMatch(/Parts/)
  })

  it('divide selects the parts; delete clears the selection', () => {
    let ctx = run(ctxOf(frame()), 'edit.divide', { elements: [2], n: 3 })
    expect(ctx.selection.scene.elements).toHaveLength(3)
    ctx = run(ctx, 'edit.delete')
    expect(ctx.project.model.elements.size).toBe(1)
    expect(ctx.selection.scene).toEqual({ nodes: [], elements: [] })
  })

  it('runs from the selection only when enabled', () => {
    expect(executeOp(ctxOf(frame()), 'edit.delete').diagnostics?.[0].message).toMatch(/Select/)
    expect(executeOp(ctxOf(frame(), { nodes: [3], elements: [] }), 'edit.delete').project?.model?.nodes.has(3)).toBe(false)
  })

  it('loads and supports', () => {
    let ctx = run(ctxOf(frame()), 'assign.nodalLoad', { pattern: 1, nodes: [3], values: [1, 0, 0, 0, 0, 0] })
    ctx = run(ctx, 'assign.memberLoad', { pattern: 1, elements: [2], w: { wy: 0, wz: -5, wx: 0 } })
    expect(ctx.project.model.patterns.get(1)!.children).toHaveLength(2)
    expect(executeOp(ctx, 'assign.nodalLoad', { pattern: 9, nodes: [3], values: [1, 0, 0, 0, 0, 0] }).diagnostics?.[0].param).toBe('pattern')
    ctx = run(ctx, 'assign.support', { nodes: [3], preset: 'pinned' })
    expect(ctx.project.model.fixes.get(3)!.dofs).toEqual([1, 2, 3])
    ctx = run(ctx, 'support.remove', { nodes: [3] })
    expect(ctx.project.model.fixes.has(3)).toBe(false)
  })
})

describe('draw operations', () => {
  it('a member reuses the nodes it lands on and reports them', () => {
    const r = executeOp(ctxOf(frame()), 'draw.member', { template: elastic, a: [6, 0, 3], b: [6, 0, 0] })
    expect(r.output).toHaveLength(1)
    expect(r.refs?.reused).toEqual([{ kind: 'node', id: 3 }])
    expect(r.refs?.created.filter((x) => x.kind === 'node')).toHaveLength(1)
  })

  it('draws on every story in one operation', () => {
    const levels = [{ id: 1, label: 'L1', height: 3 }, { id: 2, label: 'L2', height: 3 }]
    const ctx = ctxOf({ ...emptyModel(), config: { ndm: 3, ndf: 6 } }, undefined, { layout: { ...initProject({ ndm: 3, ndf: 6 }).layout, levels, nextLevelId: 3 } })
    const r = executeOp(ctx, 'draw.member', { template: elastic, a: [0, 0, 0], b: [0, 0, 3], story: { from: 0, to: [0, 1] } })
    expect(r.output).toHaveLength(2)
    expect([...r.project!.model!.nodes.values()].map((n) => n.coords[2]).sort()).toEqual([0, 3, 6])
  })

  it('a second identical member is nothing new', () => {
    const r = executeOp(ctxOf(frame()), 'draw.member', { template: elastic, a: [0, 0, 0], b: [0, 0, 3] })
    expect(r.project).toBeUndefined()
    expect(r.message).toMatch(/Nothing new/)
  })
})

describe('layout, analysis and report operations', () => {
  it('ids come from each domain’s own counter', () => {
    let ctx = ctxOf(frame())
    ctx = run(ctx, 'level.add', { entity: { label: 'L1', height: 3 } })
    ctx = run(ctx, 'grid.add', { entity: { label: 'A', start: [0, 0], end: [0, 10] } })
    expect(ctx.project.layout.levels[0].id).toBe(1)
    expect(ctx.project.layout.nextLevelId).toBe(2)
    expect(ctx.project.layout.gridlines[0].id).toBe(1)
  })

  it('analysis insert, move and delete keep the cursor right', () => {
    const cmd = (n: number) => ({ id: `c${n}` }) as never
    let ctx = run(ctxOf(frame()), 'analysis.push', { command: cmd(1) })
    ctx = run(ctx, 'analysis.push', { command: cmd(2) })
    ctx = run(ctx, 'analysis.insert', { command: cmd(3), at: 0 })
    expect(ctx.project.analysis.commands.map((c) => (c as unknown as { id: string }).id)).toEqual(['c3', 'c1', 'c2'])
    expect(ctx.project.analysis.cursor).toBe(2)
    ctx = run(ctx, 'analysis.undo')
    expect(ctx.project.analysis.cursor).toBe(1)
    ctx = run(ctx, 'analysis.delete', { index: 0 })
    expect(ctx.project.analysis.cursor).toBe(0)
  })

  it('analysis.toggleAll enables or disables every command, and changes nothing when they already are', () => {
    const cmd = (n: number, disabled?: true) => ({ type: 'ANALYSIS_BLOCK', id: `c${n}`, disabled }) as unknown as AnalysisCommand
    let ctx = run(ctxOf(frame()), 'analysis.set', { commands: [cmd(1), cmd(2, true), cmd(3)] })
    const states = () => ctx.project.analysis.commands.map((c) => !!c.disabled)
    ctx = run(ctx, 'analysis.toggleAll', { disabled: true })
    expect(states()).toEqual([true, true, true])
    const before = ctx.project.analysis
    ctx = run(ctx, 'analysis.toggleAll', { disabled: true })
    expect(ctx.project.analysis).toBe(before)
    ctx = run(ctx, 'analysis.toggleAll', { disabled: false })
    expect(states()).toEqual([false, false, false])
    expect(ctx.project.analysis.cursor).toBe(2)
  })

  it('analysis.set replaces the sequence with the cursor on its last command', () => {
    const cmd = (n: number) => ({ id: `c${n}` }) as never
    let ctx = run(ctxOf(frame()), 'analysis.push', { command: cmd(1) })
    ctx = run(ctx, 'analysis.set', { commands: [cmd(2), cmd(3)] })
    expect(ctx.project.analysis.commands.map((c) => (c as unknown as { id: string }).id)).toEqual(['c2', 'c3'])
    expect(ctx.project.analysis.cursor).toBe(1)
  })
})

describe('project operations', () => {
  it('template, edit, combos and save: the text opens to the same project', () => {
    const r0 = executeOp(ctxOf(emptyModel()), 'template.apply', { name: 'frame', params: { stories: 2, storyH: 3, bays: 2, bayW: 6, eleType: 'elasticBeamColumn', base: 'fixed' } })
    let ctx: OpContext = { ...ctxOf(emptyModel()), project: r0.project as ProjectState }
    ctx = run(ctx, 'edit.copy', { nodes: [], elements: [1], offset: [0, 0, 0], count: 1 })
    ctx = run(ctx, 'combos.set', { patch: { combos: [{ id: 1, name: 'ULS', factors: {} }], nextId: 2 } })
    const display = captureProject({
      model: ctx.project.model, analysisHistory: ctx.project.analysis, gridlines: [], levels: [], nextGridlineId: 1, nextLevelId: 1, savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null,
      viewSettings: {}, unitPrefs: {}, hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW,
    }).display
    const text = executeOp(ctx, 'project.save', { display }).output!
    const parsed = parseProject(text)
    expect(parsed.project).toBeTruthy()
    const opened = executeOp(ctxOf(emptyModel()), 'project.open', { doc: parsed.project! })
    expect(opened.project?.model?.elements.size).toBe(ctx.project.model.elements.size)
    expect(opened.project?.report?.comboSet?.combos).toHaveLength(1)
    expect(opened.replace?.display).toBeTruthy()
  })

  it('a template that fails returns a diagnostic, not an exception', () => {
    const r = executeOp(ctxOf(emptyModel()), 'template.apply', { name: 'studBuilding', params: { stories: -1 } as never })
    expect(r.project === undefined || r.diagnostics === undefined).toBe(true)
  })
})

describe('area objects', () => {
  /** A 3D model with plate section 1 and a Plain pattern 1. */
  const plate = (): Model => {
    let m: Model = { ...emptyModel(), config: { ndm: 3, ndf: 6 } }
    m = applyModelWrite(m, { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: 30e3, nu: 0.2, h: 0.2, rho: 0 }, children: [] } })
    return applyModelWrite(m, { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [] } })
  }
  const template = { secTag: 1, meshSize: 1, shellType: 'quad' as const }

  it('draws an area through an outline, edits its mesh and pressure, cuts and removes openings', () => {
    let c = run(ctxOf(plate()), 'draw.area', { template, points: [[0, 0, 3], [6, 0, 3], [6, 4, 3], [0, 4, 3]] })
    const area = [...c.project.model.elements.values()].find((e) => e.eleType === 'area')!
    expect(area).toMatchObject({ nodes: [1, 2, 3, 4], args: { secTag: 1, meshSize: 1, shellType: 'quad' } })
    c = run(c, 'area.update', { id: area.id, args: { meshSize: 2, label: 'Roof' }, pressures: { 1: -5 } })
    expect(c.project.model.elements.get(area.id)!.args).toMatchObject({ meshSize: 2, label: 'Roof' })
    expect(c.project.model.patterns.get(1)!.children).toEqual([{ kind: 'eleLoad', args: { eleTags: [area.id], loadType: 'Shell pressure', pressure: -5 } }])
    c = run(c, 'area.update', { id: area.id, args: {}, pressures: { 1: undefined } })
    expect(c.project.model.patterns.get(1)!.children).toEqual([])
    c = run(c, 'area.opening', { id: area.id, points: [[2, 1, 3], [4, 1, 3], [4, 3, 3], [2, 3, 3]] })
    expect(c.project.model.elements.get(area.id)).toMatchObject({ nodes: [1, 2, 3, 4, 5, 6, 7, 8], args: { openings: [4] } })
    c = run(c, 'area.clearOpenings', { id: area.id })
    expect(c.project.model.elements.get(area.id)!.nodes).toEqual([1, 2, 3, 4])
    expect(c.project.model.elements.get(area.id)!.args.openings).toBeUndefined()
  })

  it('draws a wall from a plan line, standing on the level below, on every story', () => {
    const levels = [{ id: 1, label: 'L1', height: 3 }, { id: 2, label: 'L2', height: 4 }]
    const ctx = ctxOf(plate(), undefined, { layout: { ...initProject({ ndm: 3, ndf: 6 }).layout, levels, nextLevelId: 3 } })
    const points = wallOutline([0, 0, 7], [5, 0, 7], 3, 7)
    expect(points).toEqual([[0, 0, 3], [5, 0, 3], [5, 0, 7], [0, 0, 7]])
    const c = run(ctx, 'draw.area', { template, points, story: { from: 1, to: [0, 1] } })
    const walls = [...c.project.model.elements.values()].filter((e) => e.eleType === 'area')
    const zs = (id: number) => walls.find((w) => w.id === id)!.nodes.map((n) => c.project.model.nodes.get(n)!.coords[2])
    expect(walls.map((w) => zs(w.id))).toEqual([[0, 0, 3, 3], [3, 3, 7, 7]])
    expect(c.project.model.nodes.size).toBe(6) // the walls share their L1 edge
  })

  it('refuses an opening outside the area or off its plane, and an area without a plate section', () => {
    const c = run(ctxOf(plate()), 'draw.area', { template, points: [[0, 0, 0], [6, 0, 0], [6, 4, 0], [0, 4, 0]] })
    const id = [...c.project.model.elements.values()].find((e) => e.eleType === 'area')!.id
    expect(executeOp(c, 'area.opening', { id, points: [[5, 1, 0], [8, 1, 0], [8, 3, 0]] }).diagnostics?.[0].message).toMatch(/inside the area/)
    expect(executeOp(c, 'area.opening', { id, points: [[1, 1, 0], [2, 1, 1], [2, 2, 0]] }).diagnostics?.[0].message).toMatch(/plane/)
    expect(executeOp(c, 'draw.area', { template: { ...template, secTag: 9 }, points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] }).diagnostics?.[0].message).toMatch(/ElasticMembranePlateSection/)
  })
})

describe('springs and auto mesh', () => {
  it('assigns and removes soil springs on members, frame auto mesh, and node springs', () => {
    let c = run(ctxOf(frame()), 'assign.soil', { elements: [2], kind: 'line', spring: { k: 50, behavior: 'compression', dir: 'z' } })
    expect(c.project.model.elements.get(2)!.args.soil).toEqual({ k: 50, behavior: 'compression', dir: 'z' })
    expect(executeOp(c, 'assign.soil', { elements: [2], kind: 'area', spring: { k: 50, behavior: 'linear' } }).diagnostics?.[0].message).toMatch(/areas or shells/)
    c = run(c, 'assign.soil', { elements: [2], kind: 'line', spring: null })
    expect(c.project.model.elements.get(2)!.args.soil).toBeUndefined()
    c = run(c, 'assign.frameMesh', { elements: [1, 2], atIntersections: true, maxLength: 1 })
    expect(c.project.model.elements.get(2)!.args.autoMesh).toEqual({ atIntersections: true, maxLength: 1 })
    c = run(c, 'assign.frameMesh', { elements: [1], atIntersections: false, off: true })
    expect(c.project.model.elements.get(1)!.args.autoMesh).toBeUndefined()
    const before = c.project.model
    c = run(c, 'assign.nodeSpring', { nodes: [3], k: 1e4, dir: 'z', behavior: 'compression' })
    const spring = [...c.project.model.elements.values()].find((e) => e.eleType === 'zeroLength')!
    const ground = spring.nodes[0]
    expect(before.nodes.has(ground)).toBe(false)
    expect(c.project.model.nodes.get(ground)!.coords).toEqual(c.project.model.nodes.get(3)!.coords)
    expect(c.project.model.fixes.get(ground)!.dofs).toEqual([1, 2, 3, 4, 5, 6])
    expect(c.project.model.materials.get((spring.args.mat as number[])[0])).toMatchObject({ matType: 'ENT', args: { e: 1e4 }, usage: 'force-deformation' })
    expect(spring.args.dir).toEqual([3])
  })
})

describe('end releases and offsets', () => {
  const transf = (c: OpContext, id: number) => c.project.model.geomTransfs.get(Number(c.project.model.elements.get(id)!.args.transfTag))!
  it('assigns and clears releases on elastic members only', () => {
    let c = run(ctxOf(frame()), 'assign.releases', { elements: [1, 2], z: 2, y: 0 })
    expect(c.project.model.elements.get(2)!.args).toMatchObject({ releasez: 2 })
    expect(c.project.model.elements.get(2)!.args.releasey).toBeUndefined()
    c = run(c, 'assign.releases', { elements: [2], z: 0, y: 0 })
    expect(c.project.model.elements.get(2)!.args.releasez).toBeUndefined()
    expect(c.project.model.elements.get(1)!.args.releasez).toBe(2)
  })

  it('offsets members from the joint sizes, by length, and removes them', () => {
    const model = frame(), unchanged = model.geomTransfs.size
    let c = run(ctxOf(model), 'assign.offsets', { elements: [1, 2], mode: 'auto', factor: 1 })
    // The beam reaches the column's face along global X (the column's local z half-depth); the column stops under the beam's soffit.
    const hz = Math.sqrt(12 * 1e-4 / 0.1) / 2
    expect(transf(c, 2).args.dI).toEqual([Number(hz.toPrecision(12)), 0, 0])
    expect(transf(c, 2).args.dJ).toEqual([0, 0, 0])
    expect(transf(c, 2).args.vecxz).toEqual([0, 0, 1])
    expect(transf(c, 1).args).toMatchObject({ dI: [0, 0, 0], dJ: [0, 0, -Number(hz.toPrecision(12))], vecxz: [1, 0, 0] })
    c = run(c, 'assign.offsets', { elements: [2], mode: 'length', lengthI: 0.2, lengthJ: 0.3 })
    expect(transf(c, 2).args).toMatchObject({ dI: [0.2, 0, 0], dJ: [-0.3, 0, 0] })
    expect(executeOp(c, 'assign.offsets', { elements: [2], mode: 'length', lengthI: 3, lengthJ: 3 }).diagnostics?.[0].message).toMatch(/less than a tenth/)
    c = run(c, 'assign.offsets', { elements: [1, 2], mode: 'none' })
    expect(transf(c, 1).args.dI).toBeUndefined()
    expect(transf(c, 2).args.dI).toBeUndefined()
    expect(c.project.model.geomTransfs.size).toBe(unchanged)
  })

  it('keeps end i\'s offset and release on the first piece and end j\'s on the last when dividing', () => {
    let c = run(ctxOf(frame()), 'assign.offsets', { elements: [2], mode: 'length', lengthI: 0.2, lengthJ: 0.3 })
    c = run(c, 'assign.releases', { elements: [2], z: 3 })
    c = run(c, 'edit.divide', { elements: [2], n: 3 })
    const pieces = c.selection.scene.elements.map((id) => c.project.model.elements.get(id)!)
    expect(pieces.map((e) => e.args.releasez)).toEqual([1, undefined, 2])
    const t = pieces.map((e) => c.project.model.geomTransfs.get(Number(e.args.transfTag))!.args)
    expect(t.map((a) => [a.dI, a.dJ])).toEqual([[[0.2, 0, 0], [0, 0, 0]], [undefined, undefined], [[0, 0, 0], [-0.3, 0, 0]]])
  })

  it('mirrors a copied member\'s offsets', () => {
    let c = run(ctxOf(frame()), 'assign.offsets', { elements: [2], mode: 'length', lengthI: 0.2, lengthJ: 0.3 })
    c = run(c, 'edit.mirror', { nodes: [], elements: [2], axis: 0, at: 0 })
    const copy = [...c.project.model.elements.values()].find((e) => e.id > 2)!
    expect(c.project.model.geomTransfs.get(Number(copy.args.transfTag))!.args).toMatchObject({ dI: [-0.2, 0, 0], dJ: [0.3, 0, 0] })
  })
})

describe('local axes', () => {
  const transfOf = (c: OpContext, id: number) => c.project.model.geomTransfs.get(Number(c.project.model.elements.get(id)!.args.transfTag))!
  const angleOf = (c: OpContext, id: number) => localAxesAngle(c.project.model, c.project.model.elements.get(id)!)

  it('turns a column about its axis by an angle, and back to the default', () => {
    let c = run(ctxOf(frame()), 'assign.localAxes', { elements: [1], angle: 90 })
    expect(transfOf(c, 1).args.vecxz).toEqual([0, 1, 0])
    expect(angleOf(c, 1)).toBe(90)
    expect(angleOf(c, 2)).toBe(0)
    expect(c.project.model.geomTransfs.size).toBe(2) // the column's old transformation is no longer used
    c = run(c, 'assign.localAxes', { elements: [1], angle: 0 })
    expect(transfOf(c, 1).args.vecxz).toEqual([1, 0, 0])
    c = run(c, 'assign.localAxes', { elements: [1], vecxz: [-1, 1, 0] })
    expect(angleOf(c, 1)).toBe(135)
  })

  it('keeps the transformation\'s offsets and type, and shares a matching one', () => {
    let c = run(ctxOf(frame()), 'assign.offsets', { elements: [2], mode: 'length', lengthI: 0.2, lengthJ: 0.3 })
    c = run(c, 'assign.localAxes', { elements: [2], angle: 30 })
    expect(transfOf(c, 2)).toMatchObject({ transfType: transfOf(ctxOf(frame()), 2).transfType, args: { dI: [0.2, 0, 0], dJ: [-0.3, 0, 0] } })
    expect(angleOf(c, 2)).toBe(30)
    const n = c.project.model.geomTransfs.size
    c = run(c, 'assign.localAxes', { elements: [2], angle: 30 })
    expect(c.project.model.geomTransfs.size).toBe(n)
  })

  it('re-expresses member loads so they keep their global direction', () => {
    let c = run(ctxOf(frame()), 'assign.memberLoad', { pattern: 1, elements: [1, 2], w: { wy: 0, wz: -10, wx: 0 } })
    c = run(c, 'assign.localAxes', { elements: [2], angle: 90 })
    const loads = c.project.model.patterns.get(1)!.children.map((ch) => ch.args)
    expect(loads).toEqual([expect.objectContaining({ eleTags: [1], wy: 0, wz: -10 }), expect.objectContaining({ eleTags: [2], wy: -10, wz: 0, wx: 0 })])
    c = run(c, 'assign.localAxes', { elements: [2], angle: 0 })
    expect(c.project.model.patterns.get(1)!.children.map((ch) => ch.args)).toEqual([expect.objectContaining({ eleTags: [1, 2], wy: 0, wz: -10 })])
  })

  it('changes nothing (no undo step) when the members already have those axes', () => {
    const c = ctxOf(frame())
    const r = executeOp(c, 'assign.localAxes', { elements: [1, 2], angle: 0 })
    expect(r.project).toBeUndefined()
    expect(r.diagnostics?.[0]).toMatchObject({ severity: 'warning', message: expect.stringMatching(/already/) })
  })

  it('skips a vecxz along the member, and refuses 2D models', () => {
    const r = executeOp(ctxOf(frame()), 'assign.localAxes', { elements: [1], vecxz: [0, 0, 2] })
    expect(r.diagnostics?.[0].message).toMatch(/parallel/)
    const b = new DrawBatch({ ...emptyModel(), config: { ndm: 2, ndf: 3 } })
    b.member({ eleType: 'ElasticBeamColumn', args: { A: 0.1, E: 200e9, Iz: 2e-4 } }, [0, 0, 0], [6, 0, 0])
    expect(executeOp(ctxOf(b.model), 'assign.localAxes', { elements: [1], angle: 90 }).diagnostics?.[0]).toMatchObject({ severity: 'error' })
  })
})

describe('model tables', () => {
  it('applies a paste as one step, reports bad rows as warnings, and deletes rows', () => {
    let c = ctxOf(frame())
    const r = executeOp(c, 'table.edit', { table: 'nodes', edits: [{ key: 'n:2', values: { z: 4 } }, { key: null, values: { x: 6, y: 0, z: 0, support: 'fixed' } }, { key: 'n:3', values: { support: 'abc' } }] })
    expect(r.diagnostics).toEqual([{ severity: 'warning', message: expect.stringMatching(/^Row 3: Restraint/) }])
    expect(r.message).toMatch(/^Updated 1, added 1 rows\./)
    c = run(c, 'table.edit', { table: 'nodes', edits: [{ key: 'n:2', values: { z: 4 } }] })
    expect(c.project.model.nodes.get(2)!.coords).toEqual([0, 0, 4])
    c = run(c, 'table.edit', { table: 'members', deletes: ['e:2'] })
    expect(c.project.model.elements.has(2)).toBe(false)
  })
})

describe('mass source', () => {
  it('sets and clears the mass source, rejecting a bad g or a missing pattern', () => {
    let c = ctxOf(frame())
    expect(executeOp(c, 'massSource.set', { massSource: { patterns: [{ id: 1, factor: 1 }], g: 0, lateralOnly: true } }).diagnostics?.[0].severity).toBe('error')
    expect(executeOp(c, 'massSource.set', { massSource: { patterns: [{ id: 5, factor: 1 }], g: 9.81, lateralOnly: true } }).diagnostics?.[0].message).toMatch(/Pattern 5/)
    c = run(c, 'massSource.set', { massSource: { patterns: [{ id: 1, factor: 0.5 }], g: 9.81, lateralOnly: false } })
    expect(c.project.model.massSource).toEqual({ patterns: [{ id: 1, factor: 0.5 }], g: 9.81, lateralOnly: false })
    // Without patterns g is unused; kinds of mass left out or horizontal only still make a source, nothing at all clears it.
    c = run(c, 'massSource.set', { massSource: { patterns: [], g: NaN, lateralOnly: false, exclude: ['shells', 'nodes'] } })
    expect(c.project.model.massSource).toEqual({ patterns: [], g: 0, lateralOnly: false, exclude: ['nodes', 'shells'] })
    expect(executeOp(c, 'massSource.set', { massSource: { patterns: [], g: 0, lateralOnly: false, exclude: ['walls' as never] } }).diagnostics?.[0].message).toMatch(/walls/)
    c = run(c, 'massSource.set', { massSource: { patterns: [], g: 0, lateralOnly: false } })
    expect(c.project.model.massSource).toBeUndefined()
    c = run(c, 'massSource.set', { massSource: { patterns: [{ id: 1, factor: 1 }], g: 9.81, lateralOnly: true } })
    c = run(c, 'massSource.set', { massSource: null })
    expect(c.project.model.massSource).toBeUndefined()
  })
})
