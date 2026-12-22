import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tokenize, parseE2k, isE2k } from '@/app/lib/etabs/parse'
import { frameAxes } from '@/app/lib/etabs/build'
import { importE2k } from '@/app/lib/etabs'
import { tributaryLineLoads, twoWayLineLoads, lineLoadIntegral } from '@/app/lib/etabs/tributary'
import { initProject } from '@/app/lib/ops/project'
import { canImport, initParamsOf, readImportFiles } from '@/app/lib/project/open'
import { executeOp } from '@/app/lib/ops/registry'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { comboCases } from '@/app/lib/combos'
import { assignmentsOf } from '@/app/lib/assignments'
import { storyLoadPoint } from '@/app/lib/floorDiaphragms'
import { lineLoadExtent } from '@/app/lib/lineLoads'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { exportScript } from '@/app/lib/exportScript'
import { captureProject } from '@/app/lib/project/types'
import { serializeProject } from '@/app/lib/project/serialize'
import { parseProject } from '@/app/lib/project/parse'
import { DEFAULT_PLOT_VIEW } from '@/app/types/plotView'
import { DEFAULT_RESULTS_VIEW } from '@/app/types/resultsView'
import type { Model } from '@/app/types/model'

/**
 * A two-story box, 240 × 240 in, kip-in: walls on lines 1 and 2 (along X), a floor with a rigid diaphragm at each story, a beam on line B
 * pinned at its ends and hung from the floor (cardinal point 8), story user loads, a two-way area load, a mass source from loads, modal,
 * static and response spectrum cases, a linear combination and an envelope. `oneWay` makes the floor one-way: walls on lines A and B
 * (along Y) instead, which the span (X) reaches.
 */
function fixture(opts: { oneWay?: boolean; membrane?: boolean; transform?: boolean; semiRigid?: boolean } = {}) {
  const walls = opts.oneWay ? [['W1', '1', '4'], ['W2', '2', '3']] : [['W1', '1', '2'], ['W2', '4', '3']]
  return `$ File fixture.e2k saved 2026-12-21
$ PROGRAM INFORMATION
  PROGRAM  "ETABS"  VERSION "23.2.0"
$ CONTROLS
  UNITS  "KIP"  "IN"  "F"
  PREFERENCE  MERGETOL 0.01
$ STORIES - IN SEQUENCE FROM TOP
  STORY "Story2"  HEIGHT 120 SIMILARTO "Story1"
  STORY "Story1"  HEIGHT 120 MASTERSTORY "Yes"
  STORY "Base"  ELEV 0
$ GRIDS
  GRIDSYSTEM "G1"  TYPE "CARTESIAN"  BUBBLESIZE 60
  GRID "G1"  LABEL "A"  DIR "X"  COORD 0 VISIBLE "Yes"  BUBBLELOC "End"
  GRID "G1"  LABEL "B"  DIR "X"  COORD 240 VISIBLE "Yes"  BUBBLELOC "End"
  GRID "G1"  LABEL "1"  DIR "Y"  COORD 0 VISIBLE "Yes"  BUBBLELOC "Start"
  GRID "G1"  LABEL "2"  DIR "Y"  COORD 240 VISIBLE "Yes"  BUBBLELOC "Start"
$ DIAPHRAGM NAMES
  DIAPHRAGM "D1"    TYPE ${opts.semiRigid ? 'SEMIRIGID' : 'RIGID'}
$ MATERIAL PROPERTIES
  MATERIAL  "C30"    TYPE "Concrete"    WEIGHTPERVOLUME 8.68e-05
  MATERIAL  "C30"    SYMTYPE "Isotropic"  E 4000  U 0.2  A 5.5E-06
  MATERIAL  "C30"    FC 4
$ FRAME SECTIONS
  FRAMESECTION  "B12x24"  MATERIAL "C30"  SHAPE "Concrete Rectangular"  D 24 B 12
$ SLAB PROPERTIES
  SHELLPROP  "Slab8"  PROPTYPE  "Slab"  MATERIAL "C30"  MODELINGTYPE "${opts.membrane ? 'Membrane' : 'ShellThin'}"  SLABTYPE "Slab"  SLABTHICKNESS 8${opts.oneWay ? ' ONEWAYLOADDIST "Yes"' : ''}
$ WALL PROPERTIES
  SHELLPROP  "Wall ""10"""  PROPTYPE  "Wall"  MATERIAL "C30"  MODELINGTYPE "ShellThin"  WALLTHICKNESS 10
$ POINT COORDINATES
  POINT "1"  0 0
  POINT "2"  240 0
  POINT "3"  240 240
  POINT "4"  0 240
$ LINE CONNECTIVITIES
  LINE  "B1"  BEAM  "2"  "3"  0
$ AREA CONNECTIVITIES
${walls.map(([n, a, b]) => `  AREA "${n}"  PANEL  4  "${a}"  "${b}"  "${b}"  "${a}"  1  1  0  0`).join('\n')}
  AREA "F1"  FLOOR  4  "1"  "2"  "3"  "4"  0  0  0  0
$ POINT ASSIGNS
${['1', '2', '3', '4'].map((p) => `  POINTASSIGN  "${p}"  "Base"  RESTRAINT "UX UY UZ RX RY RZ"`).join('\n')}
$ LINE ASSIGNS
${['Story2', 'Story1'].map((s) => `  LINEASSIGN  "B1"  "${s}"  SECTION "B12x24"  RELEASE "TI M3I M3J"CARDINALPT 8  ${opts.transform ? 'TRANSFORMSTIFF "Yes"  ' : ''}MAXSTASPC 24 AUTOMESH "YES"`).join('\n')}
$ AREA ASSIGNS
${['Story2', 'Story1'].flatMap((s) => [
  ...walls.map(([n]) => `  AREAASSIGN  "${n}"  "${s}"  SECTION "Wall ""10"""  PROPMODF11 0.5 PROPMODF22 0.5 PIER  "P${n}"  OBJMESHTYPE "AUTOMESH"  ADDRESTRAINT "Yes"`),
  `  AREAASSIGN  "F1"  "${s}"  SECTION "Slab8"  DIAPH  "D1"  OBJMESHTYPE "DEFAULT"`,
]).join('\n')}
$ FUNCTIONS
  FUNCTION "Spec"  FUNCTYPE "SPECTRUM"  DAMPRATIO 0.05  SPECTYPE "USER"
  FUNCTION "Spec"  TIMEVAL "0  1  0.5  1  1  0.5  4  0.1"
$ LOAD PATTERNS
  LOADPATTERN "Dead"  TYPE  "Dead"  SELFWEIGHT  1
  LOADPATTERN "Live"  TYPE  "Live"  SELFWEIGHT  0
  LOADPATTERN "EQX"  TYPE  "Seismic"  SELFWEIGHT  0
  SEISMIC "EQX"  "User Loads"
  SEISMIC "EQX"  USERLOAD   SET 1  "Story2"  "D1"  FX 20
  SEISMIC "EQX"  USERLOAD   SET 1  "Story1"  "D1"  FX 10  MZ 100
$ SHELL OBJECT LOADS
${['Story2', 'Story1'].map((s) => `  AREALOAD  "F1"  "${s}"  TYPE "UNIFF"  DIR "GRAV"  LC "Live"  FVAL 0.0005`).join('\n')}
$ ANALYSIS OPTIONS
  AUTOMESHOPTIONS  MESHTYPE  "RECTANGULAR"  FLOORMESHMAXSIZE  60 WALLMESHMAXSIZE  60
$ MASS SOURCE
  MASSSOURCE  "MsSrc1"    INCLUDEELEMENTS "No"    INCLUDEADDEDMASS "No"    INCLUDELOADS "Yes"    INCLUDELATERALMASS "Yes"    INCLUDEVERTICALMASS "No"    LUMPATSTORIES "Yes"    ISDEFAULT "Yes"
  MASSSOURCELOAD  "MsSrc1"  "Dead"  1
$ LOAD CASES
  LOADCASE "Modal"  TYPE  "Modal - Eigen"  INITCOND  "PRESET"
  LOADCASE "Modal"  MAXMODES  6 MINMODES  1
  LOADCASE "Dead"  TYPE  "Linear Static"  INITCOND  "PRESET"
  LOADCASE "Dead"  LOADPAT  "Dead"  SF  1
  LOADCASE "Live"  TYPE  "Linear Static"  INITCOND  "PRESET"
  LOADCASE "Live"  LOADPAT  "Live"  SF  1
  LOADCASE "EQX"  TYPE  "Linear Static"  INITCOND  "PRESET"
  LOADCASE "EQX"  LOADPAT  "EQX"  SF  1
  LOADCASE "RSX"  TYPE  "Response Spectrum"  MODALCASE  "Modal"
  LOADCASE "RSX"  ACCEL  "U1"  FUNC  "Spec"  SF  386.09
  LOADCASE "RSX"  MODALDAMPTYPE  "Constant"  CONSTDAMP  0.05
  LOADCASE "RSX"  ECCENRATIOTYPICAL  0.05
$ LOAD COMBINATIONS
  COMBO "ULS"  TYPE "Linear Add"
  COMBO "ULS"  LOADCASE "Dead"  SF 1.25
  COMBO "ULS"  LOADCASE "Live"  SF 1.5
  COMBO "ULS+E"  TYPE "Linear Add"
  COMBO "ULS+E"  LOADCOMBO "ULS"  SF 1
  COMBO "ULS+E"  LOADCASE "EQX"  SF 1
  COMBO "ENV"  TYPE "Envelope"
  COMBO "ENV"  LOADCOMBO "ULS"  SF 1
  COMBO "ENV"  LOADCOMBO "ULS+E"  SF 1
  COMBO "ABS"  TYPE "Absolute Add"
  COMBO "ABS"  LOADCASE "EQX"  SF 1
$ STEEL DESIGN PREFERENCES
  STEELPREFERENCE  CODE "AISC 360-10"
$ END OF MODEL FILE
`
}

const project = (text: string) => { const r = importE2k(text); return { r, p: initProject(initParamsOf(r)) } }
const zOf = (m: Model, nodes: number[]) => nodes.map((n) => m.nodes.get(n)!.coords[2])
const close = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)))

describe('e2k reader', () => {
  it('labels a wall by its pier, so panels of a pier that are also in a spandrel stay in it', () => {
    const labels = (assign: string) => { const { p } = project(fixture().replaceAll('PIER  "PW1"', assign)); return [...p.model.elements.values()].filter((e) => e.eleType === 'area').map((e) => e.args.label) }
    expect(labels('PIER  "PW1"  SPANDREL  "S1"').filter((l) => l === 'PW1')).toHaveLength(2)
    expect(labels('PIER  "None"  SPANDREL  "S1"').filter((l) => l === 'S1')).toHaveLength(2)
    expect(labels('PIER  "None"').filter((l) => l === 'W1')).toHaveLength(2)
  })

  it('tokenizes quoted names with doubled quotes and a quote glued to the next key', () => {
    expect(tokenize('SHELLPROP  "PC Wall 10"""  PROPTYPE  "Wall"').toks).toEqual(['SHELLPROP', 'PC Wall 10"', 'PROPTYPE', 'Wall'])
    const t = tokenize('LINEASSIGN  "C3"  "L37"  RELEASE "PINNED"CARDINALPT 5')
    expect(t.toks).toEqual(['LINEASSIGN', 'C3', 'L37', 'RELEASE', 'PINNED', 'CARDINALPT', '5'])
    expect(t.quoted).toEqual([false, true, true, false, true, false, false])
  })

  it('reads the tables and recognises the file', () => {
    const text = fixture()
    expect(isE2k(text)).toBe(true)
    expect(isE2k('model basic -ndm 3')).toBe(false)
    const m = parseE2k(text)
    expect(m.units).toEqual({ force: 'KIP', length: 'IN' })
    expect(m.stories.map((s) => s.name)).toEqual(['Story2', 'Story1', 'Base'])
    expect(m.areas.get('W1')).toMatchObject({ kind: 'PANEL', points: ['1', '2', '2', '1'], below: [1, 1, 0, 0] })
    expect(m.userLoads).toEqual([
      expect.objectContaining({ pattern: 'EQX', story: 'Story2', diaphragm: 'D1', fx: 20 }),
      expect.objectContaining({ pattern: 'EQX', story: 'Story1', diaphragm: 'D1', fx: 10, mz: 100 }),
    ])
    expect(m.functions.get('Spec')?.values).toEqual([[0, 1], [0.5, 1], [1, 0.5], [4, 0.1]])
    expect(m.combos.find((c) => c.name === 'ULS+E')?.items).toEqual([{ name: 'ULS', isCombo: true, sf: 1 }, { name: 'EQX', isCombo: false, sf: 1 }])
    expect(m.diagnostics.some((d) => /DESIGN PREFERENCES/.test(d.message))).toBe(false) // design settings are skipped silently
  })

  it('takes a member\'s local axes as ETABS does', () => {
    expect(frameAxes([0, 0, 0], [0, 0, 10])).toEqual({ e1: [0, 0, 1], e2: [1, 0, 0], e3: [0, 1, 0] }) // column: 2 along +X
    const beam = frameAxes([0, 0, 0], [10, 0, 0])
    expect(beam.e2).toEqual([0, 0, 1]) // beam: 2 up
    const turned = frameAxes([0, 0, 0], [10, 0, 0], 90)
    turned.e2.forEach((v, k) => close(v, beam.e3[k]))
  })
})

describe('e2k import', () => {
  it('builds levels, grids, walls, floors with their diaphragm, and members', () => {
    const { r, p } = project(fixture())
    expect(r.units).toEqual({ force: 'kip', length: 'in', time: 's' })
    expect(r.levels?.map((l) => [l.label, l.height])).toEqual([['Base', 0], ['Story1', 120], ['Story2', 120]])
    expect(r.gridlines?.map((g) => g.label)).toEqual(['A', 'B', '1', '2'])
    const m = p.model
    const areas = [...m.elements.values()].filter((e) => e.eleType === 'area')
    const floors = areas.filter((e) => new Set(zOf(m, e.nodes)).size === 1), walls = areas.filter((e) => new Set(zOf(m, e.nodes)).size > 1)
    expect([floors.length, walls.length]).toEqual([2, 4])
    expect(floors.every((f) => f.args.diaphragm === 'D1')).toBe(true)
    expect(walls.map((w) => w.args.label).sort()).toEqual(['PW1', 'PW1', 'PW2', 'PW2'])
    // Walls on the base: the bottom edge is supported along its length; the shell modifiers ride on the section.
    expect(walls.filter((w) => Math.min(...zOf(m, w.nodes)) === 0).every((w) => (w.args.edgeSupports as unknown[])?.length === 1)).toBe(true)
    expect(m.sections.get(Number(walls[0].args.secTag))?.args).toMatchObject({ eMod: 4000, nu: 0.2, h: 10, modifiers: { f11: 0.5, f22: 0.5 } })
    // The beam: pinned about local 3 (its strong axis, OpenSees z), node to node (its cardinal point only places the drawn section), and
    // released for torsion at one end, so it carries none.
    const beams = [...m.elements.values()].filter((e) => e.eleType === 'ElasticBeamColumn')
    expect(beams).toHaveLength(2)
    expect(beams[0].args).toMatchObject({ A: 288, Iz: (12 * 24 ** 3) / 12, Iy: (24 * 12 ** 3) / 12, releasez: 3 })
    expect(beams[0].args.releasey).toBeUndefined()
    expect(m.geomTransfs.get(Number(beams[0].args.transfTag))?.args).not.toHaveProperty('dI')
    expect(Number(beams[0].args.J)).toBeLessThan(0.1)
    expect(r.diagnostics.some((d) => /releases other than moments/.test(d.message))).toBe(false)
    expect([...m.fixes.values()]).toHaveLength(4)
  })

  it('offsets a member by its cardinal point only when ETABS transforms its stiffness for it', () => {
    const { p } = project(fixture({ transform: true }))
    const beam = [...p.model.elements.values()].find((e) => e.eleType === 'ElasticBeamColumn')!
    // Cardinal point 8 (top centre): the axis 12 in below the floor.
    expect(p.model.geomTransfs.get(Number(beam.args.transfTag))?.args).toMatchObject({ dI: [0, 0, -12], dJ: [0, 0, -12] })
  })

  it('gives a membrane floor no stiffness out of plane, transverse shear included, and a free mesh', () => {
    const { p } = project(fixture({ membrane: true, semiRigid: true }))
    const floor = [...p.model.elements.values()].find((e) => e.args.label === 'F1')!
    expect(floor.args.meshMethod).toBe('free')
    expect(p.model.sections.get(Number(floor.args.secTag))?.args.modifiers).toEqual({ m11: 1e-6, m22: 1e-6, m12: 1e-6, v13: 1e-6, v23: 1e-6 })
  })

  it('imports loads, the mass source, the cases and the combinations', () => {
    const { r, p } = project(fixture())
    const m = p.model
    const pat = (name: string) => [...m.patterns.values()].find((x) => x.name === name)!
    expect(pat('Dead').children.some((c) => c.kind === 'eleLoad' && c.args.loadType === 'Shell self-weight')).toBe(true)
    expect(pat('Live').children.filter((c) => c.kind === 'eleLoad' && c.args.pressure === -0.0005)).toHaveLength(2)
    expect(pat('EQX').children.map((c) => [c.kind, c.args.fx, c.args.mz])).toEqual([['diaphragmLoad', 20, 0], ['diaphragmLoad', 10, 100]])
    expect(m.massSource).toEqual({ patterns: [{ id: pat('Dead').id, factor: 1 }], g: 386.088582677, lateralOnly: true })
    const blocks = p.analysis.commands.map((c) => (c.type === 'ANALYSIS_BLOCK' ? c.blockId : c.type))
    expect(blocks).toEqual(['whole-model-recorder', 'run-eigen-analysis', 'run-gravity-analysis', 'run-gravity-analysis', 'run-gravity-analysis', 'run-response-spectrum'])
    expect(p.analysis.commands[5]).toMatchObject({ params: { direction: 'X', modes: 6, scale: 386.09, damping: 0.05 } })
    expect(m.timeSeries.get(2)?.args).toMatchObject({ type: 'Path', time: [0, 0.5, 1, 4], values: [1, 1, 0.5, 0.1], '-useLast': true })
    expect(p.report.comboSet.combos.map((c) => [c.name, c.factors])).toEqual([
      ['ULS', { 'static-load': 1.25, 'static-load-2': 1.5 }], ['ULS+E', { 'static-load': 1.25, 'static-load-2': 1.5, 'static-load-3': 1 }],
    ])
    expect(p.report.comboSet.envelopes).toEqual([{ id: 3, name: 'ENV', combos: [1, 2] }])
    expect(p.report.comboSet.caseTypes).toMatchObject({ 'static-load': 'D', 'static-load-2': 'L', 'static-load-3': 'E', 'response-spectrum': 'E' })
    const warned = r.diagnostics.map((d) => d.message).join('\n')
    expect(warned).toMatch(/accidental eccentricity/)
    expect(warned).toMatch(/"ABS" \(Absolute Add\) is not imported/)
  })

  it('makes one rigid diaphragm per floor over its mesh, with the story loads at its centre of mass', () => {
    const { p } = project(fixture())
    const a = withAnalysisModel(p.model).model
    const diaphragms = [...a.mpConstraints.values()].filter((c) => c.kind === 'rigidDiaphragm')
    expect(diaphragms).toHaveLength(2)
    for (const d of diaphragms) {
      const r = Number(d.args.rNodeTag), held = d.args.cNodeTags as number[]
      const z = a.nodes.get(r)!.coords[2]
      // Every node of the floor's mesh is held (more than its four corners), all at the floor's elevation.
      expect(held.length).toBeGreaterThan(4)
      expect(held.every((n) => a.nodes.get(n)!.coords[2] === z)).toBe(true)
      // The retained node is at the centre of mass: on the box's axis of symmetry (y = 120), drawn toward the beam on line B (x = 240).
      close(a.nodes.get(r)!.coords[1], 120, 1e-6)
      expect(a.nodes.get(r)!.coords[0]).toBeGreaterThan(121)
      expect(a.masses.get(r)?.values[0]).toBeGreaterThan(0)
    }
    const eqx = [...a.patterns.values()].find((x) => x.name === 'EQX')!
    const nodal = eqx.children.flatMap((c) => c.args.nodal as number[][])
    expect(nodal.map((q) => q[1]).sort()).toEqual([10, 20])
    expect(nodal.every((q) => diaphragms.some((d) => Number(d.args.rNodeTag) === q[0]))).toBe(true)
    const c = compileInputV1(p.model, p.analysis)
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(c.input).toBeTruthy()
  })

  it('sends a one-way floor\'s area load to the supports across its span, conserving it', () => {
    const { r, p } = project(fixture({ oneWay: true }))
    const live = [...p.model.patterns.values()].find((x) => x.name === 'Live')!
    expect(live.children.every((c) => c.kind === 'lineLoad')).toBe(true)
    expect(r.diagnostics.some((d) => /found no|finds no/.test(d.message))).toBe(false)
    const a = withAnalysisModel(p.model).model
    const resolved = [...a.patterns.values()].find((x) => x.name === 'Live')!.children.flatMap((c) => c.args.nodal as number[][])
    // 0.0005 ksi over 240 × 240 at two stories, all downward, half on each wall line (x = 0 and x = 240).
    close(resolved.reduce((s, q) => s + q[3], 0), -0.0005 * 240 * 240 * 2, 1e-9)
    const onLine = (x: number) => resolved.filter((q) => Math.abs(a.nodes.get(q[0])!.coords[0] - x) < 1e-6).reduce((s, q) => s + q[3], 0)
    close(onLine(0), -0.0005 * 240 * 240, 1e-9)
    close(onLine(240), -0.0005 * 240 * 240, 1e-9)
    // The export writes them as nodal loads and keeps the authored line load in the saved project.
    expect(exportScript(p.model, p.analysis, 'py')).toMatch(/ops\.load\(/)
  })

  it('imports a one-way membrane floor on a rigid diaphragm as "diaphragm and mass only", its load and self-weight still carried', () => {
    const { r, p } = project(fixture({ membrane: true, oneWay: true })), { p: slab } = project(fixture({ oneWay: true }))
    const floors = [...p.model.elements.values()].filter((e) => e.args.diaphragm)
    expect(floors).toHaveLength(2)
    expect(floors.every((e) => e.args.diaphragmOnly === true)).toBe(true)
    expect(r.diagnostics.some((d) => /diaphragm and mass only/.test(d.message))).toBe(true)
    const a = withAnalysisModel(p.model), b = withAnalysisModel(slab.model).model
    expect(a.problems.filter((x) => x.severity === 'error')).toEqual([])
    const live = [...a.model.patterns.values()].find((x) => x.name === 'Live')!.children.flatMap((c) => c.args.nodal as number[][])
    close(live.reduce((s, q) => s + q[3], 0), -0.0005 * 240 * 240 * 2, 1e-9)
    // Each story's mass is the meshed floor's.
    const mass = (m: Model) => [...m.masses.values()].reduce((s, x) => s + x.values[0], 0)
    close(mass(a.model), mass(b), 1e-6)
    expect(a.model.elements.size).toBeLessThan(b.elements.size)
  })

  it('imports a two-way membrane floor on a rigid diaphragm with its loads going to the nearest walls and beams', () => {
    const { p } = project(fixture({ membrane: true }))
    const floors = [...p.model.elements.values()].filter((e) => e.args.diaphragm)
    expect(floors.map((e) => [e.args.diaphragmOnly, e.args.twoWay])).toEqual([[true, true], [true, true]])
    const a = withAnalysisModel(p.model)
    expect(a.problems.filter((x) => x.severity === 'error')).toEqual([])
    const live = [...a.model.patterns.values()].find((x) => x.name === 'Live')!.children.flatMap((c) => c.args.nodal as number[][])
    close(live.reduce((s, q) => s + q[3], 0), -0.0005 * 240 * 240 * 2, 1e-9)
    // Walls on y = 0 and 240, a beam on x = 240: the beam's 45° triangle is a quarter of each floor.
    const beam = live.filter((q) => { const c = a.model.nodes.get(q[0])!.coords; return c[0] === 240 && c[1] > 0 && c[1] < 240 }).reduce((s, q) => s + q[3], 0)
    expect(beam / (-0.0005 * 240 * 240 * 2)).toBeGreaterThan(0.2)
    expect(beam / (-0.0005 * 240 * 240 * 2)).toBeLessThanOrEqual(0.25)
  })

  it('keeps line and story loads through save and open', () => {
    const { p } = project(fixture({ oneWay: true }))
    const doc = captureProject({
      model: p.model, analysisHistory: p.analysis, gridlines: p.layout.gridlines, levels: p.layout.levels, nextGridlineId: p.layout.nextGridlineId, nextLevelId: p.layout.nextLevelId,
      savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null, viewSettings: { showGrid: true }, unitPrefs: {}, hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW, comboSet: p.report.comboSet,
    })
    const back = parseProject(serializeProject(doc))
    expect(back.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const children = (m: Model) => [...m.patterns.values()].map((x) => x.children)
    expect(children(back.project!.model)).toEqual(children(p.model))
    expect(back.project!.model.elements.get(3)?.args).toEqual(p.model.elements.get(3)?.args) // area args (diaphragm) survive
  })
})

describe('File › Import with an .e2k', () => {
  /** What the Import button does: read the picked file, then the preview dialog's `project.init`. */
  const importFile = async (text: string) => {
    const read = await readImportFiles([new File([text], 'tower.e2k')])
    if ('error' in read) throw new Error(read.error)
    expect(canImport(read.result)).toBe(true)
    const empty = { project: initProject({ ndm: 3, ndf: 6 }), selection: { scene: { nodes: [], elements: [] }, entity: null, analysis: { index: null, insertAt: null }, previous: null }, view: { kind: '3d' as const } }
    const r = executeOp(empty, 'project.init', initParamsOf(read.result))
    expect((r.diagnostics ?? []).filter((d) => d.severity === 'error')).toEqual([])
    return { ...empty.project, ...r.project } as typeof empty.project
  }

  it.each([['two-way', false, false], ['one-way', true, false], ['one-way membrane', true, true]])('reads the file, builds the project and runs it in equilibrium (%s floors)', async (_, oneWay, membrane) => {
    const p = await importFile(fixture({ oneWay, membrane }))
    const run = runCarapace(p.model, p.analysis)
    expect(run.error).toBeNull()
    const base = new Set([...withAnalysisModel(p.model).model.nodes.values()].filter((n) => n.coords[2] === 0).map((n) => n.id))
    const plans = run.compile.recorderPlans.filter((q) => q.kind === 'reaction' && base.has(q.targetTag))
    expect(plans.length).toBeGreaterThan(4)
    /** The base reactions a stage adds (loads are held, so each stage's last row less its initial one). */
    const added = (stageId: string, dof: number) => {
      const stage = run.compile.input!.sequence.stages.findIndex((s) => s.id === stageId), last = run.stageOfStep.lastIndexOf(stage), before = run.initial.get(stage)!
      return plans.reduce((s, q) => s + run.columns[q.columnOffset + dof][last] - before[q.columnOffset + dof], 0)
    }
    close(added('static-load-2', 2), 0.0005 * 240 * 240 * 2, 1e-6) // Live: both floors
    close(added('static-load-3', 0), -30, 1e-6) // EQX: 20 + 10 at the diaphragms
    // Dead: four walls 240 × 120 × 10, two slabs 240 × 240 × 8, two beams 240 × 24 × 12.
    close(added('static-load', 2), 8.68e-5 * (4 * 240 * 120 * 10 + 2 * 240 * 240 * 8 + 2 * 240 * 24 * 12), 1e-6)
  })

  it('refuses two files at once', async () => {
    const f = () => new File([fixture()], 'a.e2k')
    expect(await readImportFiles([f(), f()])).toEqual({ error: 'Choose one ETABS .e2k file.' })
  })

  it('names the cases as ETABS does and shares one spectrum between them', async () => {
    const text = fixture().replace('$ LOAD COMBINATIONS', `  LOADCASE "RSY"  TYPE  "Response Spectrum"  MODALCASE  "Modal"
  LOADCASE "RSY"  ACCEL  "U2"  FUNC  "Spec"  SF  386.09
  LOADCASE "Gravity"  TYPE  "Linear Static"
  LOADCASE "Gravity"  LOADPAT  "Dead"  SF  1
  LOADCASE "Gravity"  LOADPAT  "Live"  SF  0.5
$ LOAD COMBINATIONS`)
    const p = await importFile(text)
    expect(comboCases(p.model, p.analysis).map((c) => c.name)).toEqual(['Dead', 'Live', 'EQX', 'RSX', 'RSY', 'Gravity'])
    expect(p.model.timeSeries.size).toBe(2) // Linear and the one spectrum
  })

  it('shows floor diaphragms, story loads and line loads where they act', async () => {
    const p = await importFile(fixture({ oneWay: true })), m = p.model
    const area = (label: string) => [...m.elements.values()].find((e) => e.args.label === label)!
    const rows = (id: number) => assignmentsOf(m, { kind: 'element', id })
    const floor = rows(area('F1').id)
    expect(floor.some((r) => r.label === 'Rigid diaphragm' && r.parts[0] === 'D1')).toBe(true)
    expect(floor.some((r) => r.label === 'EQX' && r.parts.includes('at the centre of mass'))).toBe(true)
    expect(rows(area('PW1').id).some((r) => r.label === 'Live' && r.parts[0] === 'line load')).toBe(true)
    const remove = floor.find((r) => r.label === 'Rigid diaphragm')!.remove!
    const next = executeOp({ project: p, selection: { scene: { nodes: [], elements: [] }, entity: null, analysis: { index: null, insertAt: null }, previous: null }, view: { kind: '3d' } }, remove.id, remove.params as never)
    expect(next.project!.model!.elements.get(area('F1').id)!.args).not.toHaveProperty('diaphragm')
    // Drawn: the story load at the middle of its floor, the line load over the support's length with its total.
    const eqx = [...m.patterns.values()].find((x) => x.name === 'EQX')!.children[0], live = [...m.patterns.values()].find((x) => x.name === 'Live')!.children[0]
    expect(storyLoadPoint(eqx.args, m.nodes, m.elements.values())?.slice(0, 2)).toEqual([120, 120])
    close(lineLoadExtent(live.args)!.total, 0.0005 * 240 * 120, 1e-9)
  })
})

describe('one-way distribution', () => {
  const rect = { outline: [[0, 0], [10, 0], [10, 4], [0, 4]] as [number, number][], openings: [], z: 0, span: [1, 0] as [number, number] }
  const at = (x: number): { a: [number, number, number]; b: [number, number, number] } => ({ a: [x, 0, 0], b: [x, 4, 0] })
  const total = (w: [number, number][]) => lineLoadIntegral(w, -Infinity, Infinity)

  it('splits a strip between two supports and gives an overhang to its support', () => {
    const r = tributaryLineLoads(rect, [at(2), at(10)], 0, 0.1)
    expect(r.lost).toBe(0)
    close(r.total, 40)
    close(total(r.segments[0].w), 4 * (2 + 4)) // overhang 2 + half of 8, over the 4 m width
    close(total(r.segments[1].w), 4 * 4)
  })

  it('loses what reaches no support, and a support along the span takes nothing', () => {
    const r = tributaryLineLoads(rect, [{ a: [0, 0, 0], b: [10, 0, 0] }], 0, 0.1)
    expect(r.segments).toEqual([])
    close(r.lost, 40)
  })

  it('integrates a piecewise linear load with a shape function exactly', () => {
    const w: [number, number][] = [[0, 2], [4, 2], [4, 1], [6, 1]]
    close(lineLoadIntegral(w, -Infinity, Infinity), 10)
    close(lineLoadIntegral(w, 0, 4, (s) => s / 4), 4)
  })
})

describe('two-way distribution', () => {
  type P3 = [number, number, number]
  const seg = (x0: number, y0: number, x1: number, y1: number): { a: P3; b: P3 } => ({ a: [x0, y0, 0], b: [x1, y1, 0] })
  const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][]
  const sides = [seg(0, 0, 10, 0), seg(10, 0, 10, 4), seg(0, 4, 10, 4), seg(0, 0, 0, 4)]
  const sum = (w: [number, number][] | undefined) => (w ? lineLoadIntegral(w, -Infinity, Infinity) : 0)
  const on = (r: ReturnType<typeof twoWayLineLoads>, g: { a: P3; b: P3 }) => r.segments.find((s) => s.a === g.a && s.b === g.b)?.w

  it('gives a rectangular bay its triangles and trapezoids', () => {
    const r = twoWayLineLoads({ outline: box(0, 0, 10, 4), openings: [], z: 0 }, sides, 0)
    expect(r.lost).toBe(0)
    close(r.total, 40); close(r.segments.reduce((s, x) => s + sum(x.w), 0), 40)
    // Short side: a triangle of height 2 (area 4). Long side: a trapezoid of height 2 (area 20 − 4 = 16).
    expect([sum(on(r, sides[0])), sum(on(r, sides[1])), sum(on(r, sides[2])), sum(on(r, sides[3]))]).toEqual([16, 4, 16, 4].map((v) => expect.closeTo(v, 6)))
    const between = (w: [number, number][], a: number, b: number) => lineLoadIntegral(w, a, b) / (b - a)
    expect(between(on(r, sides[0])!, 4, 6)).toBeCloseTo(2, 2)
    expect(between(on(r, sides[0])!, 0, 1)).toBeCloseTo(0.5, 1)
    expect(between(on(r, sides[1])!, 1.5, 2.5)).toBeCloseTo(1.75, 1)
  })

  it('takes an opening out, and goes round it to a support that can be reached', () => {
    // An opening across most of the floor just above the lower beam: the strip above it can't reach that beam straight down.
    const hole = box(1, 0.5, 9, 1), r = twoWayLineLoads({ outline: box(0, 0, 10, 4), openings: [hole], z: 0 }, [sides[0], sides[2]], 0)
    close(r.total, 36); expect(r.lost).toBe(0)
    close(r.segments.reduce((s, x) => s + sum(x.w), 0), 36)
    expect(lineLoadIntegral(on(r, sides[0])!, 3, 7) / 4).toBeCloseTo(0.5, 6) // only the strip below the opening
    expect(lineLoadIntegral(on(r, sides[2])!, 3, 7) / 4).toBeCloseTo(3, 6)
  })

  it('counts supports only where they lie on the floor, skew ones too, and one of two at one place', () => {
    const outside = seg(-5, 5, 15, 5), long = seg(-5, 0, 15, 0), r = twoWayLineLoads({ outline: box(0, 0, 10, 4), openings: [], z: 0 }, [outside, long, seg(0, 0, 10, 0)], 0)
    expect(r.segments).toHaveLength(1)
    close(sum(on(r, long)), 40)
    expect(lineLoadIntegral(on(r, long)!, -Infinity, 5)).toBe(0) // nothing before the floor starts, 5 along it
    const skew = twoWayLineLoads({ outline: box(0, 0, 4, 4), openings: [], z: 0 }, [seg(0, 0, 4, 4)], 0)
    close(sum(skew.segments[0].w), 16)
    close(lineLoadIntegral(skew.segments[0].w, 0, Math.SQRT2 * 2), 8, 1e-2)
    expect(twoWayLineLoads({ outline: box(0, 0, 4, 4), openings: [], z: 0 }, [outside], 0).lost).toBeCloseTo(16, 9)
  })
})

// Real models (not committed): E2K_SAMPLES=<folder> imports every .e2k there and requires no errors other than data the file lacks.
describe.runIf(!!process.env.E2K_SAMPLES)('e2k samples', () => {
  const dir = process.env.E2K_SAMPLES ?? ''
  const files = dir ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.e2k')) : []
  it.each(files)('%s imports', (f) => {
    const r = importE2k(readFileSync(`${dir}/${f}`, 'latin1'), { aisc: JSON.parse(readFileSync('public/sections.v16.json', 'utf8')) })
    const errors = r.diagnostics.filter((d) => d.severity === 'error' && !/no frame or area objects|missing dimensions/.test(d.message))
    expect(errors).toEqual([])
  })
})
