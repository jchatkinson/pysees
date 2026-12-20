/* eslint-disable @typescript-eslint/no-explicit-any -- JSON replies are read by path in assertions */
import { describe, expect, it } from 'vitest'
import { callTool, TOOLS, toolList } from './index'
import { MemoryHost } from './memoryHost'
import { parseMotion } from './tools/motion'
import { llmsTxt } from './llmsTxt'

/** Calls a tool and returns its JSON, failing the test on an error answer. */
async function call(h: MemoryHost, name: string, args: unknown = {}): Promise<any> {
  const r = await callTool(h, name, args)
  if (r.isError) throw new Error(`${name}: ${r.content.map((c) => ('text' in c ? c.text : '')).join(' ')}`)
  const text = r.content.find((c) => c.type === 'text')
  return text && 'text' in text ? JSON.parse(text.text) : null
}
const callErr = async (h: MemoryHost, name: string, args: unknown = {}) => { const r = await callTool(h, name, args); expect(r.isError).toBe(true); return r.content.map((c) => ('text' in c ? c.text : '')).join(' ') }

const COLUMN = { type: 'ElasticBeamColumn', args: { A: 0.09, E: 25e6, G: 10e6, J: 1.1e-3, Iy: 6.75e-4, Iz: 6.75e-4 } }

/** A one-bay 3D portal frame (kN, m): two 3 m columns, a 6 m beam, fixed bases. */
async function portal(h: MemoryHost) {
  await call(h, 'new_model', { ndm: 3, units: { length: 'm', force: 'kN' } })
  await call(h, 'set_layout', { x: [6], y: [5], stories: [3] })
  const cols = await call(h, 'draw_members', { ...COLUMN, members: [{ from: { grid: ['1', 'A'] }, to: { grid: ['1', 'A'], level: 'L1' } }, { from: { grid: ['2', 'A'] }, to: { grid: ['2', 'A'], level: 'L1' } }] })
  const beam = await call(h, 'draw_members', { ...COLUMN, members: [{ from: { grid: ['1', 'A'], level: 'L1' }, to: [6, 0, '3000 mm'] }] })
  await call(h, 'assign', { what: 'support', target: { box: [[-1, -1, 0], [10, 10, 0]] }, preset: 'fixed' })
  return { cols: cols.elements as number[], beam: beam.elements as number[] }
}

describe('LLM tools', () => {
  it('the companion ships the current tool list (bridge/src/tools.json; update with vitest -u)', async () => {
    await expect(`${JSON.stringify(toolList(), null, 1)}\n`).toMatchFileSnapshot('../../../../bridge/src/tools.json')
  })

  it('the site serves the current llms.txt (public/llms.txt; update with vitest -u)', async () => {
    await expect(llmsTxt()).toMatchFileSnapshot('../../../../public/llms.txt')
  })

  it('lists every tool with a JSON schema and unique name', () => {
    const list = toolList()
    expect(new Set(list.map((t) => t.name)).size).toBe(TOOLS.length)
    for (const t of list) { expect(t.inputSchema.type).toBe('object'); expect(t.description.length).toBeGreaterThan(20) }
  })

  it('builds a portal frame, loads it, runs it and reads reactions that balance the load', async () => {
    const h = new MemoryHost()
    expect((await call(h, 'status')).model).toMatch(/no model/)
    const { cols, beam } = await portal(h)
    expect(cols).toHaveLength(2)
    expect(beam).toHaveLength(1)
    const d = await call(h, 'describe_model')
    expect(d.units).toEqual({ length: 'm', force: 'kN', time: 's' })
    expect(d.elementsByType.ElasticBeamColumn).toBe(3)
    expect(d.supports['dofs 1,2,3,4,5,6']).toBe(2)

    // Loads: a pattern by define, a lateral nodal load in kN given in N, a member load.
    await call(h, 'define', { script: "ops.timeSeries('Linear', 1)\nops.pattern('Plain', 1, 1)" })
    const top = (await call(h, 'find', { target: { box: [[0, 0, 3], [0, 0, 3]] } })).nodes
    expect(top).toHaveLength(1)
    await call(h, 'loads', { action: 'nodal', pattern: 1, target: { nodes: top }, values: ['10000 N', 0, 0, 0, 0, 0] })
    await call(h, 'loads', { action: 'member', pattern: 1, target: { kind: 'beams' }, wz: -5 })
    const loads = await call(h, 'list', { kind: 'loads', pattern: 1 })
    expect(loads.total).toBe(2)

    await call(h, 'set_analysis', { blocks: [{ block: 'whole-model-recorder' }, { block: 'run-gravity-analysis', params: { patterns: [1] } }] })
    const chk = await call(h, 'check')
    expect(chk.errors).toEqual([])
    expect(chk.lint).toEqual([])
    const run = await call(h, 'run')
    expect(run.status).toBe('done')

    const sum = await call(h, 'results_summary')
    const reactions = await call(h, 'reactions')
    const comps = Object.keys(reactions.sum)
    // Sum of reactions balances the 10 kN lateral load and the 30 kN on the beam (local z of a beam along X is global... check total).
    const fx = reactions.sum[comps[0]], fz = reactions.sum[comps[2]]
    expect(fx).toBeCloseTo(-10, 6)
    expect(Math.abs(fz)).toBeCloseTo(30, 6)
    expect(sum.maxDisplacement).toBeDefined()
    expect(sum.at.case).toBe(sum.cases[0].id)

    const forces = await call(h, 'member_forces', { target: { kind: 'columns' } })
    expect(forces.rows).toHaveLength(2)
    const disp = await call(h, 'displacements', { top: 1 })
    expect(disp.rows).toHaveLength(1)

    // An edit makes the results stale; undo goes back.
    const rev = (await call(h, 'status')).revision
    await call(h, 'edit', { action: 'move', target: { elements: beam }, offset: [0, 0, 0.5] })
    expect((await call(h, 'status')).results).toBe('stale')
    expect((await call(h, 'undo')).undone).toHaveLength(1)
    expect((await call(h, 'status')).revision).toBeGreaterThan(rev)
  })

  it('define: materials, a fiber section and a pattern\'s loads; an error applies nothing', async () => {
    const h = new MemoryHost()
    await portal(h)
    const before = h.project().model
    const r = await call(h, 'define', { script: `
fy = 350e3
uniaxialMaterial('Steel02', 1, fy, 200e6, 0.01, 18, 0.925, 0.15)
ops.uniaxialMaterial('Concrete01', 2, -30e3, -0.002, -6e3, -0.005)
ops.section('Fiber', 1, '-GJ', 1e4)
ops.patch('rect', 2, 10, 10, -0.2, -0.2, 0.2, 0.2)
ops.layer('straight', 1, 3, 0.0005, -0.15, -0.15, -0.15, 0.15)
` })
    expect(r.written.materials).toEqual([1, 2])
    expect(r.written.sections).toEqual([1])
    expect(r.written.fibersPatchesLayers).toBe(2)
    expect(h.project().model.sections.get(1)!.children).toHaveLength(2)
    const e = await callErr(h, 'define', { script: "ops.uniaxialMaterial('Elastic', 5, 200e6)\nops.element('nosuch', 99, 1, 2)" })
    expect(e).toMatch(/Nothing was applied/)
    expect(h.project().model.materials.has(5)).toBe(false)
    expect(h.project().model.materials.size).toBe(before.materials.size + 2)
  })

  it('draw_members copyTo draws on the level given and repeats on the others', async () => {
    const h = new MemoryHost()
    await call(h, 'new_model', { ndm: 3, units: { length: 'm', force: 'kN' } })
    await call(h, 'set_layout', { x: [6], y: [5], stories: [3.5, 3] })
    await call(h, 'draw_members', { ...COLUMN, members: [{ from: { grid: ['1', 'A'] }, to: { grid: ['1', 'A'], level: 'L1' } }], copyTo: ['L2'], fromLevel: 'L1' })
    expect([...h.project().model.nodes.values()].map((n) => n.coords[2]).sort()).toEqual([0, 3.5, 6.5])
  })

  it('modes: periods and mass ratios of a frame with masses', async () => {
    const h = new MemoryHost()
    await portal(h)
    const top = (await call(h, 'find', { target: { box: [[0, 0, 3], [6, 0, 3]] } })).nodes
    await call(h, 'define', { script: top.map((n: number) => `ops.mass(${n}, 10, 10, 10, 0, 0, 0)`).join('\n') })
    await call(h, 'set_analysis', { blocks: [{ block: 'whole-model-recorder' }, { block: 'run-eigen-analysis', params: { numEigen: 3 } }] })
    expect((await call(h, 'run')).status).toBe('done')
    const m = await call(h, 'modes')
    expect(m.modes).toHaveLength(3)
    expect(m.modes[0].period).toBeGreaterThan(0)
    expect(m.modes[2].cumulative.length).toBeGreaterThan(0)
  })

  it('arguments: units, unknown values and replacing a model ask or fail clearly', async () => {
    const h = new MemoryHost()
    await portal(h)
    expect(await callErr(h, 'set_layout', { x: ['6 kN'] })).toMatch(/x\[0\]/)
    expect(await callErr(h, 'assign', { what: 'support', target: { kind: 'nope' } })).toMatch(/kind: one of/)
    expect(await callErr(h, 'draw_members', { property: 'missing', members: [] })).toMatch(/No frame property/)
    h.answer = false
    expect(await callErr(h, 'apply_template', { name: 'frame' })).toMatch(/declined/)
    expect(h.confirms).toHaveLength(1)
    h.answer = true
    const t = await call(h, 'apply_template', { name: 'frame', params: { stories: 2 } })
    expect(t.template).toBe('frame')
    expect((await call(h, 'describe_model')).ndm).toBe(2)
    const c = await call(h, 'commands', { fn: 'uniaxialMaterial', type: 'Steel02' })
    expect(c.args.map((a: { name: string }) => a.name).slice(0, 3)).toEqual(['matTag', 'fy', 'e0'])
  })

  it('combinations, a section cut, a history, the report', async () => {
    const h = new MemoryHost()
    await portal(h)
    const top = (await call(h, 'find', { target: { box: [[0, 0, 3], [0, 0, 3]] } })).nodes
    await call(h, 'define', { script: "ops.timeSeries('Linear', 1)\nops.pattern('Plain', 1, 1)\nops.pattern('Plain', 2, 1)" })
    await call(h, 'loads', { action: 'member', pattern: 1, target: { kind: 'beams' }, wz: -5 })
    await call(h, 'loads', { action: 'nodal', pattern: 2, target: { nodes: top }, values: [10, 0, 0, 0, 0, 0] })
    await call(h, 'set_analysis', { blocks: [{ block: 'whole-model-recorder' }, { block: 'run-gravity-analysis', params: { patterns: [1] } }, { block: 'run-gravity-analysis', params: { patterns: [2] } }] })
    const cases = (await call(h, 'analysis')).cases.map((c: { id: string }) => c.id)
    expect(cases).toHaveLength(2)
    await call(h, 'combos', { action: 'set', combos: [{ name: 'ULS', factors: { [cases[0]]: 1.25, [cases[1]]: 1.5 } }] })
    expect((await call(h, 'run')).status).toBe('done')
    const r = await call(h, 'reactions', { combo: 'ULS' })
    const k = Object.keys(r.sum)
    expect(r.sum[k[2]]).toBeCloseTo(1.25 * 30, 4)
    expect(r.sum[k[0]]).toBeCloseTo(-1.5 * 10, 4)
    // A cut through the columns at mid height carries the lateral load of the second case only.
    await call(h, 'section_cuts', { action: 'set', cuts: [{ name: 'mid', kind: 'level', at: 1.5 }] })
    const cut = await call(h, 'section_cuts', { action: 'results', case: cases[1], caseOnly: true })
    expect(Math.abs(cut.cuts[0].force[0])).toBeCloseTo(10, 4)
    const hist = await call(h, 'history', { y: [{ kind: 'disp', node: top[0], component: 'dx' }], case: cases[1], save: 'Drift' })
    expect(hist.rows.length).toBe(hist.steps)
    expect(hist.rows.at(-1)[1]).toBeGreaterThan(hist.rows[0][1])
    expect(h.project().report.savedPlots.map((s) => s.name)).toEqual(['Drift'])
    const rep = await call(h, 'report')
    expect(rep.markdown).toMatch(/## .*static/)
  })

  it('stud walls with an opening under a joist floor run and carry the floor load to the base', async () => {
    const h = new MemoryHost()
    await call(h, 'new_model', { ndm: 3, units: { length: 'mm', force: 'N' } })
    await call(h, 'set_layout', { x: [4000], y: [3000], stories: [2700] })
    const walls = await call(h, 'draw_walls', { level: 'L1', walls: [{ from: [0, 0], to: [4000, 0] }, { from: [4000, 0], to: [4000, 3000] }, { from: [4000, 3000], to: [0, 3000] }, { from: [0, 3000], to: [0, 0] }] })
    expect(walls.walls).toHaveLength(4)
    await call(h, 'edit_wall', { wall: walls.walls[0], action: 'add', x0: 1200, width: 900, head: 2000, sill: 900 })
    expect(h.project().model.elements.get(walls.walls[0])!.args.layout).toMatchObject({ openings: [{ x0: 1200, x1: 2100 }] })
    const floor = await call(h, 'draw_floors', { level: 'L1', outlines: [[[0, 0], [4000, 0], [4000, 3000], [0, 3000]]], angle: 90 })
    await call(h, 'define', { script: "ops.timeSeries('Linear', 1)\nops.pattern('Plain', 1, 1)" })
    await call(h, 'floor_load', { floors: floor.floors, pattern: 1, load: '2 kPa' })
    await call(h, 'set_analysis', { blocks: [{ block: 'whole-model-recorder' }, { block: 'run-gravity-analysis', params: { patterns: [1] } }] })
    const chk = await call(h, 'check')
    expect(chk.errors).toEqual([])
    expect((await call(h, 'run')).status).toBe('done')
    const r = await call(h, 'results_summary')
    expect(Math.abs(Object.values(r.reactionSum as Record<string, number>)[2])).toBeCloseTo(2e-3 * 4000 * 3000, -1)
  })

  it('ground motions: PEER AT2, two columns, and a Path series in g', async () => {
    const at2 = 'PEER NGA STRONG MOTION DATABASE RECORD\nTEST\nACCELERATION TIME SERIES IN UNITS OF G\nNPTS=    5, DT=   .0100 SEC\n 0.1 0.2 -0.3\n 0.05 0.0\n'
    expect(parseMotion(at2)).toEqual({ values: [0.1, 0.2, -0.3, 0.05, 0], dt: 0.01, format: 'PEER AT2' })
    expect(parseMotion('0 1\n0.02 2\n0.04 3').dt).toBeCloseTo(0.02, 12)
    const h = new MemoryHost()
    await portal(h)
    const g = await call(h, 'ground_motion', { text: at2 })
    const ts = h.project().model.timeSeries.get(g.timeSeries)!
    expect(ts.tsType).toBe('Path')
    expect(g.factor).toBeCloseTo(9.80665, 6)
    expect(g.points).toBe(5)
  })
})
