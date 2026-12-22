import { describe, expect, it } from 'vitest'
import { applyModelWrites, type ModelWrite } from '@/app/lib/modelWrite'
import type { Model } from '@/app/types/model'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { withFloorOutlines } from '@/app/lib/diaphragmFloors'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { triangulate } from '@/app/components/r3f/triangles'
import { createNodeDisplacements, readNodeDisplacements } from '@/app/components/r3f/displaced'
import { callTool } from '@/app/lib/llm'
import { MemoryHost } from '@/app/lib/llm/memoryHost'
import { frameAt, resultsOf } from '@/app/lib/llm/tools/results'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { compareRuns } from '@/app/lib/commands/comparison'
import { opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'
import { exportScript } from '@/app/lib/exportScript'
import { explodeAreas } from '@/app/lib/areaEdit'
import { parseProject } from '@/app/lib/project/parse'
import { captureProject } from '@/app/lib/project/types'
import { EMPTY_COMBO_SET } from '@/app/types/combos'
import { DEFAULT_PLOT_VIEW } from '@/app/types/plotView'
import { DEFAULT_RESULTS_VIEW } from '@/app/types/resultsView'
import { serializeProject } from '@/app/lib/project/serialize'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import type { MassSource } from '@/app/types/model'

const E = 30e6, h = 0.2, rho = 2.5, q = 5
/** A 12 × 6 floor (z = 3, corners 5–8 on four columns) spanning along X between beams at x = 0, 6 and 12 (y from 0 to 6), pressure −5 and
 * self-weight in pattern 1. The middle beam (3) sits on its own columns at (6, 0) and (6, 6). `args` changes the floor. */
function floor(args: Record<string, unknown> = {}, massSource?: MassSource): Model {
  const xy = [[0, 0], [12, 0], [12, 6], [0, 6], [6, 0], [6, 6]]
  const writes: ModelWrite[] = [
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: E, nu: 0.2, h, rho }, children: [] } },
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [1, 0, 0] } } },
    { kind: 'geomTransf', entity: { id: 2, transfType: 'Linear', args: { type: 'Linear', transfTag: 2, vecxz: [0, 0, 1] } } },
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
  ]
  xy.forEach(([x, y], i) => {
    writes.push({ kind: 'node', entity: { id: i + 1, coords: [x, y, 0] } }, { kind: 'node', entity: { id: i + 11, coords: [x, y, 3] } }, { kind: 'fix', entity: { nodeId: i + 1, dofs: [1, 2, 3, 4, 5, 6] } })
  })
  const beam = (id: number, i: number, j: number, transfTag: number) => writes.push({ kind: 'element', entity: { id, eleType: 'ElasticBeamColumn', nodes: [i, j], args: { A: 0.1, E, G: E / 2.4, J: 1e-3, Iy: 1e-3, Iz: 1e-3, transfTag } } })
  xy.forEach((_, i) => beam(i + 1, i + 1, i + 11, 1))
  beam(7, 11, 14, 2); beam(8, 15, 16, 2); beam(9, 12, 13, 2)
  writes.push({ kind: 'element', entity: { id: 20, eleType: 'area', nodes: [11, 12, 13, 14], args: { secTag: 1, meshSize: 1, diaphragmOnly: true, ...args } } })
  writes.push({ kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1, fact: 1 }, children: [
    { kind: 'eleLoad', args: { eleTags: [20], loadType: 'Shell pressure', pressure: -q } }, { kind: 'eleLoad', args: { eleTags: [20], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -9.81 } },
  ] } })
  const m = modelFromWrites(3, 6, writes)
  return massSource ? { ...m, massSource } : m
}
const nodal = (m: Model) => withAnalysisModel(m).model.patterns.get(1)!.children.map((c) => c.args.nodal as number[][])
const history: AnalysisHistory = { cursor: 2, commands: [
  { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: {} },
  { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 1 } },
] } as unknown as AnalysisHistory

describe('"diaphragm and mass only" floors', () => {
  it('make no shells: one rigid diaphragm over the nodes they rest on', () => {
    const a = withAnalysisModel(floor())
    expect(a.problems).toEqual([])
    expect([...a.model.elements.values()].every((e) => e.eleType === 'ElasticBeamColumn')).toBe(true)
    const d = [...a.model.mpConstraints.values()]
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ kind: 'rigidDiaphragm', args: { perpDirn: 3 } })
    // The three beams, each in six pieces of 1: 3 × 7 nodes, and the floor's own mass node.
    expect((d[0].args.cNodeTags as number[]).filter((n) => a.model.nodes.get(n)!.coords[2] === 3).length).toBeGreaterThanOrEqual(21)
  })

  it('send pressure and self-weight to the beams by tributary width, conserving them', () => {
    const m = floor(), a = withAnalysisModel(m).model, [pressure, weight] = nodal(m)
    const line = (rows: number[][], x: number) => rows.filter((r) => Math.abs(a.nodes.get(r[0])!.coords[0] - x) < 1e-9).reduce((s, r) => s + r[3], 0)
    expect([0, 6, 12].map((x) => line(pressure, x) / (-q * 6))).toEqual([expect.closeTo(3, 9), expect.closeTo(6, 9), expect.closeTo(3, 9)])
    expect(weight.reduce((s, r) => s + r[3], 0)).toBeCloseTo(-9.81 * rho * h * 72, 9)
    // Spanning along Y instead, no beam crosses the strips: the load is lost, and said to be.
    expect(withAnalysisModel(floor({ spanAngle: 90 })).problems.map((p) => p.message).join()).toMatch(/100% of its area finds no wall or member/)
  })

  it('send loads two way to the nearest beam, conserving them', () => {
    const m = floor({ twoWay: true, spanAngle: 90 }), a = withAnalysisModel(m), [pressure, weight] = nodal(m)
    expect(a.problems).toEqual([])
    const line = (x: number) => pressure.filter((r) => Math.abs(a.model.nodes.get(r[0])!.coords[0] - x) < 1e-9).reduce((s, r) => s + r[3], 0) / (-q * 6)
    // Parallel beams 6 apart: the nearest is the tributary width again.
    expect([0, 6, 12].map(line)).toEqual([expect.closeTo(3, 6), expect.closeTo(6, 6), expect.closeTo(3, 6)])
    expect(weight.reduce((s, r) => s + r[3], 0)).toBeCloseTo(-9.81 * rho * h * 72, 9)
  })

  it('bend the beams as a uniform load does, four times closer with pieces half as long', () => {
    // The floor against the same beams with the same load drawn as a uniform load on each: the sag at mid-span of the middle one. Loads
    // at the pieces' ends leave out the pieces' own end moments (w l² / 12), an error that falls with the square of their length.
    const w = q + 9.81 * rho * h
    const sag = (size: number, uniform: boolean) => {
      const x = floor({ meshSize: size })
      if (uniform) x.patterns = new Map([[1, { ...x.patterns.get(1)!, children: [[7, 3], [8, 6], [9, 3]].map(([id, width]) => ({ kind: 'eleLoad' as const, args: { eleTags: [id], wy: 0, wz: -w * width, wx: 0 } })) }]])
      const run = runCarapace(x, history), a = withAnalysisModel(x).model
      expect(run.error).toBeNull()
      expect(run.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
      const used = new Set([...a.elements.values()].flatMap((e) => e.nodes))
      const node = [...a.nodes.values()].find((n) => used.has(n.id) && Math.hypot(n.coords[0] - 6, n.coords[1] - 3, n.coords[2] - 3) < 1e-9)!
      return run.columns[run.compile.recorderPlans.find((r) => r.kind === 'disp' && r.targetTag === node.id)!.columnOffset + 2].at(-1)!
    }
    const exact = sag(1, true), error = (size: number) => 1 - sag(size, false) / exact
    expect(exact).toBeLessThan(0)
    expect(sag(0.5, true) / exact).toBeCloseTo(1, 9)
    expect(Math.abs(error(1))).toBeLessThan(0.03)
    expect(error(1) / error(0.5)).toBeCloseTo(4, 1)
  })

  it('give a rigid floor its exact mass, centre and rotational inertia, openings taken out', () => {
    const total = (m: Model) => { const a = withAnalysisModel(m).model, r = Number([...a.mpConstraints.values()][0].args.rNodeTag); return { v: a.masses.get(r)!.values, at: a.nodes.get(r)!.coords, z: [...a.masses.values()].reduce((s, x) => s + x.values[2], 0) } }
    const M = rho * h * 72, t = total(floor())
    expect(t.v[0]).toBeCloseTo(M, 9); expect(t.v[1]).toBeCloseTo(M, 9); expect(t.z).toBeCloseTo(M, 9)
    expect(t.v[5]).toBeCloseTo((M * (12 ** 2 + 6 ** 2)) / 12, 8)
    expect(t.at).toEqual([expect.closeTo(6, 9), expect.closeTo(3, 9), 3])
    // The mass source's settings hold: no vertical mass, or no shell mass; self-weight in a source pattern isn't counted again.
    expect(total(floor({}, { patterns: [], g: 9.81, lateralOnly: true })).z).toBe(0)
    expect(withAnalysisModel(floor({}, { patterns: [], g: 9.81, lateralOnly: false, exclude: ['shells'] })).model.masses.size).toBe(0)
    expect(total(floor({}, { patterns: [{ id: 1, factor: 1 }], g: 9.81, lateralOnly: true })).v[0]).toBeCloseTo(M + (q * 72) / 9.81, 8)
  })

  it('fix a corner nothing holds out of plane, and refuse a sloped floor or one on nothing', () => {
    const m = floor(), nodes = new Map(m.nodes).set(30, { id: 30, coords: [14, 6, 3] }), e = m.elements.get(20)!
    const wide = { ...m, nextIds: { ...m.nextIds, node: 31 }, nodes, elements: new Map(m.elements).set(20, { ...e, nodes: [11, 12, 30, 14] }) }
    expect(withAnalysisModel(wide).model.fixes.get(30)?.dofs).toEqual([3, 4, 5])
    const sloped = { ...m, nodes: new Map(m.nodes).set(13, { id: 13, coords: [12, 6, 4] }) }
    expect(withAnalysisModel(sloped).problems).toContainEqual({ severity: 'error', message: expect.stringMatching(/needs a level outline/) })
    const alone = { ...m, elements: new Map([[20, e]]) }
    expect(withAnalysisModel(alone).problems).toContainEqual({ severity: 'error', message: expect.stringMatching(/meets no wall or member/) })
  })

  it('are drawn with the results, moving with the diaphragm and outside the shell contour', async () => {
    // An overhanging corner (node 21) no column or beam holds, a wall shell under the first beam, and a push along Y that also twists the floor.
    let m = floor()
    const add = (w: ModelWrite) => { m = applyModelWrites(m, [w]) }
    add({ kind: 'node', entity: { id: 21, coords: [14, 8, 3] } })
    add({ kind: 'element', entity: { ...m.elements.get(20)!, nodes: [11, 12, 21, 13, 14] } })
    add({ kind: 'section', entity: { id: 2, secType: 'ElasticMembranePlateSection', args: { secTag: 2, eMod: E, nu: 0.2, h, rho: 0 }, children: [] } })
    add({ kind: 'element', entity: { id: 30, eleType: 'ShellMITC4', nodes: [1, 4, 14, 11], args: { secTag: 2 } } })
    add({ kind: 'pattern', entity: { ...m.patterns.get(1)!, children: [{ kind: 'load', args: { nodeTag: 12, values: [0, 50, 0, 0, 0, 0] } }] } })
    const analysis = withAnalysisModel(m).model, drawn = withFloorOutlines(m, analysis)
    expect(analysis.elements.has(20)).toBe(false)
    expect(withFloorOutlines(m, analysis)).toBe(drawn)
    const index = buildSceneIndex(drawn.nodes, drawn.elements, drawn.geomTransfs, 3), e = index.elementIds.indexOf(20)
    expect(index.elementKind[e]).toBe('area')
    const { owner, contoured } = triangulate(index)
    expect(owner.slice(0, contoured / 3).every((k) => index.elementKind[k] === 'shell')).toBe(true)
    expect(owner.slice(contoured / 3)).toEqual([e, e, e])

    const host = new MemoryHost()
    host.ctx.project = { ...host.ctx.project, model: m, analysis: history }
    const run = await callTool(host, 'run', {})
    expect(run.isError ? run.content : null).toBeNull()
    const { res } = await resultsOf(host), row = (await frameAt(res, {}, host.project())).row, nd = createNodeDisplacements(index.nodeIds.length)
    readNodeDisplacements(index, res.layout, row, nd)
    const at = (n: number) => { const r = index.nodeIndex.get(n)!; return { x: drawn.nodes.get(n)!.coords, u: nd.disp.subarray(r * 3, r * 3 + 3) } }
    // Every corner, the overhanging one included, follows node 11's motion as a rigid body.
    const o = at(11), b = at(12), turn = (b.u[1] - o.u[1]) / 12
    expect(Math.abs(turn)).toBeGreaterThan(0)
    for (const n of [12, 21, 13, 14]) {
      const c = at(n), size = Math.abs(b.u[1])
      expect(Math.abs(c.u[0] - (o.u[0] - turn * (c.x[1] - o.x[1]))) / size).toBeLessThan(1e-4)
      expect(Math.abs(c.u[1] - (o.u[1] + turn * (c.x[0] - o.x[0]))) / size).toBeLessThan(1e-4)
    }
  })
  it('stay areas when exploding, export as a constraint and loads, and come back as authored from a saved project', () => {
    const m = floor({ spanAngle: 15, diaphragm: 'Roof' })
    expect(explodeAreas(m, [20]).model).toBe(m)
    const text = exportScript(m, history, 'py')
    expect(text).toMatch(/rigidDiaphragm/)
    expect(text).not.toMatch(/Shell/)
    const doc = captureProject({
      model: m, analysisHistory: history, gridlines: [], levels: [], nextGridlineId: 1, nextLevelId: 1, savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null, viewSettings: { showGrid: true }, unitPrefs: {},
      hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW, comboSet: EMPTY_COMBO_SET,
    })
    const back = parseProject(serializeProject(doc))
    expect(back.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const b = back.project!.model
    for (const k of ['elements', 'nodes', 'patterns', 'fixes', 'masses', 'mpConstraints'] as const) expect(Object.fromEntries(b[k] as Map<number, unknown>), k).toEqual(Object.fromEntries(m[k] as Map<number, unknown>))
  })

  it.skipIf(!opensesAvailable)('agree with OpenSees run from the exported script', () => {
    const m = floor(), run = runCarapace(m, history), os = runOpenSees(exportScript(m, history, 'py'))
    expect(os.failures, os.stderr).toEqual([])
    const cmp = compareRuns(withAnalysisModel(m).model, run, os.files)
    expect(cmp.compared.disp).toBeGreaterThan(0)
    expect(cmp.maxRel.disp).toBeLessThan(1e-5)
    expect(cmp.maxRel.reaction).toBeLessThan(1e-5)
  })
})
