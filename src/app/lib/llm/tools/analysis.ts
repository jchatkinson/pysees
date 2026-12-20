import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { Model } from '@/app/types/model'
import { ANALYSIS_BLOCKS } from '@/app/lib/analysisBlocks'
import { compileAnalysisSequence } from '@/app/lib/compileAnalysisSequence'
import { carapaceWasmSync } from '@/app/lib/carapace/wasm'
import { runErrorText } from '@/app/lib/carapace/runError'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { exportScript } from '@/app/lib/exportScript'
import { argDefaults, missingArgs } from '../schemaDoc'
import { S, fail, unitsOf } from '../args'
import { opOut } from './build'
import { resultsState } from './model'
import type { Host, RunEngine, RunState, AnyTool } from '../types'

const BLOCK_IDS = ANALYSIS_BLOCKS.map((b) => b.id)

/** The active commands with the stage each produces. */
function sequenceOf(h: Host) {
  const { model, analysis } = h.project()
  const active = analysis.commands.slice(0, analysis.cursor + 1)
  const stages = compileAnalysisSequence(analysis, model).sequence.stages
  // Patterns a block names that the model doesn't have (check and run refuse them).
  const missing = [...new Set(active.flatMap((c) => (c.type === 'ANALYSIS_BLOCK' && !c.disabled && Array.isArray(c.params.patterns) ? (c.params.patterns as number[]) : [])).filter((id) => !model.patterns.has(id)))]
  return {
    ...(missing.length ? { warning: `No pattern ${missing.join(', ')}: the model has ${[...model.patterns.keys()].join(', ') || 'none'}. Fix the block's patterns before running.` } : {}),
    blocks: active.map((c, index) => ({ index, ...(c.type === 'ANALYSIS_BLOCK' ? { block: c.blockId, params: c.params } : c.type === 'ANALYSIS_OPS' ? { ops: c.fn, values: c.values } : { script: c.source }), ...(c.disabled ? { disabled: true } : {}) })),
    cases: stages.map((s) => ({ id: s.id, kind: s.kind })),
  }
}

/** A block command from `{ block, params }`: defaults filled, required parameters checked. */
function blockCommand(b: { block: string; params?: Record<string, unknown>; disabled?: boolean }, i: number): AnalysisCommand {
  const def = ANALYSIS_BLOCKS.find((x) => x.id === b.block) ?? fail(`blocks[${i}]: no block ${b.block}; one of ${BLOCK_IDS.join(', ')} (analysis_blocks describes them).`)
  const params = argDefaults(def.paramsSchema ?? [], { ...(b.params ?? {}) })
  const missing = missingArgs(def.paramsSchema ?? [], params)
  if (missing.length) fail(`blocks[${i}] (${b.block}): missing ${missing.join(', ')}.`)
  return { type: 'ANALYSIS_BLOCK', blockId: def.id, params, ...(b.disabled ? { disabled: true } : {}) }
}

/** Model problems the compiler does not report: free nodes, zero-length members, unused patterns, a modal run without mass. */
export function lint(model: Model, h: Host): string[] {
  const out: string[] = []
  const used = new Set<number>()
  for (const e of model.elements.values()) for (const n of e.nodes) used.add(n)
  for (const c of model.mpConstraints.values()) for (const v of Object.values(c.args)) (Array.isArray(v) ? v : [v]).forEach((x) => typeof x === 'number' && used.add(x))
  const free = [...model.nodes.keys()].filter((id) => !used.has(id) && !model.fixes.has(id))
  // A property that is text or NaN (a unit string stored raw) makes every run diverge.
  const bad = (args: Record<string, unknown>) => Object.entries(args).filter(([, v]) => (typeof v === 'number' && !Number.isFinite(v)) || (typeof v === 'string' && /^\s*-?\d/.test(v))).map(([k]) => k)
  for (const [kind, map] of [['element', model.elements], ['material', model.materials], ['section', model.sections]] as const) {
    const hits = [...map.values()].flatMap((e) => { const b = bad(e.args as Record<string, unknown>); return b.length ? [`${e.id} (${b.join(', ')})`] : [] })
    if (hits.length) out.push(`${hits.length} ${kind}(s) have args that are not numbers: ${hits.slice(0, 8).join('; ')}. Give numbers in model units.`)
  }
  if (free.length) out.push(`${free.length} node(s) belong to no element, support or constraint: ${free.slice(0, 10).join(', ')}${free.length > 10 ? ', ...' : ''}. A free node makes the stiffness singular.`)
  const zero = [...model.elements.values()].filter((e) => e.nodes.length === 2 && (() => { const [a, b] = e.nodes.map((n) => model.nodes.get(n)?.coords); return a && b && Math.hypot(...a.map((v, i) => v - (b[i] ?? 0))) === 0 && !/^zeroLength/.test(e.eleType) })())
  if (zero.length) out.push(`${zero.length} member(s) have zero length: ${zero.slice(0, 10).map((e) => e.id).join(', ')}.`)
  // Supports as the model runs: edge supports on areas fix their mesh nodes there, not in the model.
  if (!model.fixes.size && !model.elements.size) out.push('The model is empty.')
  else if (!model.fixes.size && !withAnalysisModel(model).model.fixes.size) out.push('No supports: the structure is a mechanism.')
  const { analysis } = h.project(), blocks = analysis.commands.slice(0, analysis.cursor + 1).filter((c): c is Extract<AnalysisCommand, { type: 'ANALYSIS_BLOCK' }> => c.type === 'ANALYSIS_BLOCK' && !c.disabled)
  if (!blocks.some((b) => b.blockId === 'whole-model-recorder')) out.push('No whole-model-recorder block: the run will store no results.')
  const listed = new Set(blocks.flatMap((b) => (Array.isArray(b.params.patterns) ? (b.params.patterns as number[]) : [])))
  const plain = [...model.patterns.values()].filter((p) => p.patternType === 'Plain' && p.children.length)
  const gravityAll = blocks.some((b) => (b.blockId === 'run-gravity-analysis' || b.blockId === 'run-pushover-analysis') && !(b.params.patterns as number[] | undefined)?.length)
  const unused = plain.filter((p) => !listed.has(p.id))
  if (unused.length && !gravityAll) out.push(`Pattern(s) ${unused.map((p) => p.id).join(', ')} are listed by no analysis block: OpenSees and Carapace apply them in the first static stage, if there is one.`)
  if (blocks.some((b) => b.blockId === 'run-eigen-analysis' || b.blockId === 'run-earthquake-analysis' || b.blockId === 'run-response-spectrum') && !model.masses.size && !model.massSource)
    out.push('A modal or dynamic block runs but the model has no nodal masses or mass source (element mass, if any, is the only mass).')
  return out
}

/** A run's state as tools report it. */
export const runOut = (s: RunState) => ({ status: s.status, runId: s.runId, ...(s.engine ? { engine: s.engine } : {}), ...(s.progress ? { progress: s.progress } : {}), ...(s.error ? { error: s.error } : {}), ...(s.diagnostics?.length ? { diagnostics: s.diagnostics.slice(0, 20) } : {}) })

export const ANALYSIS_TOOLS: AnyTool[] = [
  {
    name: 'analysis', readOnly: true,
    description: 'The analysis sequence: its blocks in order (with parameters, disabled ones marked) and the cases (stage ids) they produce, which results tools take as case.',
    input: S.obj({}), run: (_a, h) => ({ data: sequenceOf(h) }),
  },
  {
    name: 'set_analysis',
    description: `Replace the analysis sequence with blocks [{ block, params }] in order; missing parameters take their defaults. Blocks: ${BLOCK_IDS.join(', ')}. Start with whole-model-recorder. analysis_blocks lists each block's parameters.`,
    input: S.obj({ blocks: S.arr(S.obj({ block: S.str('Block id', BLOCK_IDS), params: { type: 'object' }, disabled: S.bool() }, ['block'])) }, ['blocks']),
    run: (a: { blocks: { block: string; params?: Record<string, unknown>; disabled?: boolean }[] }, h) => {
      const commands = a.blocks.map(blockCommand)
      const r = h.op('analysis.set', { commands })
      return r.diagnostics?.some((d) => d.severity === 'error') ? opOut(r) : { data: sequenceOf(h) }
    },
  },
  {
    name: 'analysis_edit',
    description: 'Change one analysis block: insert (at index, or the end), update (its params, merged), toggle (enable/disable), move (to index), delete.',
    input: S.obj({ action: S.str(undefined, ['insert', 'update', 'toggle', 'move', 'delete']), index: S.int(), to: S.int(), block: S.str('insert: block id', BLOCK_IDS), params: { type: 'object' } }, ['action']),
    run: (a: { action: string; index?: number; to?: number; block?: string; params?: Record<string, unknown> }, h) => {
      const { analysis } = h.project(), n = analysis.cursor + 1
      const idx = () => { const i = a.index ?? fail('Give index.'); if (i < 0 || i >= n) fail(`index: 0..${n - 1}.`); return i }
      let r
      switch (a.action) {
        case 'insert': r = h.op('analysis.insert', { command: blockCommand({ block: a.block ?? fail('Give block.'), params: a.params }, 0), at: a.index ?? null }); break
        case 'update': {
          const i = idx(), c = analysis.commands[i]
          if (c.type !== 'ANALYSIS_BLOCK') fail(`Command ${i} is not a block.`)
          r = h.op('analysis.update', { index: i, command: blockCommand({ block: (c as { blockId: string }).blockId, params: { ...(c as { params: Record<string, unknown> }).params, ...a.params } }, i) }); break
        }
        case 'toggle': r = h.op('analysis.toggle', { index: idx() }); break
        case 'move': r = h.op('analysis.move', { from: idx(), to: a.to ?? fail('Give to.') }); break
        case 'delete': r = h.op('analysis.delete', { index: idx() }); break
        default: return fail(`Unknown action ${a.action}.`)
      }
      return r.diagnostics?.some((d) => d.severity === 'error') ? opOut(r) : { data: sequenceOf(h) }
    },
  },
  {
    name: 'check', readOnly: true,
    description: 'Compile the model and analysis and have Carapace read it, without running: errors and warnings (unsupported elements, materials, missing sections), plus model lint (free nodes, zero-length members, no supports, unused patterns, no mass for a modal run, no recorder). Fix errors before run.',
    input: S.obj({}),
    run: (_a, h) => {
      const { model, analysis } = h.project()
      if (!model.config) fail('No model yet.')
      const c = compileInputV1(model, analysis)
      const am = withAnalysisModel(model)
      const stages = c.input?.sequence.stages ?? []
      const errors = c.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)
      // What Carapace itself refuses when it reads the model (constraints, masses, element data), short of running it.
      if (c.input) {
        try { carapaceWasmSync().decodeInput(c.input).free() } catch (e) { errors.push(`Carapace refuses the model: ${runErrorText(e, c.nodeTags)}`) }
      }
      return { data: {
        ok: !errors.length,
        errors: errors.slice(0, 30),
        warnings: c.diagnostics.filter((d) => d.severity !== 'error').map((d) => d.message).slice(0, 30),
        lint: lint(model, h),
        analysisModel: { nodes: am.model.nodes.size, elements: am.model.elements.size },
        cases: stages.map((s) => ({ id: s.id, kind: s.kind })),
      } }
    },
  },
  {
    name: 'run',
    description: 'Run the analysis in Carapace: engine browser (default, in the user\'s tab) or native (the user\'s companion program, all cores; status says if it is available). Waits up to wait seconds (default 60) then returns the run state; long runs keep going, follow them with run_status. Time-history and large runs ask the user first.',
    input: S.obj({ engine: S.str(undefined, ['browser', 'native']), wait: S.num('Seconds to wait for the run to finish (0–600, default 60)'), keepEvery: S.int('Keep every n-th step of time-history stages'), precision: S.str(undefined, ['f32', 'f64']) }),
    run: async (a: { engine?: RunEngine; wait?: number; keepEvery?: number; precision?: 'f32' | 'f64' }, h) => {
      const { model, analysis } = h.project()
      if (!model.config) fail('No model yet.')
      const s0 = h.runState()
      if (s0.status === 'running' || s0.status === 'compiling') fail(`A run is in progress (${s0.runId}); run_status follows it, cancel stops it.`)
      const c = compileInputV1(model, analysis)
      const errors = c.diagnostics.filter((d) => d.severity === 'error')
      if (errors.length) return { error: `The model does not compile: ${errors.slice(0, 8).map((d) => d.message).join(' ')}` }
      const stages = c.input?.sequence.stages ?? []
      if (!stages.length) fail('The analysis has no stages: set_analysis first.')
      const long = stages.some((s) => s.kind === 'transient') || model.elements.size > 20000
      if (long && !(await h.confirm(`The agent wants to run ${stages.some((s) => s.kind === 'transient') ? 'a time-history analysis' : `a large model (${model.elements.size} elements)`}${a.engine === 'native' ? ' natively' : ''}. Start it?`))) fail('The user declined the run.')
      const started = await h.startRun(a.engine ?? 'browser', { ...(a.keepEvery ? { transientEvery: a.keepEvery } : {}), ...(a.precision ? { precision: a.precision } : {}) })
      if (started.status === 'error') return { error: started.error ?? 'The run failed to start.', data: runOut(started) }
      const s = await h.waitRun(Math.min(600, Math.max(0, a.wait ?? 60)) * 1000)
      return { data: { ...runOut(s), ...(s.status === 'done' ? { next: 'results_summary for the cases; screenshot with result deformed to look' } : s.status === 'running' ? { next: 'run_status to follow' } : {}) } }
    },
  },
  {
    name: 'run_status', readOnly: true,
    description: 'The current or last run: status, progress (steps, time left, iterations), errors. wait: seconds to wait for it to finish first.',
    input: S.obj({ wait: S.num('Seconds to wait (default 0)') }),
    run: async (a: { wait?: number }, h) => ({ data: { ...runOut(a.wait ? await h.waitRun(Math.min(600, a.wait) * 1000) : h.runState()), results: resultsState(h) } }),
  },
  {
    name: 'cancel',
    description: 'Cancel the run in progress; the steps it finished are kept.',
    input: S.obj({}), run: async (_a, h) => {
      if (!['running', 'compiling'].includes(h.runState().status)) return { data: { ...runOut(h.runState()), note: 'No run in progress.' } }
      h.cancelRun()
      // The run stops at its next chunk boundary; wait for it briefly so the reply says how it ended.
      const s = await h.waitRun(5000)
      return { data: { ...runOut(s), ...(s.status === 'running' ? { note: 'Cancelling: the run stops at its next chunk; run_status shows when.' } : {}) } }
    },
  },
  {
    name: 'export_script', readOnly: true,
    description: 'The model and analysis as the OpenSeesPy (or Tcl) script PySees exports: a complete, unambiguous dump of the model, and what the user can run in OpenSees.',
    input: S.obj({ language: S.str(undefined, ['py', 'tcl']), maxChars: S.int('Truncate after this many characters (default 60000)'), saveTo: S.str('A file path on the user\'s computer to write the whole script to (the MCP server writes it)') }),
    run: (a: { language?: 'py' | 'tcl'; maxChars?: number; saveTo?: string }, h) => {
      const { model, analysis } = h.project()
      const text = exportScript(model, analysis, a.language ?? 'py'), max = a.saveTo ? Infinity : a.maxChars ?? 60000
      return { data: { units: unitsOf(model), length: text.length, script: text.length > max ? `${text.slice(0, max)}\n# ... truncated (${text.length} characters)` : text } }
    },
  },
]

