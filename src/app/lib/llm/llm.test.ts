import { describe, expect, it } from 'vitest'
import { callTool, TOOLS, toolList } from './index'
import { MemoryHost } from './memoryHost'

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
})
