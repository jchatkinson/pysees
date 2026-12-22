import type { Model } from '@/app/types/model'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import type { SchemaContext } from '@/app/types/schema'
import { withLumpedBeamMass } from '@/app/lib/beamMass'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { withJoistElements } from '@/app/lib/joistElements'
import { blockPatternTags, resolveAnalysisCommand } from '@/app/lib/analysisBlocks'
import { patternUse } from '@/app/lib/patternUse'
import { encodeModel, encodeOps, encodePattern } from '@/app/lib/commands/encode'
import { directive } from '@/app/lib/project/annotations'
import { printScript, type ScriptLanguage } from '@/app/lib/commands/print'
import type { Call } from '@/app/lib/commands/tokens'

/** Pattern tag -> index of the first enabled analysis command whose stage claims it (its `patterns` param). A claimed pattern is
 * declared just before that stage instead of up front, because OpenSees ramps every pattern that exists when a stage
 * runs: the push pattern must not exist yet while gravity ramps (and `loadConst` must already have frozen gravity). A disabled
 * command is as good as removed: it neither runs nor claims load patterns. */
function claimingCommand(analysisHistory: AnalysisHistory, model: Model): Map<number, number> {
  const claimed = new Map<number, number>()
  analysisHistory.commands.forEach((cmd, i) => {
    if (cmd.disabled || cmd.type !== 'ANALYSIS_BLOCK' || cmd.blockId === 'run-earthquake-analysis') return
    for (const tag of blockPatternTags(cmd.params)) if (!claimed.has(tag)) claimed.set(tag, i)
  })
  // Patterns no analysis lists go to the first static one that lists none: declared there when another analysis runs before it.
  const { leftOut, takesRest } = patternUse(model, analysisHistory.commands)
  if (takesRest !== null && analysisHistory.commands.slice(0, takesRest).some((c) => !c.disabled && c.type === 'ANALYSIS_BLOCK' && blockPatternTags(c.params).length)) {
    for (const p of model.patterns.values()) if (p.patternType === 'Plain' && !claimed.has(p.id) && !leftOut.has(p.id)) claimed.set(p.id, takesRest)
  }
  return claimed
}

/** With `annotate`, each command is wrapped in `# @pysees analysis begin {command} … end`; the authored command is what opening restores and the lowered calls between are skipped. A disabled command keeps an empty block. Patterns it claims stay outside, as ordinary model commands. */
function encodeAnalysis(analysisHistory: AnalysisHistory, model: Model, ctx: SchemaContext, annotate: boolean, authored: Model): Call[] {
  const calls: Call[] = []
  const claimed = claimingCommand(analysisHistory, model)
  analysisHistory.commands.forEach((cmd, i) => {
    const enabled = !cmd.disabled
    // Declare the patterns this stage claims first, so the stage's own commands (e.g. DisplacementControl) can see them.
    for (const [tag, at] of claimed) {
      const pattern = model.patterns.get(tag)
      if (at === i && pattern) calls.push(encodePattern(pattern, ctx, model, annotate, authored.patterns.get(tag)))
    }
    const earthquake = enabled && cmd.type === 'ANALYSIS_BLOCK' && cmd.blockId === 'run-earthquake-analysis'
    const groundTags = earthquake ? [...new Set(blockPatternTags(cmd.params).length ? blockPatternTags(cmd.params) : [...model.patterns.values()].filter((p) => p.patternType === 'UniformExcitation').map((p) => p.id))] : []
    for (const tag of groundTags) {
      const pattern = model.patterns.get(tag)
      if (pattern) calls.push(encodePattern(pattern, ctx, model, annotate, authored.patterns.get(tag)))
    }
    if (annotate) calls.push(directive('analysis', { command: cmd }, 'begin'))
    if (enabled) {
      for (const resolved of resolveAnalysisCommand(cmd, model)) {
        if (resolved.type === 'ANALYSIS_OPS') calls.push(encodeOps(resolved.fn, resolved.values, ctx))
      }
      for (const tag of groundTags) calls.push({ fn: 'remove', args: ['loadPattern', tag] })
    }
    if (annotate) calls.push(directive('analysis', undefined, 'end'))
  })
  return calls
}

/** The script as language-neutral commands. `annotate` adds the `# @pysees` directives a saved project needs to be opened again (OpenSeesPy only). */
export function scriptCalls(model: Model, analysisHistory: AnalysisHistory, annotate = false): Call[] {
  const enabled = analysisHistory.commands.filter((c) => !c.disabled)
  const earthquake = enabled.some((c) => c.type === 'ANALYSIS_BLOCK' && c.blockId === 'run-earthquake-analysis')
  const authored = model
  // The analysis model: areas meshed into shells, members split where they meet them, soil springs (a project keeps the objects).
  model = withAnalysisModel(model).model
  if (earthquake) model = withLumpedBeamMass(model)
  // Joist floors as their joists (OpenSees has no joist floor element); a project keeps the floor and its loads in generated blocks.
  const joists = withJoistElements(model)
  model = joists.model
  const ctx: SchemaContext = { ndm: model.config?.ndm ?? 3, ndf: model.config?.ndf ?? 6 }
  const deferred = new Set(claimingCommand(analysisHistory, model).keys())
  // Patterns the analyses leave out are not declared (OpenSees would apply them); a project keeps their definition in the annotation alone.
  const leftOut = [...patternUse(model, analysisHistory.commands).leftOut].sort((a, b) => a[0] - b[0])
  for (const [id] of leftOut) deferred.add(id)
  if (earthquake) for (const p of model.patterns.values()) if (p.patternType === 'UniformExcitation') deferred.add(p.id)
  const notes: Call[] = joists.problems.map((p) => ({ fn: '#', args: [`${p.severity === 'error' ? 'ERROR' : 'WARNING'}: ${p.message}`] }))
  const leftOutCalls = leftOut.flatMap(([id, why]): Call[] => {
    const p = authored.patterns.get(id) ?? model.patterns.get(id)!
    const note: Call = { fn: '#', args: [`Load pattern ${id}${p.name ? ` (${p.name})` : ''} is left out: ${why === 'disabled' ? 'only disabled analyses use it' : 'no analysis lists it'}.`] }
    return annotate ? [directive('generated', { kind: 'leftOutPattern', writes: [{ kind: 'pattern', entity: p }] }, 'begin'), note, directive('generated', undefined, 'end')] : [note]
  })
  return [{ fn: 'wipe', args: [] }, ...notes, ...encodeModel(model, deferred, annotate ? { authored } : undefined), ...leftOutCalls, ...encodeAnalysis(analysisHistory, model, ctx, annotate, authored)]
}

/** Renders the full Model + Analysis state as an executable OpenSeesPy (default) or OpenSees Tcl script. Saved projects (`lib/project`) add annotations to the same output. */
export function exportScript(model: Model, analysisHistory: AnalysisHistory, lang: ScriptLanguage = 'py'): string {
  return printScript(scriptCalls(model, analysisHistory), lang)
}

export function downloadScript(model: Model, analysisHistory: AnalysisHistory, lang: ScriptLanguage = 'py', filename = `model.${lang}`) {
  const content = exportScript(model, analysisHistory, lang)
  const blob = new Blob([content], { type: lang === 'py' ? 'text/x-python' : 'text/plain' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
