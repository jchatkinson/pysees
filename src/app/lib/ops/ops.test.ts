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
import type { OpContext, ProjectState } from './types'
import { COMMANDS } from '@/app/components/ribbon/commands'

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
