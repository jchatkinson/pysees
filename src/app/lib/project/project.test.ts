import { describe, expect, it } from 'vitest'
import { emptyAnalysisHistory, type AnalysisHistory } from '@/app/types/analysisCommands'
import { ALL_FIXTURES, modelFromWrites, plain, shellPressureFixture, type Fixture } from '@/app/lib/commands/testkit'
import { exportScript } from '@/app/lib/exportScript'
import { opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'
import { DEFAULT_PLOT_VIEW } from '@/app/types/plotView'
import { DEFAULT_RESULTS_VIEW } from '@/app/types/resultsView'
import { captureProject, type ProjectDocument } from '@/app/lib/project/types'
import { serializeProject } from '@/app/lib/project/serialize'
import { isProjectText, parseProject } from '@/app/lib/project/parse'
import { readScriptFile } from '@/app/lib/project/open'

const docOf = (f: { model: Fixture['model']; history: AnalysisHistory }, extra: Partial<Parameters<typeof captureProject>[0]> = {}): ProjectDocument => captureProject({
  model: f.model, analysisHistory: f.history, gridlines: [], levels: [], nextGridlineId: 1, nextLevelId: 1, savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null,
  viewSettings: { showGrid: true }, unitPrefs: {}, hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW, ...extra,
})

/** Complete persistent state, comparable regardless of map insertion order. */
const state = (d: ProjectDocument) => ({ ...d, model: { ...plain(d.model), nextIds: d.model.nextIds } })

function roundTrip(doc: ProjectDocument) {
  const text = serializeProject(doc)
  const result = parseProject(text)
  expect(result.diagnostics.filter((d) => d.severity !== 'info')).toEqual([])
  expect(result.project).toBeDefined()
  return { text, project: result.project!, result }
}

const gravity = { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 3 } } as const
const recorder = { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } } as const
const earthquakeFixture = (): Fixture => {
  const model = modelFromWrites(2, 3, [
    { kind: 'node', entity: { id: 1, coords: [0, 0] } }, { kind: 'node', entity: { id: 2, coords: [0, 3] } },
    { kind: 'fix', entity: { nodeId: 1, dofs: [1, 2, 3] } }, { kind: 'mass', entity: { nodeId: 2, values: [2, 2, 0] } },
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } },
    { kind: 'element', entity: { id: 1, eleType: 'ElasticBeamColumn', nodes: [1, 2], args: { A: 1, E: 1000, Iz: 1, transfTag: 1, mass: 0.5 } } },
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Path', args: { type: 'Path', tag: 1, dt: 0.01, values: [0, 1, -1, 0.5, 0], factor: 1 } } },
    { kind: 'pattern', entity: { id: 1, patternType: 'UniformExcitation', args: { type: 'UniformExcitation', patternTag: 1, dir: 1, accelSeriesTag: 1, fact: 1 }, children: [] } },
  ])
  const commands: AnalysisHistory['commands'] = [{ ...recorder, params: { dynamic: 'Yes' } }, { type: 'ANALYSIS_BLOCK', blockId: 'run-earthquake-analysis', params: { dt: 0.01, nSteps: 20, alphaM: 0.1, betaK: 0.001, algorithm: 'Linear' } }]
  return { name: 'earthquake', model, history: { commands, cursor: 1 } }
}


/** A 4 × 3 slab area (mesh size 1) held at its corners, with a beam lying in it and a pressure on the area. */
const areaFixture = (): Fixture => {
  const model = modelFromWrites(3, 6, [
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 1, eMod: 30000, nu: 0.2, h: 0.2, rho: 0 }, children: [] } },
    ...([[0, 0], [4, 0], [4, 3], [0, 3], [0, 1.5], [4, 1.5]] as const).map(([x, y], i) => ({ kind: 'node' as const, entity: { id: i + 1, coords: [x, y, 0] } })),
    ...[1, 2, 3, 4].map((n) => ({ kind: 'fix' as const, entity: { nodeId: n, dofs: [1, 2, 3, 4, 5, 6] } })),
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [0, 0, 1] } } },
    { kind: 'element', entity: { id: 1, eleType: 'area', nodes: [1, 2, 3, 4], args: { secTag: 1, meshSize: 1, label: 'Slab' } } },
    { kind: 'element', entity: { id: 2, eleType: 'ElasticBeamColumn', nodes: [5, 6], args: { A: 0.1, E: 30000, G: 12000, J: 0.001, Iy: 0.001, Iz: 0.001, transfTag: 1 } } },
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1 } } },
    { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1 }, children: [
      { kind: 'eleLoad', args: { eleTags: [1], loadType: 'Shell pressure', pressure: 2 } }, { kind: 'eleLoad', args: { eleTags: [2], wy: 0, wz: -1, wx: 0 } }] } },
  ])
  return { name: 'area slab', model, history: { commands: [recorder, gravity], cursor: 1 } }
}

/** The area slab on compression-only soil springs, its beam on line springs and meshed at compile into pieces under 10 (so not
 * split by that), and a node spring. */
const soilFixture = (): Fixture => {
  const f = areaFixture()
  const elements = new Map(f.model.elements)
  elements.set(1, { ...elements.get(1)!, args: { ...elements.get(1)!.args, soil: { k: 5000, behavior: 'compression' } } })
  elements.set(2, { ...elements.get(2)!, args: { ...elements.get(2)!.args, autoMesh: { atIntersections: true, maxLength: 10 }, soil: { k: 50, behavior: 'linear', dir: 'z' } } })
  return { ...f, name: 'soil slab', model: { ...f.model, elements } }
}
/** The area fixture with its first area's first outline edge supported, one corner of it also pinned by an authored fix. */
const edgeSupportFixture = (): Fixture => {
  const f = areaFixture(), elements = new Map(f.model.elements), e = elements.get(1)!
  elements.set(1, { ...e, args: { ...e.args, edgeSupports: [{ edge: 0, dofs: [1, 2, 3, 4, 5, 6] }] } })
  const fixes = new Map(f.model.fixes); fixes.set(e.nodes[0], { nodeId: e.nodes[0], dofs: [1, 2, 3] })
  return { ...f, name: 'edge supports', model: { ...f.model, elements, fixes } }
}

describe('save then open restores the authored project', () => {
  it.each([...ALL_FIXTURES(), shellPressureFixture(), earthquakeFixture(), areaFixture(), soilFixture(), edgeSupportFixture()])('$name', (f) => {
    const doc = docOf(f)
    const { project } = roundTrip(doc)
    expect(state(project)).toEqual(state(doc))
  })

  it('keeps names, templates, counters, deleted-id gaps, disabled and grouped analyses, grids, plots and display settings', () => {
    const f = earthquakeFixture()
    f.model.nextIds.node = 40
    f.model.patterns.set(1, { ...f.model.patterns.get(1)!, name: 'Ünïcode\n"quoted" \\ name # @pysees' })
    f.model.mpConstraints.set(7, { id: 7, kind: 'equalDOF', args: { rNodeTag: 1, cNodeTag: 2, dofs: [2] } })
    f.model.mpConstraints.set(3, { id: 3, kind: 'equalDOF', args: { rNodeTag: 1, cNodeTag: 2, dofs: [1] } })
    f.model.nextIds.mpConstraint = 12
    f.model.sections.set(5, { id: 5, secType: 'Fiber', args: { type: 'Fiber', secTag: 5 }, children: [], template: { kind: 'rect', params: { b: 0.3, h: 0.5 } } as never })
    f.model.nextIds.section = 6
    f.model.nextIds.misc = 3
    f.model.misc.set(2, { id: 2, fn: 'region', args: { tag: 9 } })
    const free = { ...gravity, params: { steps: 3 } } // claims no pattern, so the ground-motion pattern is not declared twice
    const group = { type: 'SCRIPT_GROUP', source: 'line1\nline "2" ü', commands: [{ ...free, disabled: true }, { type: 'ANALYSIS_OPS', fn: 'wipeAnalysis', values: {} }] } as const
    const history: AnalysisHistory = { commands: [...f.history.commands, { ...free, disabled: true }, group as never, free], cursor: 4 }
    const doc = docOf({ model: f.model, history }, {
      gridlines: [{ id: 3, label: 'A', start: [0, 0], end: [0, 5] }], levels: [{ id: 2, label: 'L1', height: 3 }], nextGridlineId: 9, nextLevelId: 4,
      savedPlots: [{ kind: 'plot', id: 2, name: 'Drift', config: { series: [], sharedX: true, x: { type: 'step' }, showStageTicks: true, showStepMarker: false } }], nextSavedPlotId: 5, activeSavedPlotId: 2,
      hiddenLoadPatterns: [1], viewSettings: { showGrid: false }, unitPrefs: {},
    })
    const { project } = roundTrip(doc)
    expect(state(project)).toEqual(state(doc))
    expect(project.analysis.commands).toHaveLength(5)
  })

  it('keeps the view filter in the display directive, and writes none when it is off', () => {
    const viewFilter = { hiddenCategories: ['springs' as const], hiddenTypes: ['Truss'], stories: [-1, 2], box: { min: [0, null, null], max: [null, null, 6] } }
    expect(roundTrip(docOf(earthquakeFixture(), { viewFilter })).project.display.viewFilter).toEqual(viewFilter)
    const off = roundTrip(docOf(earthquakeFixture(), { viewFilter: { hiddenCategories: [], hiddenTypes: [], stories: null, box: null } }))
    expect(off.text).not.toContain('viewFilter')
    expect(off.project.display.viewFilter).toBeUndefined()
  })

  it('keeps run options in the display directive, and writes none at the defaults', () => {
    const runOptions = { precision: 'f64' as const, transientEvery: 4, threads: 6, diagnostics: 'high' as const }
    expect(roundTrip(docOf(earthquakeFixture(), { runOptions })).project.display.runOptions).toEqual(runOptions)
    const plain = roundTrip(docOf(earthquakeFixture(), { runOptions: { precision: 'f32', transientEvery: 1, threads: 0, diagnostics: 'normal' } }))
    expect(plain.text).not.toContain('runOptions')
    expect(plain.project.display.runOptions).toBeUndefined()
  })

  it('keeps load combinations and envelopes in the report directive, and rejects malformed ones', () => {
    const comboSet = { combos: [{ id: 1, name: 'NBC 2: 1.25D + 1.5L', factors: { 'static-load': 1.25, 'static-load-2': 1.5 } }], envelopes: [{ id: 2, name: 'ULS', combos: [1] }], caseTypes: { 'static-load': 'D' as const }, nextId: 3 }
    const doc = docOf(earthquakeFixture(), { comboSet })
    const { project, text } = roundTrip(doc)
    expect(project.comboSet).toEqual(comboSet)
    expect(roundTrip(docOf(earthquakeFixture())).project.comboSet).toBeUndefined()
    expect(parseProject(text.replace('"caseTypes":{"static-load":"D"}', '"caseTypes":{"static-load":"Z"}')).project).toBeUndefined()
  })

  it('keeps section cuts in the report directive, and rejects a malformed one', () => {
    const sectionCuts = [{ id: 1, name: 'Base', kind: 'level' as const, at: 1.5 }, { id: 2, name: 'Line A', kind: 'line' as const, line: [[0, 0], [5, 1]] as [[number, number], [number, number]], elements: [1, 2] }]
    const { project, text } = roundTrip(docOf(earthquakeFixture(), { sectionCuts }))
    expect(project.sectionCuts).toEqual(sectionCuts)
    expect(parseProject(text.replace('"kind":"level"', '"kind":"diagonal"')).project).toBeUndefined()
  })

  it('keeps PDF underlays by reference, and rejects a malformed one', () => {
    const underlay = { id: 4, name: 'S-201', file: 'ab'.repeat(32), fileName: 'S-201.pdf', page: 2, pageSize: [2592, 1728] as [number, number], level: 2, origin: [-1.5, 3] as [number, number], scale: 0.0127, rotation: 0.1, opacity: 0.6, knockout: true, visible: false, crop: [100, 80, 2400, 1600] as [number, number, number, number] }
    const doc = docOf(earthquakeFixture(), { levels: [{ id: 2, label: 'L1', height: 3 }], nextLevelId: 3, underlays: [underlay], nextUnderlayId: 7 })
    const { project, text } = roundTrip(doc)
    expect(project.underlays).toEqual([underlay])
    expect(project.nextUnderlayId).toBe(7)
    expect(parseProject(text.replace('"knockout":true', '"knockout":"yes"')).diagnostics.some((d) => /Invalid underlay/.test(d.message))).toBe(true)
    expect(serializeProject(docOf(earthquakeFixture()))).not.toContain('underlays')
  })

  it('saves analysis commands through the cursor only', () => {
    const f = earthquakeFixture()
    const { project } = roundTrip(docOf({ model: f.model, history: { commands: [recorder, gravity, { ...gravity, params: { patterns: [1], steps: 9 } }], cursor: 1 } }))
    expect(project.analysis).toEqual({ commands: [recorder, gravity], cursor: 1 })
  })

  it('is deterministic: save → open → save gives identical text', () => {
    for (const f of [...ALL_FIXTURES(), shellPressureFixture(), earthquakeFixture()]) {
      const once = serializeProject(docOf(f))
      expect(serializeProject(parseProject(once).project!)).toBe(once)
    }
  })

  it('survives CRLF line endings', () => {
    const f = shellPressureFixture()
    const text = serializeProject(docOf(f)).replace(/\n/g, '\r\n')
    expect(state(parseProject(text).project!)).toEqual(state(docOf(f)))
  })
})

describe('units', () => {
  it('saves and restores the base units, display units and a spring material', () => {
    const f = earthquakeFixture()
    f.model = { ...f.model, config: { ...f.model.config!, units: { length: 'in', force: 'kip', time: 's' } } }
    f.model.materials.set(4, { id: 4, kind: 'uniaxial', matType: 'Elastic', args: { type: 'Elastic', matTag: 4, e: 120 }, usage: 'force-deformation' })
    f.model.materials.set(5, { id: 5, kind: 'uniaxial', matType: 'Elastic', args: { type: 'Elastic', matTag: 5, e: 29000 } })
    f.model.nextIds.material = 6
    const doc = docOf(f, { unitPrefs: { length: 'ft', stress: 'MPa' }, numberFormat: { digits: 4, labelDigits: 2 } })
    const { project, text } = roundTrip(doc)
    expect(project.model.config?.units).toEqual({ length: 'in', force: 'kip', time: 's' })
    expect(project.display.unitPrefs).toEqual({ length: 'ft', stress: 'MPa' })
    expect(project.display.numberFormat).toEqual({ digits: 4, labelDigits: 2 })
    expect(project.model.materials.get(4)?.usage).toBe('force-deformation')
    expect(project.model.materials.get(5)?.usage).toBeUndefined()
    expect(serializeProject(parseProject(text).project!)).toBe(text)
  })

  it('a project without units opens unitless, and a bad units value blocks opening', () => {
    const f = earthquakeFixture()
    expect(roundTrip(docOf(f)).project.model.config?.units).toBeUndefined()
    const bad = serializeProject(docOf(f)).replace('"ndm":2', '"ndm":2,"units":{"force":"stone","length":"in","time":"s"}')
    const result = parseProject(bad)
    expect(result.project).toBeUndefined()
    expect(result.diagnostics.some((d) => d.severity === 'error' && /units/.test(d.message))).toBe(true)
  })
})

describe('generated blocks', () => {
  it('restore shell pressure and DKGT self-weight exactly once, at their original positions', () => {
    const f = shellPressureFixture()
    const pattern = f.model.patterns.get(1)!
    expect(pattern.children.map((c) => c.kind)).toEqual(['load', 'load', 'eleLoad', 'eleLoad'])
    const { project, text } = roundTrip(docOf(f))
    expect(project.model.patterns.get(1)!.children).toEqual(pattern.children)
    expect(text).toContain('# @pysees generated begin')
    expect(text).toContain('shell pressure from element')
  })

  it('restore the authored beam mass and element after the earthquake conversion', () => {
    const f = earthquakeFixture()
    const { project, text } = roundTrip(docOf(f))
    expect(project.model.elements.get(1)!.args.mass).toBe(0.5)
    expect(project.model.masses.get(2)!.values).toEqual([2, 2, 0])
    expect(project.model.masses.get(1)).toBeUndefined()
    expect(text).toContain('"kind":"beamMass"')
  })

  it('ignore hand edits inside a block but keep ordinary edits outside it', () => {
    const f = shellPressureFixture()
    const text = serializeProject(docOf(f)).replace(/(ops\.load\(\d+, )/g, '$1999, ').replace("ops.node(1, ", 'ops.node(1, 5, ').replace(/ops\.fix\(4, .*\)/, 'ops.fix(4, 1, 1, 1, 1, 1, 0)')
    const edited = parseProject(text)
    expect(edited.project, JSON.stringify(edited.diagnostics)).toBeDefined()
    // Outside the block: the two user loads (ops.load lines before the block) and the fix are edited and honoured.
    expect(edited.project!.model.fixes.get(4)!.dofs).toEqual([1, 2, 3, 4, 5])
    expect(edited.project!.model.patterns.get(1)!.children.filter((c) => c.kind === 'eleLoad')).toEqual(f.model.patterns.get(1)!.children.filter((c) => c.kind === 'eleLoad'))
    expect(edited.project!.model.patterns.get(1)!.children).toHaveLength(4)
  })
})

describe('area objects', () => {
  it('save the objects and their loads, with the analysis mesh in generated blocks', () => {
    const f = areaFixture()
    const { project, text } = roundTrip(docOf(f))
    expect(state({ ...docOf(f), model: project.model }).model).toEqual(state(docOf(f)).model)
    expect(text).toContain('"kind":"autoMesh"')
    expect(text).toContain("ops.element('ShellMITC4'")
    // The plain export is the analysis model: the beam's line (y = 1.5) halves the 1.5 gaps, so 4 × 4 shells, and the beam in four pieces.
    const plainText = exportScript(f.model, f.history)
    expect(plainText.match(/ops\.element\('ShellMITC4'/g)).toHaveLength(16)
    expect(plainText.match(/ops\.element\('elasticBeamColumn'/g)).toHaveLength(4)
  })
})

describe('soil springs', () => {
  it('save the springs on the objects, the made springs in generated blocks, and members\' PySees-only args', () => {
    const f = soilFixture()
    const { project, text } = roundTrip(docOf(f))
    expect(state({ ...docOf(f), model: project.model }).model).toEqual(state(docOf(f)).model)
    expect(text).toContain("ops.element('zeroLength'")
    expect(text).toContain("ops.uniaxialMaterial('ENT'")
  })
})

describe('invalid projects block opening', () => {
  const good = () => serializeProject(docOf(earthquakeFixture()))
  const bad = (text: string) => { const r = parseProject(text); expect(r.project).toBeUndefined(); return r.diagnostics.filter((d) => d.severity === 'error') }

  it('reports malformed JSON with its line', () => {
    const text = good().replace('# @pysees layout {', '# @pysees layout {oops')
    const [e] = bad(text)
    expect(e.message).toMatch(/Malformed/)
    expect(e.line).toBe(text.split('\n').findIndex((l) => l.includes('@pysees layout')) + 1)
  })
  it('rejects a newer version', () => expect(bad(good().replace('"version":1', '"version":99'))[0].message).toMatch(/newer PySees/))
  it('rejects unmatched boundaries', () => {
    expect(bad(good().replace('# @pysees analysis end', ''))[0].message).toMatch(/never closed|inside/)
    expect(bad(`${good()}\n# @pysees generated end\n`)[0].message).toMatch(/no matching begin/)
  })
  it('rejects unknown directives, unknown analysis blocks and unreadable required commands', () => {
    expect(bad(good().replace('@pysees layout', '@pysees nonsense'))[0].message).toMatch(/Unknown directive/)
    expect(bad(good().replace('run-earthquake-analysis', 'run-nothing'))[0].message).toMatch(/unknown analysis block/)
    expect(bad(good().replace(/ops\.node\(2, .*\)/, "ops.node(2, 'x', 3)"))[0].message).toMatch(/node/)
  })
  it('requires the header', () => expect(bad(good().replace(/^# @pysees project.*$/m, ''))[0].message).toMatch(/header is missing/))
})

describe('opening files', () => {
  it('gives a project full restoration and an unannotated script the model-only importer', () => {
    const f = ALL_FIXTURES()[1]
    const saved = readScriptFile(serializeProject(docOf(f)), 'a.py')
    expect(saved.project).toBeDefined()
    const plainScript = readScriptFile(exportScript(f.model, f.history), 'a.py')
    expect(plainScript.project).toBeUndefined()
    expect(plainScript.writes.length).toBeGreaterThan(0)
    expect(isProjectText(exportScript(f.model, f.history))).toBe(false)
  })
  it('the plain exporter output is unchanged by annotation support', () => {
    const f = earthquakeFixture()
    expect(exportScript(f.model, f.history)).not.toContain('@pysees')
  })
})

describe.skipIf(!opensesAvailable)('saved scripts run in real OpenSeesPy', () => {
  it.each([...ALL_FIXTURES(), shellPressureFixture(), earthquakeFixture(), areaFixture(), soilFixture(), edgeSupportFixture()])('$name', (f) => {
    const doc = docOf(f)
    const saved = runOpenSees(serializeProject(doc)), plainRun = runOpenSees(exportScript(f.model, f.history))
    expect(saved.failures, saved.stderr).toEqual([])
    expect(saved.ok).toBe(true)
    expect(saved.stdout).toBe(plainRun.stdout)
    expect(saved.files).toEqual(plainRun.files)
  })
  it('skips disabled commands', () => {
    const f = ALL_FIXTURES()[1]
    const history: AnalysisHistory = { commands: [recorder, { ...gravity, disabled: true }], cursor: 1 }
    const doc = docOf({ model: f.model, history })
    expect(serializeProject(doc)).not.toContain('ops.analyze')
    expect(emptyAnalysisHistory().cursor).toBe(-1)
  })
})

describe('opening a project from the address', () => {
  it('accepts only same-origin script paths', async () => {
    const { openPath } = await import('@/app/lib/project/open')
    expect(openPath('?open=/verification/plate.pysees.py')).toBe('/verification/plate.pysees.py')
    for (const bad of ['?open=https://evil.example/x.py', '?open=//evil.example/x.py', '?open=/a/../b.py', '?open=/notes.txt', '?open=javascript:alert(1)', '']) expect(openPath(bad), bad).toBeNull()
  })
})
