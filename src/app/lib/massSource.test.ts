import { describe, expect, it } from 'vitest'
import { emptyModel, type MassSource, type Model } from '@/app/types/model'
import { applyModelWrites, deleteEntity } from '@/app/lib/modelWrite'
import { DrawBatch } from '@/app/lib/editor/draw'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { exportScript } from '@/app/lib/exportScript'
import { serializeProject } from '@/app/lib/project/serialize'
import { parseProject } from '@/app/lib/project/parse'
import { captureProject } from '@/app/lib/project/types'
import { DEFAULT_PLOT_VIEW } from '@/app/types/plotView'
import { DEFAULT_RESULTS_VIEW } from '@/app/types/resultsView'
import { shellNodalAreas } from '@/app/lib/shells'
import { elementMasses, massFromLoads, withMassSource } from './massSource'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import type { ModelWrite } from '@/app/lib/modelWrite'

/** A 2D portal (nodes 1 (0,0) fixed, 2 (0,3), 3 (6,3), 4 (6,0) fixed); pattern 1: −10 at node 2 and wy = −5 on the beam (member 2); pattern 2: −4 at node 3. */
function portal(extra: ModelWrite[] = []): Model {
  const b = new DrawBatch({ ...emptyModel(), config: { ndm: 2, ndf: 3 } })
  const el = { eleType: 'ElasticBeamColumn', args: { A: 0.01, E: 2e11, Iz: 1e-4 } }
  b.member(el, [0, 0, 0], [0, 3, 0]); b.member(el, [0, 3, 0], [6, 3, 0]); b.member(el, [6, 3, 0], [6, 0, 0])
  b.support(1, [1, 2, 3]); b.support(4, [1, 2, 3])
  return applyModelWrites(b.model, [
    { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [] } },
    { kind: 'patternChild', patternId: 1, child: { kind: 'load', args: { nodeTag: 2, values: [0, -10, 0] } } },
    { kind: 'patternChild', patternId: 1, child: { kind: 'eleLoad', args: { eleTags: [2], wy: -5, wx: 0 } } },
    { kind: 'pattern', entity: { id: 2, patternType: 'Plain', args: {}, children: [] } },
    { kind: 'patternChild', patternId: 2, child: { kind: 'load', args: { nodeTag: 3, values: [7, -4, 0] } } },
    ...extra,
  ])
}
const src = (patterns: [number, number][], lateralOnly = true): MassSource => ({ patterns: patterns.map(([id, factor]) => ({ id, factor })), g: 10, lateralOnly })

describe('mass source', () => {
  it('turns nodal and member gravity loads into nodal mass: weight × factor / g, a member load half to each end', () => {
    const r = massFromLoads(portal(), src([[1, 1]]))
    expect(r.problems).toEqual([])
    expect([...r.byNode]).toEqual([[2, 1 + 1.5], [3, 1.5]])
    expect(r.total).toBeCloseTo(4)
    expect(r.byPattern.get(1)).toBeCloseTo(4)
    const two = massFromLoads(portal(), src([[1, 0.5], [2, 1]]))
    expect(two.byNode.get(3)).toBeCloseTo(0.75 + 0.4)
    expect(two.byPattern.get(2)).toBeCloseTo(0.4)
  })

  it('adds the masses to the nodes on top of masses already there; horizontal only leaves no vertical mass from any source', () => {
    const m = applyModelWrites(portal(), [{ kind: 'mass', entity: { nodeId: 2, values: [1, 1, 0] } }])
    expect(withMassSource({ ...m, massSource: src([[1, 1]]) }).model.masses.get(2)!.values).toEqual([3.5, 0, 0])
    expect(withMassSource({ ...m, massSource: src([[1, 1]], false) }).model.masses.get(2)!.values).toEqual([3.5, 3.5, 0])
    expect(withMassSource(m).model).toBe(m)
  })

  it('follows a member\'s axes: a load along a sloped member\'s local y has a vertical component', () => {
    const b = new DrawBatch({ ...emptyModel(), config: { ndm: 2, ndf: 3 } })
    b.member({ eleType: 'ElasticBeamColumn', args: { A: 0.01, E: 2e11, Iz: 1e-4 } }, [0, 0, 0], [3, 4, 0])
    const m = applyModelWrites(b.model, [{ kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [{ kind: 'eleLoad', args: { eleTags: [1], wy: -2, wx: 0 } }] } }])
    // Local y of a member from (0,0) to (3,4) is (−0.8, 0.6): wy = −2 has −1.2 per length downward, over a length of 5.
    expect(massFromLoads(m, src([[1, 1]])).total).toBeCloseTo(1.2 * 5 / 10)
  })

  it('takes shell pressure by tributary area and leaves shell self-weight out, with a warning only when the shells\' own mass is excluded', () => {
    const b = new DrawBatch({ ...emptyModel(), config: { ndm: 3, ndf: 6 } })
    const xyz: [number, number, number][] = [[0, 0, 3], [2, 0, 3], [2, 3, 3], [0, 3, 3]]
    let m = applyModelWrites(b.model, [
      ...xyz.map((c, i): ModelWrite => ({ kind: 'node', entity: { id: i + 1, coords: c } })),
      { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, E: 3e10, nu: 0.2, h: 0.2, rho: 2.4 }, children: [] } },
      { kind: 'element', entity: { id: 1, eleType: 'ShellMITC4', nodes: [1, 2, 3, 4], args: { secTag: 1 } } },
    ])
    const normalZ = shellNodalAreas(xyz)!.normal[2], p = -3 * Math.sign(normalZ)
    m = applyModelWrites(m, [{ kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [{ kind: 'eleLoad', args: { eleTags: [1], pressure: p } }, { kind: 'eleLoad', args: { eleTags: [1], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -9.81 } }] } }])
    const r = massFromLoads(m, src([[1, 1]]))
    expect(r.total).toBeCloseTo(3 * 6 / 10)
    expect([...r.byNode.values()].every((v) => Math.abs(v - 0.45) < 1e-12)).toBe(true)
    expect(r.problems).toEqual([]) // the section's rho gives that mass
    expect(massFromLoads(m, { ...src([[1, 1]]), exclude: ['shells'] }).problems.map((x) => x.message)).toEqual([expect.stringMatching(/shell self-weight loads/)])
  })

  it('warns about an upward net load and a missing pattern, and rejects a bad g', () => {
    const up = applyModelWrites(portal(), [{ kind: 'patternChild', patternId: 2, child: { kind: 'load', args: { nodeTag: 2, values: [0, 50, 0] } } }])
    const r = massFromLoads(up, src([[2, 1], [9, 1]]))
    expect(r.byNode.has(2)).toBe(false)
    expect(r.problems.map((x) => x.message)).toEqual([expect.stringMatching(/pattern 9 does not exist/), expect.stringMatching(/node 2 net upward/)])
    expect(massFromLoads(portal(), { ...src([[1, 1]]), g: 0 }).problems[0].severity).toBe('error')
  })

  it('drops a deleted pattern from the mass source', () => {
    const m = { ...portal(), massSource: src([[1, 1], [2, 1]]) }
    expect(deleteEntity(m, 'pattern', 2).massSource!.patterns).toEqual([{ id: 1, factor: 1 }])
    expect(deleteEntity(deleteEntity(m, 'pattern', 2), 'pattern', 1).massSource).toEqual({ ...m.massSource, patterns: [] }) // still horizontal only
    expect(deleteEntity({ ...portal(), massSource: src([[1, 1]], false) }, 'pattern', 1).massSource).toBeUndefined()
  })

  it('reaches the Carapace input and the exported script; a saved project keeps the mass source, not the masses', () => {
    const m = { ...portal([{ kind: 'mass', entity: { nodeId: 3, values: [0.25, 0, 0] } }]), massSource: src([[1, 1]]) }
    const history: AnalysisHistory = { commands: [{ type: 'ANALYSIS_BLOCK', blockId: 'run-eigen-analysis', params: { modes: 2 } }], cursor: 0 }
    const c = compileInputV1(m, history)
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect((c.input?.nodes?.mass ?? []).reduce((a, b) => a + b, 0)).toBeCloseTo(4 + 0.25)
    const py = exportScript(m, history)
    expect(py).toContain('ops.mass(2, 2.5, 0, 0)')
    expect(py).toContain('ops.mass(3, 1.75, 0, 0)')
    const doc = captureProject({ model: m, analysisHistory: history, gridlines: [], levels: [], nextGridlineId: 1, nextLevelId: 1, savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null,
      viewSettings: { showGrid: true }, unitPrefs: {}, hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW })
    const opened = parseProject(serializeProject(doc))
    expect(opened.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const model = opened.project!.model
    expect(model.massSource).toEqual(m.massSource)
    expect([...model.masses.values()]).toEqual([{ nodeId: 3, values: [0.25, 0, 0] }])
  })

  it('leaves out the kinds of mass excluded, and moves element mass onto the nodes for horizontal only', () => {
    const m = applyModelWrites(portal([{ kind: 'mass', entity: { nodeId: 3, values: [2, 2, 0.5] } }]), [])
    const beams = { ...m, elements: new Map([...m.elements].map(([k, e]) => [k, { ...e, args: { ...e.args, mass: 0.4 } }])) }
    // Beam mass 0.4 per length: the columns (3 long) put 0.6 at each end, the beam (6 long) 1.2.
    expect(elementMasses(beams).beams.byNode.get(2)).toBeCloseTo(1.8)
    const none: MassSource = { patterns: [], g: 0, lateralOnly: false, exclude: ['nodes', 'beams'] }
    const off = withMassSource({ ...beams, massSource: none }).model
    expect(off.masses.get(3)!.values).toEqual([0, 0, 0])
    expect([...off.elements.values()].some((e) => e.args.mass !== undefined)).toBe(false)
    const lat = withMassSource({ ...beams, massSource: { patterns: [], g: 0, lateralOnly: true } }).model
    expect(lat.masses.get(3)!.values.map((v) => +v.toFixed(9))).toEqual([3.8, 0, 0.5])
    expect(lat.masses.get(1)!.values.map((v) => +v.toFixed(9))).toEqual([0.6, 0, 0])
    const history: AnalysisHistory = { commands: [{ type: 'ANALYSIS_BLOCK', blockId: 'run-eigen-analysis', params: { modes: 1 } }], cursor: 0 }
    const c = compileInputV1({ ...beams, massSource: { patterns: [], g: 0, lateralOnly: true } }, history)
    expect(c.input!.nodes!.mass.filter((_, i) => i % 3 === 1).every((v) => v === 0)).toBe(true)
  })

  it('takes a truss\'s -rho as mass per length, as OpenSees does', () => {
    const b = new DrawBatch({ ...emptyModel(), config: { ndm: 2, ndf: 3 } })
    const m = applyModelWrites(b.model, [
      { kind: 'node', entity: { id: 1, coords: [0, 0] } }, { kind: 'node', entity: { id: 2, coords: [2, 0] } }, { kind: 'fix', entity: { nodeId: 1, dofs: [1, 2, 3] } }, { kind: 'fix', entity: { nodeId: 2, dofs: [3] } },
      { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { matTag: 1, matType: 'Elastic', E: 100 } } },
      { kind: 'element', entity: { id: 1, eleType: 'Truss', nodes: [1, 2], args: { A: 4, matTag: 1, rho: 3 } } },
    ])
    const c = compileInputV1(m, { commands: [], cursor: -1 })
    expect(c.input!.trusses!.density[0] * 4 * 2 / 2).toBeCloseTo(3) // Carapace lumps density · A · L / 2 per end: rho L / 2
    expect(elementMasses(m).trusses.total).toBeCloseTo(6)
    expect(withMassSource({ ...m, massSource: { patterns: [], g: 0, lateralOnly: false, exclude: ['trusses'] } }).model.elements.get(1)!.args.rho).toBeUndefined()
  })

  it('leaves shell mass out but keeps its self-weight: Carapace gets a mass density of 0, OpenSees rho 0 and the weight as nodal loads', () => {
    const b = new DrawBatch({ ...emptyModel(), config: { ndm: 3, ndf: 6 } })
    const xyz: [number, number, number][] = [[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0]]
    const m0 = applyModelWrites(b.model, [
      ...xyz.map((c, i): ModelWrite => ({ kind: 'node', entity: { id: i + 1, coords: c } })),
      { kind: 'fix', entity: { nodeId: 1, dofs: [1, 2, 3, 4, 5, 6] } }, { kind: 'fix', entity: { nodeId: 2, dofs: [1, 2, 3, 4, 5, 6] } },
      { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: 3e10, nu: 0.2, h: 0.2, rho: 2.4 }, children: [] } },
      { kind: 'element', entity: { id: 1, eleType: 'ShellMITC4', nodes: [1, 2, 3, 4], args: { secTag: 1 } } },
      { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [{ kind: 'eleLoad', args: { eleTags: [1], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -9.81 } }] } },
    ])
    expect(elementMasses(m0).shells.total).toBeCloseTo(2.4 * 0.2 * 6)
    const m = { ...m0, massSource: { patterns: [], g: 0, lateralOnly: false, exclude: ['shells'] } satisfies MassSource }
    const history: AnalysisHistory = { commands: [{ type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: {} }], cursor: 0 }
    const c = compileInputV1(m, history)
    expect(c.input!.shellSections![0]).toMatchObject({ rho: 2.4, massRho: 0 })
    const py = exportScript(m, history)
    expect(py).toContain("ops.section('ElasticMembranePlateSection', 1, 30000000000, 0.2, 0.2, 0)")
    expect(py).not.toContain('-selfWeight')
    expect(py).toMatch(/shell self-weight from element 1\nops\.load\(3, 0, 0, -7\.063/)
    // Horizontal only: the shell's mass moves onto its nodes in X and Y.
    const lat = withMassSource({ ...m0, massSource: { patterns: [], g: 0, lateralOnly: true } }).model
    expect(lat.masses.get(3)!.values.slice(0, 3).map((v) => +v.toFixed(9))).toEqual([0.72, 0.72, 0])
    const doc = captureProject({ model: m, analysisHistory: history, gridlines: [], levels: [], nextGridlineId: 1, nextLevelId: 1, savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null,
      viewSettings: { showGrid: true }, unitPrefs: {}, hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW })
    const opened = parseProject(serializeProject(doc))
    expect(opened.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(opened.project!.model.sections.get(1)!.args).toEqual(m.sections.get(1)!.args)
    expect(opened.project!.model.massSource).toEqual(m.massSource)
    expect(opened.project!.model.patterns.get(1)!.children).toEqual(m.patterns.get(1)!.children)
  })
})
