import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { importPerform } from '@/app/lib/perform3d'
import { frameAxes } from '@/app/lib/perform3d/build'
import { backbone, fiberAt, parsePerformEcho, wallSection } from '@/app/lib/perform3d/parse'
import { fitPinch, loopArea, sidePoints, type Pt } from '@/app/lib/perform3d/materials'
import { initProject } from '@/app/lib/ops/project'
import { runCarapaceModal } from '@/app/lib/commands/carapaceRunner'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { captureProject } from '@/app/lib/project/types'
import { serializeProject } from '@/app/lib/project/serialize'
import { parseProject } from '@/app/lib/project/parse'
import { exportScript } from '@/app/lib/exportScript'
import { opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'
import { DEFAULT_PLOT_VIEW } from '@/app/types/plotView'
import { DEFAULT_RESULTS_VIEW } from '@/app/types/resultsView'

const FIX = join(__dirname, '__fixtures__')
const echo = readFileSync(join(FIX, 'ECHO.txt'), 'utf8')
const analysis = readFileSync(join(FIX, 'ECHO001.txt'), 'utf8')

describe('Perform-3D echo parser', () => {
  const m = parsePerformEcho(echo, [analysis])
  it('reads the tables', () => {
    expect(m.units).toEqual({ force: 'kip', length: 'in', g: 386.4 })
    expect(m.nodes.size).toBe(11)
    expect(m.restraints.map((r) => r.node)).toEqual([1, 2, 5, 10, 11, 9])
    expect(m.constraints).toHaveLength(15)
    expect(m.framCompounds.get(100)?.parts.map((p) => p.type)).toEqual(['MH1A', 'BEAM', 'BEAM', 'MH1A', 'EC3D'])
    expect(m.wallCompounds.get(1)).toMatchObject({ bending: { type: 'SWIN', no: 1 }, shear: { no: 1, thickness: 12 }, transverse: { thickness: 12, modulus: 2000 } })
    expect(m.groups.map((g) => [g.type, g.walls.length + g.frames.length + g.slabs.length])).toEqual([['WALL', 1], ['FRAM', 1], ['FRAM', 2], ['SLAB', 1], ['WALL', 1]])
    expect(m.groups[2].frames[1]).toMatchObject({ nodes: [6, 11], compNo: 100, refAxis: 3 })
    expect(m.masses.get(8)).toEqual([0.1, 0.1, 0, 0, 0, 1])
    expect(m.sections[0].cuts).toEqual([{ group: 1, elem: 1, end: 'I' }, { group: 1, elem: 1, end: 'J' }])
    expect(m.patterns.map((p) => [p.name, p.description, p.loads.length])).toEqual([['NL1', 'Dead', 2], ['NL2', 'Live', 1]])
    expect(m.gravity).toEqual([{ name: '1.0D+0.25L', factors: [{ pattern: 'NL1', factor: 1 }, { pattern: 'NL2', factor: 0.25 }] }])
    expect(m.removed).toEqual([{ group: 3, elem: 2 }])
    expect(m.diagnostics.filter((d) => d.severity !== 'info')).toEqual([])
  })
  it('reads wall sections, in both fiber forms', () => {
    const fixed = wallSection(m.components.get('SWIN')!.get(1)!)
    expect(fixed.fibers).toHaveLength(4)
    expect(fixed.outOfPlane).toEqual({ bendingThickness: 12, e: 1000, torsionThickness: 12, nu: 0.25 })
    const prop = wallSection(m.components.get('SWIN')!.get(2)!)
    expect(fiberAt(prop.fibers![0], 100)).toEqual({ y: -25, area: 600 })
  })
  it('reads YULRX backbones', () => {
    expect(backbone(m.components.get('CM1A')!.get(1)!)).toEqual({ initial: 4000, pos: { y: 8, dx: 0.005, dl: 0.003, dr: 0.004, ru: 0.01 }, noTension: true })
    expect(backbone(m.components.get('VH1A')!.get(1)!)).toEqual({ initial: 0, pos: { y: 100, u: 150, du: 0.5, dx: 5, dl: 2, dr: 3, ru: 0.3 }, energy: [0.5, 0.45, 0.4, 0.35, 0.35] })
    expect(backbone(m.components.get('MH1A')!.get(1)!).neg).toEqual({ y: 4000, dx: 0.15, dl: 0.05, dr: 0.1, ru: 0.5 })
  })
})

describe('Perform-3D import', () => {
  const r = importPerform(echo, [analysis])
  const model = r.model
  it('puts I22 (about axis 2, local y) in Iy and I33 (about axis 3: a beam\'s vertical bending) in Iz', () => {
    // The echo's elastic sections: Axis-2 and Axis-3 inertias are the 4th and 5th numbers of the row under "Shr Area".
    const ratios = [...echo.matchAll(/Shr Area\s*\n\s*\n.*\n\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => Number(m[2]) / Number(m[3]))
    expect(ratios.some((x) => Math.abs(x - 1) > 0.1)).toBe(true) // an unsymmetric section, so a swap shows
    const beams = [...model.elements.values()].filter((e) => /^Elastic/.test(e.eleType))
    expect(beams.length).toBeGreaterThan(0)
    for (const e of beams) expect(ratios.some((x) => Math.abs(Number(e.args.Iy) / Number(e.args.Iz) - x) < 1e-6 * x), `element ${e.id}`).toBe(true)
  })

  it('builds the model', () => {
    expect(r.language).toBe('perform3d')
    expect(r.units).toEqual({ force: 'kip', length: 'in', time: 's' })
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    // Walls as fiber walls and the slab as a shell, Z-order → ring order (I J L K).
    const walls = [...model.elements.values()].filter((e) => e.eleType === 'FiberWall')
    const shells = [...model.elements.values()].filter((e) => e.eleType === 'ShellMITC4')
    expect(walls.map((e) => e.nodes)).toEqual([[1, 2, 4, 3], [5, 10, 7, 6]])
    expect(shells.map((e) => e.nodes)).toEqual([[4, 6, 7, 8]])
    // G·t from VM1E and the shear thickness, E·t transverse, the out-of-plane plate; P-delta from the group.
    expect(walls[0].args).toEqual({ secTag: 1, Gt: 9600, Et: 24000, tb: 12, Eoop: 1000, tt: 12, nu: 0.25, pDelta: true })
    // Fibers across the panel from its centre; the proportional section (second wall) resolved for its 50-long panel.
    const fibers = (tag: unknown) => model.sections.get(Number(tag))!.children.map((c) => [c.args.yloc, c.args.A])
    expect(fibers(walls[0].args.secTag)).toEqual([[-25, 600], [-25, 6], [25, 600], [25, 6]])
    expect(fibers(walls[1].args.secTag)).toEqual([[-25, 600], [25, 600], [-25, 6], [25, 6]])
    // Column in two pieces; CB in two halves (hinge rigid for now); outrigger in two pieces plus an axial-release connection.
    const beams = [...model.elements.values()].filter((e) => e.eleType === 'ElasticTimoshenkoBeamColumn')
    expect(beams).toHaveLength(6)
    expect(beams.every((e) => e.args.Avy !== undefined)).toBe(true)
  })
  it('moves the diaphragm parent to the centre of mass and lumps the floor mass there', () => {
    // Slaves 3 (0,0) 4 (100,0) 6 (300,0) 7 (300,100) 8 (100,100) with 0.1, 0.1, 0.2, 0.1, 0.1 in H1 and H2.
    const x = (0 + 10 + 60 + 30 + 10) / 0.6, y = (0 + 0 + 0 + 10 + 10) / 0.6
    expect(model.nodes.get(9)!.coords).toEqual([expect.closeTo(x, 6), expect.closeTo(y, 6), 120])
    const pts: [number, number, number][] = [[0, 0, 0.1], [100, 0, 0.1], [300, 0, 0.2], [300, 100, 0.1], [100, 100, 0.1]]
    const rz = pts.reduce((s, [px, py, mm]) => s + mm * ((px - x) ** 2 + (py - y) ** 2), 0) + 1
    const pm = model.masses.get(9)!.values
    expect(pm[0]).toBeCloseTo(0.6, 9); expect(pm[1]).toBeCloseTo(0.6, 9); expect(pm[5]).toBeCloseTo(rz, 4)
    expect(model.masses.get(3)).toBeUndefined()
  })
  it('scales gravity patterns by their factors and adds gravity and eigen blocks', () => {
    const patterns = [...model.patterns.values()]
    expect(patterns.map((p) => [p.name, p.args.fact === undefined ? undefined : Number(p.args.fact)])).toEqual([['NL1 Dead', undefined], ['NL2 Live', 0.25]])
    expect(r.analysisCommands?.map((c) => c.type === 'ANALYSIS_BLOCK' && c.blockId)).toEqual(['whole-model-recorder', 'run-gravity-analysis', 'install-staged', 'run-eigen-analysis'])
  })
  it('maps fiber materials to HystereticSM on all of Perform\'s backbone points', () => {
    const mats = [...model.materials.values()]
    const hys = mats.filter((m) => m.matType === 'HystereticSM')
    expect(mats.filter((m) => m.matType === 'Hysteretic' || m.matType === 'Pinching4')).toEqual([])
    // CM1A: E-P-P compression with strength loss (Y, L, R) on the negative side, a token 1% tension carried on flat.
    const cm = hys.find((m) => (m.args.negEnv as number[])[0] === -8)!
    expect([cm.args.negEnv, cm.args.posEnv]).toEqual([[-8, -0.002, -8, -0.003, -0.08, -0.004], [0.08, 0.00002, 0.08, 0.00004]])
    // SM1A: trilinear Y, U, then U carried on to X; only the force pinched, fitted to the energy factor.
    const sm = hys.find((m) => (m.args.posEnv as number[])[0] === 69)!
    expect([(sm.args.posEnv as number[]).slice(2), sm.args.pinchX]).toEqual([[95, 0.09, 95, 0.12], 1])
    expect(Number(sm.args.pinchY)).toBeGreaterThan(0.3); expect(Number(sm.args.pinchY)).toBeLessThan(1)
  })
  it('imports VH1A shear and MH1A moment hinges as HystereticSM springs', () => {
    const springs = [...model.elements.values()].filter((e) => e.eleType === 'zeroLength')
    const vh = springs.find((e) => (e.args.dir as number[])[0] === 2)!, mh = springs.find((e) => (e.args.dir as number[])[0] === 6)!
    expect(vh.args.dir).toEqual([2, 1, 3, 4, 5, 6]); expect(mh.args.dir).toEqual([6, 1, 2, 3, 4, 5])
    const v = model.materials.get((vh.args.mat as number[])[0])!, h = model.materials.get((mh.args.mat as number[])[0])!
    expect([v.matType, h.matType]).toEqual(['HystereticSM', 'HystereticSM'])
    // Rigid-plastic: elastic to Y at the penalty, then Perform's plastic deformations from there (U at +0.5, L at +2, R at +3).
    const e = v.args.posEnv as number[]
    expect([e[0], e[2], e[4], e[6]]).toEqual([100, 150, 150, 45])
    expect([e[3] - e[1], e[5] - e[1], e[7] - e[1]].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([0.5, 2, 3])
    const hp = h.args.posEnv as number[], hn = h.args.negEnv as number[]
    expect([hp[0], hp.at(-2), hn[0], hn.at(-2)]).toEqual([5000, 2500, -4000, -2000])
  })
  it('stages the elements Perform leaves out of gravity, and installs them after it', () => {
    const staged = [...model.elements.values()].filter((e) => e.args.staged === true)
    expect(staged.map((e) => e.eleType)).toEqual(['zeroLength', 'ElasticTimoshenkoBeamColumn', 'ElasticTimoshenkoBeamColumn', 'zeroLength', 'zeroLength'])
    const p = initProject({ ndm: 3, ndf: 6, units: r.units, writes: r.writes, analysisCommands: r.analysisCommands })
    const { input } = compileInputV1(withAnalysisModel(p.model).model, p.analysis)
    expect(input!.stagedElements!.elementKind).toHaveLength(5)
    expect(input!.sequence.stages.map((st) => st.kind)).toEqual(['static', 'installStaged', 'modal'])
  })
  it('compiles fiber walls to Carapace in Perform order, with their sections uncentred', () => {
    const p = initProject({ ndm: 3, ndf: 6, units: r.units, writes: r.writes, analysisCommands: r.analysisCommands })
    const { input, diagnostics } = compileInputV1(withAnalysisModel(p.model).model, p.analysis)
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const fw = input!.fiberWalls!
    // Ring order 1 2 4 3 → Perform I J K L = 1 2 3 4 (as rows of the node table).
    const rowOf = (id: number) => [...p.model.nodes.keys()].sort((a, b) => a - b).indexOf(id)
    expect(fw.nodeIds.slice(0, 4)).toEqual([1, 2, 3, 4].map(rowOf))
    expect(fw.shearStiffness).toEqual([9600, 9600])
    expect(fw.pDelta).toEqual([true, true])
    const sec = fw.fiberSection[0], { sectionOffsets, y } = input!.fibers!
    expect(y.slice(sectionOffsets[sec], sectionOffsets[sec + 1])).toEqual([-25, -25, 25, 25])
  })
  it('saves and opens fiber walls, and warns in the script that OpenSees lacks them', () => {
    const p = initProject({ ndm: 3, ndf: 6, units: r.units, writes: r.writes, analysisCommands: r.analysisCommands })
    const doc = captureProject({ model: p.model, analysisHistory: p.analysis, gridlines: [], levels: [], nextGridlineId: 1, nextLevelId: 1, savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null, viewSettings: { showGrid: true }, unitPrefs: {}, hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW })
    const back = parseProject(serializeProject(doc))
    expect(back.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const walls = (m: typeof p.model) => [...m.elements.values()].filter((e) => e.eleType === 'FiberWall')
    expect(walls(back.project!.model)).toEqual(walls(p.model))
    const script = exportScript(p.model, p.analysis, 'py')
    expect(script).toContain("ops.element('MVLEM_3D', ")
    expect(script).toContain('written as MVLEM_3D, an approximation')
  })
  it.runIf(opensesAvailable)('exports a script real OpenSees runs (fiber walls as MVLEM_3D)', () => {
    const p = initProject({ ndm: 3, ndf: 6, units: r.units, writes: r.writes, analysisCommands: r.analysisCommands })
    const run = runOpenSees(exportScript(p.model, p.analysis, 'py'))
    if (!run.ok) console.log(run.stderr.slice(-3000))
    expect(run.failures).toEqual([])
    expect(run.ok).toBe(true)
  })
  it('runs in Carapace', () => {
    const p = initProject({ ndm: 3, ndf: 6, units: r.units, writes: r.writes, analysisCommands: r.analysisCommands })
    const out = runCarapaceModal(p.model, p.analysis)
    expect(out.error).toBeNull()
    expect(out.stages[0].modes.length).toBeGreaterThan(0)
  })
})

const hystereticSm = (pts: Pt[], pinch: number) => ({ kind: 'hystereticSm', posEnv: pts, negEnv: pts.map(([f, d]) => [-f, -d]), pinch: [1, pinch] }) as never

describe('energy factor fit', () => {
  it('pinches the loop to Perform\'s energy factor', () => {
    const steel: Pt[] = [[69, 69 / 29000], [95, 0.09], [95, 0.18]]
    const pinch = fitPinch(steel, steel, 0.01, 0.6)
    const ratio = loopArea(hystereticSm(steel, pinch), 0.01) / loopArea(hystereticSm(steel, 1), 0.01)
    expect(ratio).toBeCloseTo(0.6, 2)
    const hinge = sidePoints({ initial: 0, pos: { y: 100, u: 150, du: 0.5, dx: 5, dl: 2, dr: 3, ru: 0.3 } }, 'pos', 1e5)
    expect(hinge).toEqual([[100, 0.001], [150, 0.501], [150, 2.001], [45, 3.001]])
    const p = fitPinch(hinge, hinge, hinge[1][1], 0.45)
    expect(p).toBeGreaterThan(0.01); expect(p).toBeLessThan(1)
    // No strength loss: carried on flat to X, or to twice the last deformation without one.
    expect(sidePoints({ initial: 1000, pos: { y: 10, u: 12, du: 0.1, dx: 0.5 } }, 'pos')).toEqual([[10, 0.01], [12, 0.1], [12, 0.5]])
    expect(sidePoints({ initial: 1000, pos: { y: 10 } }, 'pos')).toEqual([[10, 0.01], [10, 0.02]])
  })
})

describe('frame axes', () => {
  it('puts axis 2 along +H1 for columns and up for beams', () => {
    expect(frameAxes([0, 0, 0], [0, 0, 10], 0).y).toEqual([1, 0, 0])
    const b = frameAxes([0, 0, 0], [10, 0, 0], 0)
    expect(b.y).toEqual([0, 0, 1]); expect(b.z).toEqual([0, -1, 0])
  })
})

// The full sample model (a client project, not in the repo): PERFORM_ECHO=<dir with ECHO.txt and ECHO001.txt>.
const SAMPLE = process.env.PERFORM_ECHO
describe.runIf(SAMPLE && existsSync(join(SAMPLE, 'ECHO.txt')))('Perform-3D sample model', () => {
  it('imports and runs', () => {
    const r = importPerform(readFileSync(join(SAMPLE!, 'ECHO.txt'), 'utf8'), [readFileSync(join(SAMPLE!, 'ECHO001.txt'), 'utf8')], { modes: 3 })
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const p = initProject({ ndm: 3, ndf: 6, units: r.units, writes: r.writes, analysisCommands: r.analysisCommands })
    const out = runCarapaceModal(p.model, p.analysis)
    expect(out.error).toBeNull()
    const periods = out.stages[0].modes.map((md: { frequency: number }) => (2 * Math.PI) / md.frequency)
    console.log('periods', periods)
  }, 600_000)
})
