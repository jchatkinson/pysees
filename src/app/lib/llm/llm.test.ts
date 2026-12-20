/* eslint-disable @typescript-eslint/no-explicit-any -- JSON replies are read by path in assertions */
import { describe, expect, it } from 'vitest'
import { callTool, TOOLS, toolList } from './index'
import { MemoryHost } from './memoryHost'
import { parseMotion } from './tools/motion'
import { contourComponent } from './tools/view'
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

  it('MCP test fixes: unit strings stored as numbers, global member loads, loads follow deleted members, define checks', async () => {
    const h = new MemoryHost()
    await call(h, 'new_model', { ndm: 3, units: { length: 'm', force: 'kN' } })
    await call(h, 'set_layout', { x: [6], y: [5], stories: [3] })
    const cols = await call(h, 'draw_members', { type: 'ElasticBeamColumn', args: { ...COLUMN.args, E: '25 GPa' }, members: [{ from: { grid: ['1', 'A'] }, to: { grid: ['1', 'A'], level: 'L1' } }, { from: { grid: ['2', 'A'] }, to: { grid: ['2', 'A'], level: 'L1' } }] })
    expect(h.project().model.elements.get(cols.elements[0])!.args.E).toBeCloseTo(25e6, 3)
    expect(cols.localAxes).toBeDefined()
    const beam = (await call(h, 'draw_members', { ...COLUMN, members: [{ from: { grid: ['1', 'A'], level: 'L1' }, to: { grid: ['2', 'A'], level: 'L1' } }] })).elements
    await call(h, 'assign', { what: 'support', target: { box: [[-1, -1, 0], [10, 10, 0]] }, preset: 'fixed' })
    // Property args edited in place; the level selector finds the beam.
    expect((await call(h, 'find', { target: { level: 'L1' } })).elements).toEqual(beam)
    await call(h, 'assign', { what: 'propertyArgs', target: { elements: beam }, args: { Iy: '1e9 mm^4' } })
    expect(h.project().model.elements.get(beam[0])!.args.Iy).toBeCloseTo(1e-3, 9)
    expect(await callErr(h, 'assign', { what: 'propertyArgs', target: { elements: beam }, args: { Ix: 1 } })).toMatch(/no Ix/)

    // define: unit strings converted, loads on missing nodes refused.
    const d = await call(h, 'define', { script: "ops.uniaxialMaterial('Elastic', 1, '200 GPa')\nops.timeSeries('Linear', 1)\nops.pattern('Plain', 1, 1)\nops.pattern('Plain', 2, 1)" })
    expect(d.converted[0]).toMatch(/200 GPa → 200000000/)
    expect(await callErr(h, 'define', { script: "ops.pattern('Plain', 9, 1)\nops.load(999, 1, 0, 0, 0, 0, 0)" })).toMatch(/no node 999/)

    // Gravity in global axes on the beam: it lands as local load summing to 6 × 5 = 30 kN down.
    const g = await call(h, 'loads', { action: 'member', pattern: 1, target: { elements: beam }, global: [0, 0, '-5 kN/m'] })
    expect(g.local).toHaveLength(1)
    await call(h, 'set_analysis', { blocks: [{ block: 'whole-model-recorder' }, { block: 'run-gravity-analysis', params: { patterns: [1] } }, { block: 'wipe-analysis' }] })
    const chk = await call(h, 'check')
    expect(chk.errors).toEqual([])
    expect(chk.warnings.join(' ')).not.toMatch(/Wipe/)
    expect((await call(h, 'run')).status).toBe('done')
    const r = await call(h, 'reactions')
    expect(r.sum[Object.keys(r.sum)[2]]).toBeCloseTo(30, 4)
    // Results name cases by their patterns and take the name.
    const sum = await call(h, 'results_summary')
    expect(sum.cases[0].id).toBeDefined()

    // Deleting the beam takes its load with it.
    await call(h, 'edit', { action: 'delete', target: { elements: beam } })
    expect(h.project().model.patterns.get(1)!.children.filter((c) => c.kind === 'eleLoad')).toHaveLength(0)
  })

  it('MCP test fixes: area edge supports, coincident nodal loads, ; statements, commands', async () => {
    const h = new MemoryHost()
    await call(h, 'new_model', { ndm: 3, units: { length: 'm', force: 'kN' } })
    await call(h, 'define', { script: "ops.section('ElasticMembranePlateSection', 1, 30e6, 0.2, 0.2, 0)" })
    const wall = (await call(h, 'draw_areas', { areas: [{ points: [[0, 0, 0], [4, 0, 0], [4, 0, 3], [0, 0, 3]], section: 1, meshSize: 1 }] })).areas[0]
    const es = await call(h, 'assign', { what: 'edgeSupport', target: { elements: [wall] }, from: [0, 0, 0], to: [4, 0, 0], preset: 'fixed' })
    expect(es.areas[0].edges).toHaveLength(1)
    const { withAnalysisModel } = await import('@/app/lib/analysisModel')
    const am = withAnalysisModel(h.project().model).model
    expect([...am.fixes.values()].filter((f) => f.dofs.length === 6).length).toBe(5)
    expect(await callErr(h, 'assign', { what: 'edgeSupport', target: { elements: [wall] }, from: [0, 0, 3], to: [0, 0, 9] })).toMatch(/No outline edge/)

    // Two nodes at one point take one load.
    await call(h, 'define', { script: "ops.node(100, 9, 9, 0); ops.node(101, 9, 9, 0)\nops.timeSeries('Linear', 1)\nops.pattern('Plain', 1, 1)" })
    expect(h.project().model.nodes.has(101)).toBe(true)
    const l = await call(h, 'loads', { action: 'nodal', pattern: 1, target: { nodes: [100, 101] }, values: [1, 0, 0, 0, 0, 0] })
    expect(l.coincident).toMatch(/101/)
    expect(h.project().model.patterns.get(1)!.children.filter((c) => c.kind === 'load')).toHaveLength(1)

    const cmds = await call(h, 'commands')
    expect(cmds.commands).not.toContain('block2D')
    const steel = await call(h, 'commands', { fn: 'uniaxialMaterial', type: 'Steel02' })
    const fy = steel.args.find((x: { name: string }) => /^fy$/i.test(x.name))
    expect(fy.default).toBeUndefined()
    expect(fy.example).toBeDefined()
  })

  it('MCP test fixes: underlay placement by grid intersections', async () => {
    const h = new MemoryHost()
    await call(h, 'new_model', { ndm: 3, units: { length: 'm', force: 'kN' } })
    await call(h, 'set_layout', { x: [5, 5], y: [5], stories: [3] })
    h.op('underlay.add', { entity: { name: 'Plan', file: 'x', fileName: 'plan.pdf', page: 1, pageSize: [1191, 842], level: null, origin: [0, 0], scale: 0.01, rotation: 0, opacity: 0.6, knockout: true, visible: true } })
    expect((await call(h, 'status')).layout.underlays).toEqual(['1 Plan'])
    // Grid 1/A printed at (100, 100), 3/B at (667, 383) (1:100: 10 m and 5 m are 283.5 and 141.7 points).
    const pl = await call(h, 'underlay', { action: 'place', align: [{ page: [100, 100], to: { grid: ['1', 'A'] } }, { page: [383.46, 241.73], to: { grid: ['3', 'B'] } }] })
    expect(pl.alignCheck[0].lands[0]).toBeCloseTo(0, 6)
    expect(pl.alignCheck[1].lands[0]).toBeCloseTo(10, 4)
    expect(pl.alignCheck[1].lands[1]).toBeCloseTo(5, 4)
    expect(pl.drawingScale).toMatch(/^1:100\.0|^1:99\.9/)
    const sc = await call(h, 'underlay', { action: 'place', scale: '1:50' })
    expect(sc.drawingScale).toBe('1:50')
    expect(await callErr(h, 'underlay', { action: 'add', file: 'a.pdf' })).toMatch(/not read/)
    await call(h, 'underlay', { action: 'update', crop: [0, 0, 600, 400], opacity: 0.3 })
    expect(h.project().layout.underlays[0].crop).toEqual([0, 0, 600, 400])
    await call(h, 'underlay', { action: 'remove' })
    expect(h.project().layout.underlays).toHaveLength(0)
  })

  it('MCP retest fixes: base level, missing ids, unknown patterns, edge-support lint, old AT2 header, contour names', async () => {
    const h = new MemoryHost()
    await portal(h)
    expect((await call(h, 'find', { target: { level: 'base' } })).nodes).toHaveLength(2)
    expect(await callErr(h, 'find', { target: { level: 'roof' } })).toMatch(/or "base"/)
    // delete refuses ids the model doesn't have, and deletes nothing.
    await call(h, 'define', { script: "ops.timeSeries('Linear', 1)" })
    expect(await callErr(h, 'delete', { items: [{ kind: 'timeSeries', id: 1 }, { kind: 'mass', id: 99 }] })).toMatch(/No mass 99/)
    expect(h.project().model.timeSeries.has(1)).toBe(true)
    // A block naming a pattern that doesn't exist is flagged when it is set.
    const set = await call(h, 'set_analysis', { blocks: [{ block: 'whole-model-recorder' }, { block: 'run-gravity-analysis', params: { patterns: [7] } }] })
    expect(set.warning).toMatch(/No pattern 7/)
    // A wall held only by an edge support is supported.
    const w = new MemoryHost()
    await call(w, 'new_model', { ndm: 3, units: { length: 'm', force: 'kN' } })
    await call(w, 'define', { script: "ops.section('ElasticMembranePlateSection', 1, 30e6, 0.2, 0.2, 0)" })
    const wall = (await call(w, 'draw_areas', { areas: [{ points: [[0, 0, 0], [4, 0, 0], [4, 0, 3], [0, 0, 3]], section: 1, meshSize: 1 }] })).areas[0]
    expect((await call(w, 'check')).lint.join(' ')).toMatch(/No supports/)
    await call(w, 'assign', { what: 'edgeSupport', target: { elements: [wall] }, from: [0, 0, 0], to: [4, 0, 0], preset: 'fixed' })
    expect((await call(w, 'check')).lint.join(' ')).not.toMatch(/No supports/)
    // The older PEER header (PySees's own LOS000.AT2): numbers before "NPTS, DT".
    const old = parseMotion('PEER NGA STRONG MOTION DATABASE RECORD\nNORTHRIDGE\nACCELERATION TIME HISTORY IN UNITS OF G\n4    0.0100    NPTS, DT\n 0.1E-02 0.2E-02\n -0.3E-02 0.4E-02\n')
    expect(old).toMatchObject({ values: [0.001, 0.002, -0.003, 0.004], dt: 0.01, format: 'PEER AT2' })
    // Contour components: other programs' names, any case; an unknown one names the choices.
    expect(contourComponent('M11')).toBe('Mx')
    expect(contourComponent('v23')).toBe('Qy')
    expect(contourComponent('uz')).toBe('Uz')
    expect(() => contourComponent('S11')).toThrow(/Mx, My/)
  })

  it('MCP retest fixes: history keeps each bucket\'s extremes; a spectrum case\'s reaction sum is a net force', async () => {
    const h = new MemoryHost()
    await portal(h)
    const top = (await call(h, 'find', { target: { box: [[0, 0, 3], [6, 0, 3]] } })).nodes as number[]
    await call(h, 'define', { script: `ops.timeSeries('Linear', 1)\nops.pattern('Plain', 1, 1)\n${top.map((n) => `ops.mass(${n}, 10, 10, 10, 0, 0, 0)`).join('\n')}\nops.timeSeries('Path', 2, '-time', 0.0, 0.5, 4.0, '-values', 0.5, 0.5, 0.1, '-useLast')` })
    await call(h, 'loads', { action: 'nodal', pattern: 1, target: { nodes: top }, values: [5, 0, 0, 0, 0, 0] })
    await call(h, 'set_analysis', { blocks: [{ block: 'whole-model-recorder' }, { block: 'run-gravity-analysis', params: { patterns: [1], steps: 40 } }, { block: 'run-eigen-analysis', params: { modes: 6 } }, { block: 'run-response-spectrum', params: { seriesTag: 2, direction: 'X', modes: 6, scale: 9.80665 } }] })
    expect((await call(h, 'run')).status).toBe('done')
    const hist = await call(h, 'history', { y: [{ kind: 'disp', node: top[0], component: 'dx' }], case: 'static-load', points: 6 })
    expect(hist.thinned).toMatch(/buckets/)
    expect(hist.rows.length).toBeLessThanOrEqual(8)
    const ys = hist.rows.map((r: number[]) => r[1])
    expect(hist.extremes[0].max).toBe(Math.max(...ys))
    expect(hist.extremes[0].min).toBe(Math.min(...ys))
    // X spectrum: the net vertical reaction is about zero (the columns' axial forces cancel), the base shear is not.
    const rs = await call(h, 'reactions', { case: 'response-spectrum' })
    expect(rs.sumNote).toMatch(/net force/)
    const rows = rs.rows as Record<string, number>[], fz = Object.keys(rows[0])[3], fx = Object.keys(rows[0])[1]
    expect(rows.reduce((s, r) => s + Math.abs(r[fz]), 0)).toBeGreaterThan(1)
    expect(Math.abs(rs.sum[fz])).toBeLessThan(1e-6 * Math.abs(rs.sum[fx]) + 1e-9)
    expect(Math.abs(rs.sum[fx])).toBeGreaterThan(0)
  })
})
