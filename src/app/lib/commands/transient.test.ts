/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { parseGroundMotion } from '@/app/lib/groundMotion'
import { describe, expect, it } from 'vitest'
import { frame3dTemplate } from '@/app/lib/templates'
import { modelFromWrites } from './testkit'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { exportScript } from '@/app/lib/exportScript'
import { runCarapace } from './carapaceRunner'
import { compareRuns } from './comparison'
import { opensesAvailable, runOpenSees } from './opensesRunner'
import { importScript } from '@/app/lib/scriptImport'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import type { StageSpec as SequenceStage } from '@/app/types/carapaceInputV1'
import { CASES } from '@/app/lib/verification/cases'

function fixture(ndm: 2 | 3, factor = 1) {
  const ndf = ndm === 2 ? 3 : 6
  const model = modelFromWrites(ndm, ndf, [
    { kind: 'node', entity: { id: 1, coords: ndm === 2 ? [0, 0] : [0, 0, 0] } },
    { kind: 'node', entity: { id: 2, coords: ndm === 2 ? [0, 3] : [0, 0, 3] } },
    { kind: 'fix', entity: { nodeId: 1, dofs: Array.from({ length: ndf }, (_, i) => i + 1) } },
    { kind: 'mass', entity: { nodeId: 2, values: ndm === 2 ? [2, 2, 0] : [2, 2, 2, 0, 0, 0] } },
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, ...(ndm === 3 ? { vecxz: [1, 0, 0] } : {}) } } },
    { kind: 'element', entity: { id: 1, eleType: 'ElasticBeamColumn', nodes: [1, 2], args: { A: 1, E: 1000, Iz: 1, G: 400, J: 1, Iy: 2, transfTag: 1, mass: 0.5 } } },
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Path', args: { type: 'Path', tag: 1, dt: .01, values: [0, 1, -1, .5, 0], factor } } },
    { kind: 'pattern', entity: { id: 1, patternType: 'UniformExcitation', args: { type: 'UniformExcitation', patternTag: 1, dir: 1, accelSeriesTag: 1, fact: 1 }, children: [] } },
  ])
  const history: AnalysisHistory = { cursor: 1, commands: [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { dynamic: 'Yes' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-earthquake-analysis', params: { dt: .01, nSteps: 20, alphaM: .1, betaK: .001, algorithm: 'Linear' } },
  ] }
  return { model, history }
}

describe('transient pipeline', () => {
  it('compiles recovery: Newton, Krylov and the line search before halving, without the block\'s own algorithm; off when switched off', () => {
    const { model, history } = fixture(3)
    const block = (params: Record<string, unknown>): AnalysisHistory => ({ ...history, commands: [history.commands[0], { ...history.commands[1], params: { ...(history.commands[1] as { params: object }).params, ...params } } as AnalysisHistory['commands'][number]] })
    const transient = (h: AnalysisHistory) => compileInputV1(model, h).input!.sequence.stages.find((s) => s.kind === 'transient') as Extract<SequenceStage, { kind: 'transient' }>
    const onKrylov = transient(block({ algorithm: 'KrylovNewton', maxIter: 25 }))
    expect(onKrylov.recovery).toEqual({ maxHalvings: 8, maxFailedAttempts: 60, attempts: [
      { algorithm: { kind: 'newton' }, maxIter: 10 },
      { algorithm: { kind: 'newton', lineSearch: { kind: 'regulaFalsi', tol: .8, maxIter: 10, maxEta: 10 } }, maxIter: 10 },
    ] })
    const onModified = transient(block({ algorithm: 'ModifiedNewton', maxIter: 30, maxHalvings: 3 }))
    expect(onModified.recovery?.attempts.map((a) => [a.algorithm.kind, a.maxIter])).toEqual([['newton', 10], ['krylovNewton', 30], ['newton', 10]])
    expect(onModified.recovery?.maxHalvings).toBe(3)
    expect(transient(block({ algorithm: 'KrylovNewton', recovery: 'No' })).recovery).toBeUndefined()
  })
  it.each([2, 3] as const)('compiles and runs %iD ground motion with bounded acceleration and distributed mass', (ndm) => {
    const { model, history } = fixture(ndm)
    const run = runCarapace(model, history)
    expect(run.error).toBeNull(); expect(run.times).toHaveLength(20)
    expect(run.times.at(-1)).toBeCloseTo(.2)
    const stage = run.compile.input!.sequence.stages[0]
    expect(stage.kind).toBe('transient')
    if (stage.kind !== 'transient') throw new Error('Wrong stage')
    expect(stage.groundMotions[0]).toMatchObject({ direction: 0, scaleFactor: 1, series: { kind: 'boundedPath', useLast: false } })
    expect(run.columns.flat().some((v) => Math.abs(v) > 1e-6)).toBe(true)
  })
  it.skipIf(!opensesAvailable)('uses the same anchor-period coefficients in Carapace and OpenSees export', () => {
    const { model, history } = fixture(2)
    const command = history.commands[1]
    if (command.type !== 'ANALYSIS_BLOCK') throw new Error('Wrong command')
    Object.assign(command.params, { dampingMode: 'Anchor periods', period1: 1, period2: .2, dampingPercent: 5 })
    const run = runCarapace(model, history), text = exportScript(model, history), reference = runOpenSees(text)
    expect(run.error).toBeNull(); expect(reference.failures, reference.stderr).toEqual([])
    const stage = run.compile.input!.sequence.stages[0]
    if (stage.kind !== 'transient') throw new Error('Wrong stage')
    expect(stage.damping.alphaM).toBeCloseTo(Math.PI / 6)
    expect(stage.damping.betaK).toBeCloseTo(.05 / (6 * Math.PI))
    expect(text).toContain(`ops.rayleigh(${stage.damping.alphaM}, ${stage.damping.betaK}, 0, 0)`)
    const comparison = compareRuns(model, run, reference.files)
    for (const q of ['disp', 'vel', 'accel', 'reaction', 'force'] as const) expect(comparison.maxRel[q], q).toBeLessThan(1e-5)
    command.params.period1 = -1
    expect(compileInputV1(model, history).input).toBeNull()
  })
  it.skipIf(!opensesAvailable).each([2, 3] as const)('resolves modal damping in %iD without a separate modal block', (ndm) => {
    const { model, history } = fixture(ndm)
    const command = history.commands[1]
    if (command.type !== 'ANALYSIS_BLOCK') throw new Error('Wrong command')
    const modalPeriod2 = ndm === 2 ? 'T2' : 'T3'
    Object.assign(command.params, { dampingMode: 'Modal periods', modalPeriod1: 'T1', modalPeriod2, dampingPercent: 5 })
    const run = runCarapace(model, history), text = exportScript(model, history), reference = runOpenSees(text)
    expect(run.error).toBeNull(); expect(reference.failures, reference.stderr).toEqual([])
    expect(text).toContain("ops.eigen('-fullGenLapack'")
    expect(text).not.toContain('ops.rayleighFromModes')
    expect(exportScript(model, history, 'tcl')).toContain('[eigen -fullGenLapack')
    const comparison = compareRuns(model, run, reference.files)
    for (const q of ['disp', 'vel', 'accel', 'reaction', 'force'] as const) expect(comparison.maxRel[q], q).toBeLessThan(1e-5)
    command.params.modalPeriod2 = 'T99'
    expect(runCarapace(model, history).error).toBeTruthy()
    command.params.modalPeriod2 = 'T0'
    expect(compileInputV1(model, history).input).toBeNull()
  })
  it.skipIf(!opensesAvailable).each([2, 3] as const)('matches OpenSees with committed-stiffness damping (betaKcomm) in %iD', (ndm) => {
    const { model, history } = fixture(ndm)
    const command = history.commands[1]
    if (command.type !== 'ANALYSIS_BLOCK') throw new Error('Wrong command')
    Object.assign(command.params, { dampingMode: 'Coefficients', alphaM: .1, betaK: 0, betaKComm: .002 })
    const run = runCarapace(model, history), text = exportScript(model, history), reference = runOpenSees(text)
    expect(run.error).toBeNull(); expect(reference.failures, reference.stderr).toEqual([])
    const stage = run.compile.input!.sequence.stages[0]
    if (stage.kind !== 'transient') throw new Error('Wrong stage')
    expect(stage.damping).toEqual({ alphaM: .1, betaK: 0, betaKComm: .002 })
    expect(text).toContain('ops.rayleigh(0.1, 0, 0, 0.002)')
    const comparison = compareRuns(model, run, reference.files)
    for (const q of ['disp', 'vel', 'accel', 'reaction', 'force'] as const) expect(comparison.maxRel[q], q).toBeLessThan(1e-5)
  })
  it.skipIf(!opensesAvailable)('resolves committed-stiffness modal damping and exports it as betaKcomm', () => {
    const { model, history } = fixture(2)
    const command = history.commands[1]
    if (command.type !== 'ANALYSIS_BLOCK') throw new Error('Wrong command')
    Object.assign(command.params, { dampingMode: 'Modal periods', modalPeriod1: 'T1', modalPeriod2: 'T2', dampingPercent: 5, dampingStiffness: 'Committed' })
    const run = runCarapace(model, history), text = exportScript(model, history), reference = runOpenSees(text)
    expect(run.error).toBeNull(); expect(reference.failures, reference.stderr).toEqual([])
    expect(text).toContain('ops.rayleigh(2 * 0.05 * _pysees_damping_w1 * _pysees_damping_w2 / (_pysees_damping_w1 + _pysees_damping_w2), 0, 0, 2 * 0.05 / (_pysees_damping_w1 + _pysees_damping_w2))')
    expect(exportScript(model, history, 'tcl')).toMatch(/rayleigh \[expr .*\] 0 0 \[expr \{2 \* 0\.05 \//)
    const comparison = compareRuns(model, run, reference.files)
    for (const q of ['disp', 'vel', 'accel', 'reaction', 'force'] as const) expect(comparison.maxRel[q], q).toBeLessThan(1e-5)
  })
  it.skipIf(!opensesAvailable)('matches OpenSees rayleigh 0.3 0 0 0.001 on the nonlinear 3D steel fiber frame', () => {
    const { model, history } = CASES.find((c) => c.id === 'fiber-frame-3d-earthquake')!.build()
    const command = history.commands.at(-1)!
    if (command.type !== 'ANALYSIS_BLOCK' || command.blockId !== 'run-earthquake-analysis') throw new Error('Wrong command')
    Object.assign(command.params, { dampingMode: 'Coefficients', alphaM: .3, betaK: 0, betaKComm: .001 })
    const run = runCarapace(model, history), text = exportScript(model, history), reference = runOpenSees(text)
    expect(run.error).toBeNull(); expect(reference.failures, reference.stderr).toEqual([])
    expect(text).toContain('ops.rayleigh(0.3, 0, 0, 0.001)')
    const comparison = compareRuns(model, run, reference.files)
    for (const q of ['disp', 'vel', 'accel', 'reaction', 'force'] as const) expect(comparison.maxRel[q], q).toBeLessThan(1e-5)
  }, 120_000)
  it('reports initial-stiffness damping (betaKinit) instead of dropping it', () => {
    const { model, history } = fixture(2)
    const command = history.commands[1]
    if (command.type !== 'ANALYSIS_BLOCK') throw new Error('Wrong command')
    Object.assign(command.params, { dampingMode: 'Coefficients', alphaM: .1, betaK: 0, betaKInit: .002 })
    const compiled = compileInputV1(model, history)
    expect(compiled.input).toBeNull()
    expect(compiled.diagnostics.map((d) => d.message).join('\n')).toMatch(/betaKinit/)
    expect(exportScript(model, history)).toContain('ops.rayleigh(0.1, 0, 0.002, 0)')
  })
  it.skipIf(!opensesAvailable)('runs both supplied horizontal components together on the 3D frame template', () => {
    const t = frame3dTemplate({ stories: 2, storyH: 3, baysX: 2, bayX: 5, baysY: 1, bayY: 4 })
    const model = modelFromWrites(t.ndm, t.ndf, t.writes)
    const history: AnalysisHistory = { commands: t.analysisCommands, cursor: t.analysisCommands.length - 1 }
    const records = ['LOS000', 'LOS270'].map((name) => parseGroundMotion(readFileSync(`public/${name}.AT2`, 'utf8')))
    for (let i = 0; i < records.length; i++) {
      expect(model.timeSeries.get(i + 2)?.args).toMatchObject({ dt: records[i].dt, values: records[i].values, factor: 9.80665, '-prependZero': true })
      expect(model.patterns.get(i + 3)?.args).toMatchObject({ dir: i + 1, accelSeriesTag: i + 2, fact: 0.1 })
    }
    const run = runCarapace(model, history), reference = runOpenSees(exportScript(model, history))
    expect(run.error).toBeNull(); expect(reference.failures, reference.stderr).toEqual([])
    const earthquake = run.compile.input!.sequence.stages.find((s) => s.kind === 'transient')!
    if (earthquake.kind !== 'transient') throw new Error('Missing earthquake')
    expect(earthquake.dt).toBe(0.01)
    expect(earthquake.steps).toBe(1999)
    expect(earthquake.groundMotions.map((g) => [g.direction, g.scaleFactor])).toEqual([[0, 0.1], [1, 0.1]])
    for (const dof of [0, 1]) {
      const indices = run.compile.recorderPlans.flatMap((p) => (p.kind === 'disp' ? [p.columnOffset + dof] : []))
      expect(indices.some((i) => run.columns[i].slice(10, 2009).some((v) => Math.abs(v) > 1e-6))).toBe(true)
    }
    const comparison = compareRuns(model, run, reference.files)
    expect(comparison.steps).toEqual({ carapace: 2110, opensees: 2110 })
    for (const q of ['disp', 'reaction', 'force'] as const) {
      expect(comparison.compared[q], q).toBeGreaterThan(0)
      expect(comparison.maxRel[q], q).toBeLessThan(1e-5)
    }
    // Carapace emits velocity/acceleration only in transient stages; OpenSees also emits static rows.
    const dynamicRun = { ...run, times: run.times.slice(10, 2009), columns: run.columns.map((c) => c.length === 2110 ? c.slice(10, 2009) : c) }
    const dynamicFiles = Object.fromEntries(Object.entries(reference.files).map(([name, text]) => [name, text.trim().split('\n').slice(10, 2009).join('\n')]))
    const dynamicComparison = compareRuns(model, dynamicRun, dynamicFiles)
    for (const q of ['vel', 'accel'] as const) {
      expect(dynamicComparison.compared[q], `${q}: ${JSON.stringify(dynamicComparison)}`).toBeGreaterThan(0)
      expect(dynamicComparison.maxRel[q], q).toBeLessThan(1e-5)
    }
  }, 60_000)

  it('retains zero scale factors and refuses unsupported or invalid earthquake inputs', () => {
    const { model, history } = fixture(2, 0)
    expect(runCarapace(model, history).columns.flat().every((v) => v === 0)).toBe(true)
    model.patterns.get(1)!.args.dir = 3
    expect(compileInputV1(model, history).input).toBeNull()
    model.patterns.get(1)!.args.dir = 1
    model.timeSeries.get(1)!.args.filePath = 'local.txt'
    expect(compileInputV1(model, history).input).toBeNull()
  })
  it.each(['py', 'tcl'] as const)('exports embedded samples and beam mass in %s', (lang) => {
    const { model, history } = fixture(2)
    const text = exportScript(model, history, lang)
    expect(text).toContain(lang === 'tcl' ? '-values {0 1 -1 0.5 0}' : '-values')
    const imported = importScript(text, `model.${lang}`)
    expect(imported.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(imported.model?.timeSeries.get(1)?.args.values).toEqual([0, 1, -1, .5, 0])
    expect(imported.model.masses.get(2)?.values[0]).toBe(2.75)
    expect(imported.model.elements.get(1)?.args.mass).toBeUndefined()
  })
  it.skipIf(!opensesAvailable).each([2, 3] as const)('matches real OpenSees for %iD after the accelerogram ends', (ndm) => {
    const { model, history } = fixture(ndm)
    const run = runCarapace(model, history), reference = runOpenSees(exportScript(model, history))
    expect(reference.failures, reference.stderr).toEqual([])
    const comparison = compareRuns(model, run, reference.files)
    expect(comparison.steps).toEqual({ carapace: 20, opensees: 20 })
    for (const q of ['disp', 'vel', 'accel', 'reaction', 'force'] as const) {
      expect(comparison.compared[q], `${q}: ${JSON.stringify(comparison)}`).toBeGreaterThan(0)
      expect(comparison.maxRel[q], `${q}: ${JSON.stringify(comparison)}`).toBeLessThan(1e-5)
    }
  })
  it.skipIf(!opensesAvailable)('runs the supplied PEER record through both engines with a zero initial sample', () => {
    const { model, history } = fixture(2)
    const record = parseGroundMotion(readFileSync('public/LOS000.AT2', 'utf8'))
    model.timeSeries.get(1)!.args = { type: 'Path', tag: 1, dt: record.dt, values: record.values, factor: 9.80665, '-prependZero': true }
    const command = history.commands[1]
    if (command.type === 'ANALYSIS_BLOCK') { command.params.nSteps = 2005; command.params.algorithm = 'Newton' }
    const run = runCarapace(model, history), reference = runOpenSees(exportScript(model, history))
    expect(run.error).toBeNull(); expect(reference.failures, reference.stderr).toEqual([])
    const comparison = compareRuns(model, run, reference.files)
    expect(comparison.steps).toEqual({ carapace: 2005, opensees: 2005 })
    for (const q of ['disp', 'vel', 'accel', 'reaction', 'force'] as const) expect(comparison.maxRel[q], q).toBeLessThan(1e-5)
  })

  it.skipIf(!opensesAvailable)('retains frozen gravity before activating the selected earthquake pattern', () => {
    const { model, history } = fixture(3)
    model.timeSeries.set(2, { id: 2, tsType: 'Linear', args: { type: 'Linear', tag: 2 } })
    model.patterns.set(2, { id: 2, patternType: 'Plain', args: { type: 'Plain', patternTag: 2, tsTag: 2 }, children: [{ kind: 'load', args: { nodeTag: 2, values: [0, 0, -10, 0, 0, 0] } }] })
    history.commands.splice(1, 0, { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { steps: 2, patterns: [2], algorithm: 'Linear' } })
    history.cursor = 2
    const run = runCarapace(model, history), text = exportScript(model, history), reference = runOpenSees(text)
    expect(text.indexOf("ops.pattern('UniformExcitation'")).toBeGreaterThan(text.indexOf('ops.loadConst'))
    expect(run.error).toBeNull(); expect(reference.failures, reference.stderr).toEqual([])
    const comparison = compareRuns(model, run, reference.files)
    expect(comparison.steps).toEqual({ carapace: 22, opensees: 22 })
    for (const q of ['disp', 'vel', 'accel', 'reaction', 'force'] as const) expect(comparison.maxRel[q], q).toBeLessThan(1e-5)
  })

  it('uses only the selected ground-motion patterns and diagnoses invalid analysis settings', () => {
    const { model, history } = fixture(3)
    model.patterns.set(2, { ...model.patterns.get(1)!, id: 2, args: { type: 'UniformExcitation', patternTag: 2, dir: 2, accelSeriesTag: 1 } })
    const command = history.commands[1]
    if (command.type !== 'ANALYSIS_BLOCK') throw new Error('Wrong command')
    command.params.patterns = [2]
    const compiled = compileInputV1(model, history).input!
    const stage = compiled.sequence.stages[0]
    expect(stage.kind === 'transient' && stage.groundMotions.map((g) => g.direction)).toEqual([1])
    command.params.dt = 0
    expect(compileInputV1(model, history).input).toBeNull()
    command.params.dt = .01; command.params.nSteps = 0
    expect(compileInputV1(model, history).input).toBeNull()
    command.params.nSteps = 20; command.params.betaK = -1
    expect(compileInputV1(model, history).input).toBeNull()
  })

})
