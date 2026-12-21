import type { Model } from '@/app/types/model'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { ArgDef } from '@/app/types/schema'
import type { CommandSchema } from '@/app/lib/commandSchemas'
import type { AlgorithmKind, AnalysisStage, ConvergenceSpec, RecorderSpec } from '@/app/types/analysisSequence'
import { rayleighDamping, rayleighDampingSpec } from '@/app/lib/rayleighDamping'
import { isShell } from '@/app/lib/commands/tables'
import { pathSeries } from '@/app/lib/groundMotion'

export interface AnalysisBlockDef {
  id: string
  label: string
  description?: string
  paramsSchema?: ArgDef[]
  /** Called fresh every time (live preview, export) — never cached — so blocks always reflect the current model. */
  build: (params: Record<string, unknown>, model: Model) => AnalysisCommand[]
  /** Structured counterpart of build(), for the future Carapace compiler. Absent for blocks with no Carapace equivalent (e.g. arbitrary/export-only presets). */
  toStage?: (params: Record<string, unknown>, model: Model) => AnalysisStage
  /** Structured counterpart of build() for recorder blocks. */
  toRecorders?: (params: Record<string, unknown>, model: Model) => RecorderSpec[]
}

/** Block-produced commands carry their exact positional `ops.fn(...)` call args directly (bypassing schema lookup, which
 * only understands schema-shaped values from CommandForm) so they always render/export exactly as intended. */
type PositionalArg = string | number | boolean

function ops(fn: string, args: PositionalArg[]): AnalysisCommand {
  return { type: 'ANALYSIS_OPS', fn, values: { __args: args } }
}

/** `Plain` cannot handle multi-point constraints; `Transformation` is what Carapace uses whenever the model has them. */
const constraintsOp = (model: Model) => ops('constraints', [model.mpConstraints.size || hasBearingWall(model) ? 'Transformation' : 'Plain'])
/** A bearing stud wall exports as shells tied to what it stands on by equalDOFs (`studWallExport`). */
const hasBearingWall = (model: Model) => [...model.elements.values()].some((e) => e.eleType === 'studWall' && (e.args.layout as { bearing?: unknown } | undefined)?.bearing)

/** BandGeneral, or UmfPack (sparse) for a model with joist floors written out as joists: joists tying wall to wall widen RCM's band so
 * far that a banded solve of a small building takes minutes. */
const systemOp = (model: Model) => ops('system', [[...model.elements.values()].some((e) => typeof e.args.joistOf === 'number') ? 'UmfPack' : 'BandGeneral'])

const ALGORITHM_OPTIONS = ['Newton', 'ModifiedNewton', 'KrylovNewton', 'NewtonLineSearch', 'Linear']
const ALGORITHM_KINDS: Record<string, AlgorithmKind> = {
  Newton: 'newton-raphson', ModifiedNewton: 'modified-newton', KrylovNewton: 'krylov-newton', NewtonLineSearch: 'newton-line-search', Linear: 'linear',
}

/** Shared "analysis settings" fields (algorithm + convergence test) every solver stage block exposes. */
const CONVERGENCE_SCHEMA: ArgDef[] = [
  { kind: 'choice', name: 'algorithm', label: 'Algorithm', options: ALGORITHM_OPTIONS, yields: Object.fromEntries(ALGORITHM_OPTIONS.map((o) => [o, []])), defaultValue: 'Newton' },
  { kind: 'choice', name: 'testType', label: 'Convergence Test', options: ['NormDispIncr', 'NormUnbalance', 'EnergyIncr'], yields: { NormDispIncr: [], NormUnbalance: [], EnergyIncr: [] }, defaultValue: 'NormDispIncr' },
  { kind: 'float', name: 'tol', label: 'Tolerance', defaultValue: 1e-6 },
  { kind: 'int', name: 'maxIter', label: 'Max Iterations', defaultValue: 25 },
]

function convergenceOps(params: Record<string, unknown>): AnalysisCommand[] {
  const testType = String(params.testType ?? 'NormDispIncr')
  const tol = Number(params.tol) || 1e-6
  const maxIter = Math.trunc(Number(params.maxIter) || 25)
  const algorithm = String(params.algorithm ?? 'Newton')
  return [ops('test', [testType, tol, maxIter]), ops('algorithm', [algorithm])]
}

function convergenceStage(params: Record<string, unknown>): { algorithm: AlgorithmKind; convergence: ConvergenceSpec } {
  return {
    algorithm: ALGORITHM_KINDS[String(params.algorithm ?? 'Newton')] ?? 'newton-raphson',
    convergence: {
      testType: String(params.testType ?? 'NormDispIncr') as ConvergenceSpec['testType'],
      tol: Number(params.tol) || 1e-6,
      maxIter: Math.trunc(Number(params.maxIter) || 25),
    },
  }
}

/** What a failed earthquake step is retried with, in order, before it is halved: each algorithm as Carapace's wire kind and as the
 * OpenSees `algorithm` arguments the export's loop uses (the line search is the one `newton-line-search` compiles to), with its
 * iterations: the block's Max Iterations (`undefined`) or a fixed few for full Newton, which converges quickly or not at all and
 * factors the tangent every iteration. Newton comes first: where a reused tangent stalls (ModifiedNewton), Krylov on the same
 * tangent mostly stalls too, while Newton finishes in a few iterations. A fallback of the block's own kind is skipped. */
const RECOVERY_FALLBACKS: { kind: AlgorithmKind; opensees: string; maxIter?: number }[] = [
  { kind: 'newton-raphson', opensees: 'Newton', maxIter: 10 },
  { kind: 'krylov-newton', opensees: 'KrylovNewton' },
  { kind: 'newton-line-search', opensees: 'NewtonLineSearch -type RegulaFalsi -tol 0.8 -maxIter 10 -maxEta 10', maxIter: 10 },
]

/** The earthquake block's recovery, or none when switched off. Blocks saved before it existed have it on. */
function earthquakeRecovery(params: Record<string, unknown>): { attempts: { kind: AlgorithmKind; opensees: string; maxIter: number }[]; maxHalvings: number; maxFailedAttempts: number } | undefined {
  if (params.recovery === 'No') return undefined
  const maxIter = Math.trunc(Number(params.maxIter) || 25)
  const halvings = Math.trunc(Number(params.maxHalvings ?? 8))
  const own = ALGORITHM_KINDS[String(params.algorithm ?? 'Newton')] ?? 'newton-raphson'
  return {
    attempts: RECOVERY_FALLBACKS.filter((f) => f.kind !== own).map((f) => ({ kind: f.kind, opensees: f.opensees, maxIter: f.maxIter ?? maxIter })),
    maxHalvings: Number.isFinite(halvings) ? Math.min(20, Math.max(0, halvings)) : 8,
    maxFailedAttempts: Math.max(1, Math.trunc(Number(params.maxFailedAttempts) || 60)),
  }
}

const PATTERNS_FIELD: ArgDef = {
  kind: 'idlist', name: 'patterns', label: 'Load Patterns', defaultValue: [],
  description: 'Pattern tags this stage ramps. Leave empty to apply every pattern no other analysis stage claims.',
}

/** A case's name in the results and combinations. PySees only: neither the run nor the export uses it. */
const NAME_FIELD: ArgDef = { kind: 'str', name: 'name', label: 'Case name', description: 'Shown in the results and load combinations. Leave empty to name the case by its load patterns or direction.' }
const caseName = (params: Record<string, unknown>) => (typeof params.name === 'string' && params.name.trim() ? { name: params.name.trim() } : {})

export function blockPatternTags(params: Record<string, unknown>): number[] {
  // `holdPatterns` is the pre-`patterns` spelling, kept so already-saved histories still resolve.
  const raw = Array.isArray(params.patterns) && params.patterns.length ? params.patterns : params.holdPatterns
  return Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isFinite(n)) : []
}

/**
 * Which OpenSees element response matches the force PySees (and Carapace) report. OpenSees `force` is in global axes for every
 * element, but beams are reported in local axes (N, V, M at each end), which is `localForce`. Trusses and zero-length elements
 * are reported in global axes, so they use `force`. Verified against OpenSees in carapaceVsOpenSees.test.ts.
 */
const LOCAL_FORCE_ELEMENTS = new Set(['ElasticBeamColumn', 'ElasticTimoshenkoBeamColumn', 'DispBeamColumn'])

/** The element-force recorders a model needs: one OpenSees response per file, since a recorder takes a single response type. Global
 * forces and shell resultants differ in width between shell types (a 4-node shell reports 24 forces, a triangle 18), so a group that mixes
 * them gets one file per shell type (`eleForce-ShellDKGT.out`, other elements in `eleForce-members.out`) and every row of a file has the
 * same width per element. */
export function elementForceRecorders(model: Model): { response: 'force' | 'localForce' | 'stresses'; file: string; eleTags: number[] }[] {
  const elements = [...model.elements.values()].sort((a, b) => a.id - b.id)
  const key = (e: (typeof elements)[number]) => (isShell(e.eleType) ? e.eleType : 'members')
  const split = (response: 'force' | 'stresses', file: string, group: typeof elements) => {
    const keys = [...new Set(group.map(key))]
    return keys.length <= 1 ? [{ response, file: `${file}.out`, eleTags: group.map((e) => e.id) }]
      : keys.map((k) => ({ response, file: `${file}-${k}.out`, eleTags: group.filter((e) => key(e) === k).map((e) => e.id) }))
  }
  return [
    { response: 'localForce' as const, file: 'eleLocalForce.out', eleTags: elements.filter((e) => LOCAL_FORCE_ELEMENTS.has(e.eleType)).map((e) => e.id) },
    ...split('force', 'eleForce', elements.filter((e) => !LOCAL_FORCE_ELEMENTS.has(e.eleType))),
    // A shell's stress resultants at its Gauss points: the contour view's data, and what the `shell` results columns hold.
    ...split('stresses', 'eleShellStress', elements.filter((e) => isShell(e.eleType))),
  ].filter((g) => g.eleTags.length > 0)
}

const wholeModelRecorder: AnalysisBlockDef = {
  id: 'whole-model-recorder',
  label: 'Whole Model Recorder',
  description: 'Node displacement, support reactions, and element forces for every node/element currently in the model.',
  paramsSchema: [{ kind: 'str', name: 'directory', label: 'Output Directory', defaultValue: 'out' }, { kind: 'choice', name: 'dynamic', label: 'Record velocity and relative acceleration', options: ['No', 'Yes'], yields: { No: [], Yes: [] }, defaultValue: 'No' }],
  build: (params, model) => {
    const dir = String(params.directory ?? 'out').replace(/\/$/, '')
    const nodeTags = [...model.nodes.keys()].sort((a, b) => a - b)
    const dofs = Array.from({ length: model.config?.ndf ?? 3 }, (_, i) => i + 1)
    const commands: AnalysisCommand[] = []
    if (nodeTags.length) {
      commands.push(ops('recorder', ['Node', '-file', `${dir}/disp.out`, '-time', '-node', ...nodeTags, '-dof', ...dofs, 'disp']))
      commands.push(ops('recorder', ['Node', '-file', `${dir}/reaction.out`, '-time', '-node', ...nodeTags, '-dof', ...dofs, 'reaction']))
    }
    if (params.dynamic === 'Yes' && nodeTags.length) for (const response of ['vel', 'accel']) commands.push(ops('recorder', ['Node', '-file', `${dir}/${response}.out`, '-time', '-node', ...nodeTags, '-dof', ...dofs, response]))
    for (const g of elementForceRecorders(model)) commands.push(ops('recorder', ['Element', '-file', `${dir}/${g.file}`, '-time', '-ele', ...g.eleTags, g.response]))
    return commands
  },
  toRecorders: (params, model) => {
    const nodeTags = [...model.nodes.keys()].sort((a, b) => a - b)
    const eleTags = [...model.elements.keys()].sort((a, b) => a - b)
    const ndf = model.config?.ndf ?? 3
    const dofs = Array.from({ length: ndf }, (_, i) => i)
    const recorders: RecorderSpec[] = []
    if (nodeTags.length) {
      recorders.push({ id: 'disp', targetKind: 'node', targetTags: nodeTags, responseKind: 'disp', dofs })
      recorders.push({ id: 'reaction', targetKind: 'node', targetTags: nodeTags, responseKind: 'reaction', dofs })
    }
    if (params.dynamic === 'Yes') for (const kind of ['vel', 'accel'] as const) recorders.push({ id: kind, targetKind: 'node', targetTags: nodeTags, responseKind: kind, dofs })
    if (eleTags.length) {
      recorders.push({ id: 'eleForce', targetKind: 'element', targetTags: eleTags, responseKind: 'force' })
    }
    return recorders
  },
}

const runGravityAnalysis: AnalysisBlockDef = {
  // id kept as 'run-gravity-analysis' so saved histories keep resolving; it is a general static load stage.
  id: 'run-gravity-analysis',
  label: 'Run Static Load Analysis',
  description: 'Static analysis ramping the chosen load patterns in `steps` load-control increments (gravity, or any other load case).',
  paramsSchema: [
    PATTERNS_FIELD,
    NAME_FIELD,
    { kind: 'int', name: 'steps', label: 'Steps', defaultValue: 10, required: true },
    { kind: 'choice', name: 'holdLoads', label: 'Hold Loads Afterward', options: ['Yes', 'No'], yields: { Yes: [], No: [] }, defaultValue: 'Yes', description: 'Freeze these loads at full value for later stages (loadConst).' },
    ...CONVERGENCE_SCHEMA,
  ],
  build: (params, model) => {
    const steps = Math.max(1, Math.trunc(Number(params.steps) || 10))
    return [
      constraintsOp(model),
      ops('numberer', ['RCM']),
      systemOp(model),
      ...convergenceOps(params),
      ops('integrator', ['LoadControl', 1 / steps]),
      ops('analysis', ['Static']),
      ops('analyze', [steps]),
      ...(params.holdLoads === 'No' ? [] : [ops('loadConst', ['-time', 0.0])]),
    ]
  },
  toStage: (params) => {
    const steps = Math.max(1, Math.trunc(Number(params.steps) || 10))
    return {
      kind: 'static',
      id: 'static-load',
      steps,
      integrator: { kind: 'load-control', increment: 1 / steps },
      ...convergenceStage(params),
      patterns: blockPatternTags(params),
      holdLoads: params.holdLoads !== 'No',
      ...caseName(params),
    }
  },
}

const runPushoverAnalysis: AnalysisBlockDef = {
  id: 'run-pushover-analysis',
  label: 'Run Pushover Analysis',
  description: 'Static analysis in `steps` displacement-control increments at a chosen node/DOF.',
  paramsSchema: [
    { ...PATTERNS_FIELD, label: 'Reference Load Patterns', description: 'Pattern tags whose loads define the load direction displacement control drives against. Leave empty to use every pattern with a load on the control node/DOF.' },
    { kind: 'int', name: 'nodeTag', label: 'Control Node', required: true },
    { kind: 'int', name: 'dof', label: 'DOF (1-based)', defaultValue: 1, required: true },
    { kind: 'float', name: 'increment', label: 'Displacement Increment', defaultValue: 0.01, required: true },
    { kind: 'int', name: 'steps', label: 'Steps', defaultValue: 100, required: true },
    ...CONVERGENCE_SCHEMA,
  ],
  build: (params, model) => {
    const nodeTag = Math.trunc(Number(params.nodeTag) || 0)
    const dof = Math.trunc(Number(params.dof) || 1)
    const increment = Number(params.increment) || 0.01
    const steps = Math.max(1, Math.trunc(Number(params.steps) || 100))
    return [
      constraintsOp(model),
      ops('numberer', ['RCM']),
      systemOp(model),
      ...convergenceOps(params),
      ops('integrator', ['DisplacementControl', nodeTag, dof, increment]),
      ops('analysis', ['Static']),
      ops('analyze', [steps]),
    ]
  },
  toStage: (params) => {
    const dof1Based = Math.trunc(Number(params.dof) || 1)
    return {
      kind: 'static',
      id: 'pushover',
      steps: Math.max(1, Math.trunc(Number(params.steps) || 100)),
      patterns: blockPatternTags(params),
      integrator: {
        kind: 'displacement-control',
        nodeTag: Math.trunc(Number(params.nodeTag) || 0),
        dof: Math.min(2, Math.max(0, dof1Based - 1)) as 0 | 1 | 2,
        increment: Number(params.increment) || 0.01,
      },
      ...convergenceStage(params),
    }
  },
}

const runEarthquakeAnalysis: AnalysisBlockDef = {
  id: 'run-earthquake-analysis',
  label: 'Run Earthquake Analysis',
  description: 'Transient (Newmark) analysis under UniformExcitation ground-motion patterns. Displacements are relative to the moving ground.',
  paramsSchema: [
    { kind: 'idlist', name: 'patterns', label: 'Ground-motion pattern tags', defaultValue: [], description: 'Leave empty to use all UniformExcitation patterns. Directions and acceleration series are set on each pattern.' },
    { kind: 'choice', name: 'dampingMode', label: 'Rayleigh damping', options: ['Modal periods', 'Anchor periods', 'Coefficients'], defaultValue: 'Modal periods', yields: {
      'Modal periods': [
        { kind: 'str', name: 'modalPeriod1', label: 'First modal period', defaultValue: 'T1', required: true },
        { kind: 'str', name: 'modalPeriod2', label: 'Second modal period', defaultValue: 'T3', required: true },
        { kind: 'float', name: 'dampingPercent', label: 'Damping at both anchors (%)', defaultValue: 5, required: true },
        { kind: 'choice', name: 'dampingStiffness', label: 'Stiffness-proportional term', options: ['Committed', 'Current'], yields: { Committed: [], Current: [] }, defaultValue: 'Committed', description: 'Committed (OpenSees betaKcomm) uses the tangent at the start of each step; Current (betaK) uses the trial tangent, which jumps when fibers crack or yield and can stall Newton in nonlinear models. The two are the same for a linear model.' },
      ],
      'Anchor periods': [
        { kind: 'float', name: 'period1', label: 'First anchor period (e.g. T1), s', required: true },
        { kind: 'float', name: 'period2', label: 'Second anchor period (e.g. T3), s', required: true },
        { kind: 'float', name: 'dampingPercent', label: 'Damping at both anchors (%)', defaultValue: 5, required: true },
        { kind: 'choice', name: 'dampingStiffness', label: 'Stiffness-proportional term', options: ['Committed', 'Current'], yields: { Committed: [], Current: [] }, defaultValue: 'Committed', description: 'Committed (OpenSees betaKcomm) uses the tangent at the start of each step; Current (betaK) uses the trial tangent, which jumps when fibers crack or yield and can stall Newton in nonlinear models. The two are the same for a linear model.' },
      ],
      Coefficients: [
        { kind: 'float', name: 'alphaM', label: 'Mass damping coefficient αM (1/s)', defaultValue: 0 },
        { kind: 'float', name: 'betaK', label: 'Current stiffness damping coefficient βK (s)', defaultValue: 0 },
        { kind: 'float', name: 'betaKComm', label: 'Committed stiffness damping coefficient βKcomm (s)', defaultValue: 0 },
      ],
    }, description: 'Use modal names such as T1 and T3 to solve periods at the start of this earthquake, enter known periods, or specify coefficients directly. C = αM M + βK K_current + βKcomm K_committed.' },
    { kind: 'float', name: 'dt', label: 'Time Step (dt)', defaultValue: 0.01, required: true },
    { kind: 'int', name: 'nSteps', label: 'Num Steps', defaultValue: 1000, required: true },
    ...CONVERGENCE_SCHEMA,
    { kind: 'choice', name: 'recovery', label: 'Recover failed steps', options: ['Yes', 'No'], defaultValue: 'Yes', yields: {
      Yes: [
        { kind: 'int', name: 'maxHalvings', label: 'Max halvings', defaultValue: 8, description: 'Smallest piece: dt / 2^n (at most 20). Halving only happens on steps every fallback failed, so a deep limit costs nothing elsewhere.' },
        { kind: 'int', name: 'maxFailedAttempts', label: 'Max failed attempts per step', defaultValue: 60, description: 'A step that has failed this many attempts stops the analysis, so a hopeless step fails in minutes, not hours.' },
      ],
      No: [],
    }, description: `A step that fails to converge is retried at the same dt with ${RECOVERY_FALLBACKS.map((f) => `${f.opensees.split(' ')[0]} (${f.maxIter ? `${f.maxIter} iterations` : 'Max Iterations'})`).join(', ')} (skipping the block's own algorithm), under the same test, then in pieces from dt / 2 retried the same way: a failed piece halves the size, two converged pieces double it. Recovered steps are reported with the results; the exported script runs the same loop. No: the analysis stops at the first step that fails.` },
  ],
  build: (params, model) => [
    constraintsOp(model),
    ops('numberer', ['RCM']),
    systemOp(model),
    ...convergenceOps(params),
    ops('setTime', [0]),
    ...(params.dampingMode === 'Modal periods'
      ? [ops('rayleighFromModes', [rayleighDamping(params).modalAnchors?.mode1 ?? NaN, rayleighDamping(params).modalAnchors?.mode2 ?? NaN, rayleighDamping(params).modalAnchors?.ratio ?? NaN, rayleighDamping(params).stiffness])]
      : [ops('rayleigh', [rayleighDamping(params).alphaM, rayleighDamping(params).betaK, rayleighDampingSpec(params).betaKInit ?? 0, rayleighDamping(params).betaKComm])]),
    ops('integrator', ['Newmark', 0.5, 0.25]),
    ops('analysis', ['Transient']),
    ...((recovery) => recovery
      // analyzeRecovery nSteps dt maxHalvings maxFailedAttempts testType tol maxIter algorithm, then maxIter and algorithm of each fallback: `print.ts` writes the loop.
      ? [ops('analyzeRecovery', [Math.trunc(Number(params.nSteps) || 1000), Number(params.dt) || 0.01, recovery.maxHalvings, recovery.maxFailedAttempts, String(params.testType ?? 'NormDispIncr'), Number(params.tol) || 1e-6, Math.trunc(Number(params.maxIter) || 25), String(params.algorithm ?? 'Newton'), ...recovery.attempts.flatMap((a) => [a.maxIter, a.opensees])])]
      : [ops('analyze', [Math.trunc(Number(params.nSteps) || 1000), Number(params.dt) || 0.01])])(earthquakeRecovery(params)),
  ],
  toStage: (params) => ({
    kind: 'transient',
    id: 'earthquake',
    config: {
      integrator: { kind: 'newmark', gamma: 0.5, beta: 0.25 },
      dt: Number(params.dt ?? 0.01),
      nSteps: Number(params.nSteps ?? 1000),
      patterns: blockPatternTags(params),
      damping: rayleighDampingSpec(params),
      ...convergenceStage(params),
      ...((recovery) => recovery ? { recovery: { attempts: recovery.attempts.map((a) => ({ algorithm: a.kind, maxIter: a.maxIter })), maxHalvings: recovery.maxHalvings, maxFailedAttempts: recovery.maxFailedAttempts } } : {})(earthquakeRecovery(params)),
    },
  }),
}

const runEigenAnalysis: AnalysisBlockDef = {
  id: 'run-eigen-analysis',
  label: 'Run Eigen Analysis',
  description: 'Eigenvalue (modal) analysis of the current model state: natural frequencies and mode shapes for the lowest `modes` modes.',
  paramsSchema: [{ kind: 'int', name: 'modes', label: 'Number of Modes', defaultValue: 3, required: true }],
  build: (params, model) => [
    constraintsOp(model),
    ops('numberer', ['RCM']),
    systemOp(model),
    ops('eigen', [Math.max(1, Math.trunc(Number(params.modes) || 3))]),
  ],
  toStage: (params) => ({ kind: 'modal', id: 'eigen', modes: Math.max(1, Math.trunc(Number(params.modes) || 3)) }),
}

const DIRECTIONS = ['X', 'Y', 'Z']
/** The block's parameters, read once for build and toStage. */
export function spectrumParams(params: Record<string, unknown>) {
  const dir = DIRECTIONS.indexOf(String(params.direction ?? 'X'))
  return {
    seriesTag: Math.trunc(Number(params.seriesTag) || 0), direction: dir < 0 ? 0 : dir, modes: Math.max(1, Math.trunc(Number(params.modes) || 12)),
    scale: params.scale === undefined || params.scale === '' ? 1 : Number(params.scale), damping: params.damping === undefined || params.damping === '' ? 0.05 : Number(params.damping),
    rule: params.rule === 'SRSS' ? 'SRSS' as const : 'CQC' as const,
  }
}

/** OpenSees parses `responseSpectrumAnalysis -scale` but never applies it, so a scale other than 1 goes into a copy of the spectrum (`-factor`) under a fresh tag, removed after the stage so a later spectrum stage can reuse it. */
function scaledSpectrum(model: Model, tag: number, scale: number): { tag: number; calls: AnalysisCommand[] } {
  const ts = model.timeSeries.get(tag)
  if (scale === 1 || !ts || !/path/i.test(ts.tsType)) return { tag, calls: [] }
  let path: { times: number[]; factors: number[] }
  try { path = pathSeries(ts.args) } catch { return { tag, calls: [] } }
  const fresh = Math.max(0, ...model.timeSeries.keys(), model.nextIds.timeSeries - 1) + 1
  return { tag: fresh, calls: [ops('timeSeries', ['Path', fresh, '-values', ...path.factors, '-time', ...path.times, '-factor', scale, ...(ts.args['-useLast'] === true ? ['-useLast'] : [])])] }
}

const runResponseSpectrum: AnalysisBlockDef = {
  id: 'run-response-spectrum',
  label: 'Run Response Spectrum',
  description: 'Response spectrum analysis: the lowest `modes` modes of the current model, each mode\'s peak response to the spectrum along one direction (OpenSees `responseSpectrumAnalysis`), combined by CQC or SRSS in the results. The spectrum is a Path time series with the periods as its times and the spectral accelerations as its values (add -useLast so periods past the table keep the last value); the scale factor multiplies it (g, importance, 1/(RdRo)). Use the case in load combinations as ± (100% / 30% for two directions).',
  paramsSchema: [
    { kind: 'int', name: 'seriesTag', label: 'Spectrum time series', required: true, description: 'A Path time series: periods as -time, Sa as -values.' },
    { kind: 'choice', name: 'direction', label: 'Direction', options: DIRECTIONS, yields: { X: [], Y: [], Z: [] }, defaultValue: 'X' },
    { kind: 'int', name: 'modes', label: 'Number of Modes', defaultValue: 12, required: true },
    { kind: 'float', name: 'scale', label: 'Scale factor', defaultValue: 1, description: 'Multiplies the spectrum: g if it is in units of g, times importance and 1/(RdRo) for a design spectrum.' },
    { kind: 'choice', name: 'rule', label: 'Modal combination', options: ['CQC', 'SRSS'], yields: { CQC: [], SRSS: [] }, defaultValue: 'CQC' },
    { kind: 'float', name: 'damping', label: 'Damping ratio (CQC)', defaultValue: 0.05 },
    NAME_FIELD,
  ],
  build: (params, model) => {
    const p = spectrumParams(params), series = scaledSpectrum(model, p.seriesTag, p.scale)
    return [
      constraintsOp(model),
      ops('numberer', ['RCM']),
      systemOp(model),
      ops('algorithm', ['Linear']),
      ops('integrator', ['LoadControl', 0.0]),
      ops('analysis', ['Static']),
      ops('eigen', [p.modes]), ops('modalProperties', []),
      ...series.calls,
      ...Array.from({ length: p.modes }, (_, m) => ops('responseSpectrumAnalysis', [series.tag, p.direction + 1, '-mode', m + 1])),
      ...(series.calls.length ? [ops('remove', ['timeSeries', series.tag])] : []),
    ]
  },
  toStage: (params) => ({ kind: 'responseSpectrum', id: 'response-spectrum', ...spectrumParams(params), ...caseName(params) }),
}

const resetModel: AnalysisBlockDef = {
  id: 'reset-model',
  label: 'Reset Model',
  description: 'Reverts the model to its initial state (OpenSees reset): displacements, velocities and material history return to their starting values and time returns to 0. As in OpenSees, loads frozen by an earlier analysis (loadConst) stay applied at their frozen value, so they are in full from the next analysis\'s first step; loads that were not frozen ramp again. Use it to start the next analysis from an undeformed state instead of continuing from the last one.',
  build: () => [ops('reset', [])],
  toStage: () => ({ kind: 'reset', id: 'reset' }),
}

const installSheathing: AnalysisBlockDef = {
  id: 'install-sheathing',
  label: 'Install Stud Wall Sheathing',
  description: 'Carapace-only. With this block in the analysis, every stud wall starts with its sheathing and floor-zone shear uninstalled, so the analyses before it take gravity down the studs, posts, headers and jacks alone (the hand takedown); here the sheathing is installed, unstressed, and carries the loads applied after it (lateral). Put gravity before it and lateral after it. OpenSees has no equivalent: the export writes nothing for it.',
  build: () => [],
  toStage: () => ({ kind: 'installSheathing', id: 'install-sheathing' }),
}

const wipeAnalysis: AnalysisBlockDef = {
  id: 'wipe-analysis',
  label: 'Wipe Analysis',
  description: 'Removes the analysis objects (OpenSees wipeAnalysis) while keeping the model state, so the next analysis continues from where the last one ended. Carapace creates fresh analysis objects for every stage anyway, so this only affects the exported script.',
  build: () => [ops('wipeAnalysis', [])],
}

const installStaged: AnalysisBlockDef = {
  id: 'install-staged',
  label: 'Install Staged Elements',
  description: 'Carapace-only (3D). Elements marked staged are left out of the analyses before this block (they stiffen, load and weigh nothing), and installed here unstressed in the deformed shape, carrying only the loads applied after it: a construction sequence, such as outriggers left out of gravity (Perform-3D\'s BUILD). OpenSees has no equivalent: the export writes the staged elements from the start, with a warning.',
  build: () => [],
  toStage: () => ({ kind: 'installStaged', id: 'install-staged' }),
}

export const ANALYSIS_BLOCKS: AnalysisBlockDef[] = [wholeModelRecorder, runGravityAnalysis, runPushoverAnalysis, runEarthquakeAnalysis, runEigenAnalysis, runResponseSpectrum, resetModel, installSheathing, installStaged, wipeAnalysis]

export function getAnalysisBlock(id: string): AnalysisBlockDef | null {
  return ANALYSIS_BLOCKS.find((b) => b.id === id) ?? null
}

/** Presents an AnalysisBlockDef as a CommandSchema so it can flow through the same add/edit form machinery as any other command. */
export function blockAsSchema(block: AnalysisBlockDef): CommandSchema {
  return {
    cmd: `BLOCK:${block.id}`,
    fn: block.id,
    label: block.label,
    domain: 'analysis',
    description: block.description,
    args: block.paramsSchema ?? [],
    optional: [],
    create: (values) => ({ target: 'analysis', command: { type: 'ANALYSIS_BLOCK', blockId: block.id, params: values } }),
  }
}

/** Resolves an ANALYSIS_BLOCK command (or passes through anything else) into concrete commands — used by the exporter and live preview. */
export function resolveAnalysisCommand(cmd: AnalysisCommand, model: Model): AnalysisCommand[] {
  if (cmd.disabled) return []
  if (cmd.type === 'ANALYSIS_BLOCK') {
    const block = getAnalysisBlock(cmd.blockId)
    if (!block) return []
    return block.build(cmd.params, model)
  }
  if (cmd.type === 'SCRIPT_GROUP') {
    return cmd.commands.flatMap((c) => resolveAnalysisCommand(c, model))
  }
  return [cmd]
}
