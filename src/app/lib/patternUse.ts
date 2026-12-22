import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { Model } from '@/app/types/model'
import { blockPatternTags, getAnalysisBlock } from '@/app/lib/analysisBlocks'

const STATIC_BLOCKS = new Set(['run-gravity-analysis', 'run-pushover-analysis'])

/**
 * The load patterns an analysis sequence leaves out, and why. A static analysis that lists patterns applies those and no others, so a
 * pattern is left out when
 * - `disabled`: only disabled analyses list it;
 * - `unlisted`: no analysis lists it and every static analysis lists its own. A static analysis that lists none takes these instead
 *   (`takesRest`: the first such, as an index into `commands`).
 *
 * OpenSees applies every pattern that exists when it analyses, so the export leaves these out of the script (`exportScript`), as the
 * compiler does out of the run. With nothing enabled to run, nothing is left out: the export is then the model alone.
 */
export function patternUse(model: Model, commands: readonly AnalysisCommand[]): { leftOut: Map<number, 'disabled' | 'unlisted'>; takesRest: number | null } {
  const enabled = new Set<number>(), disabled = new Set<number>()
  let runs = false, statics = 0, takesRest: number | null = null
  const visit = (cmd: AnalysisCommand, index: number, off: boolean) => {
    off ||= !!cmd.disabled
    if (cmd.type === 'SCRIPT_GROUP') { cmd.commands.forEach((c) => visit(c, index, off)); return }
    if (cmd.type !== 'ANALYSIS_BLOCK') return
    const tags = blockPatternTags(cmd.params)
    for (const t of tags) (off ? disabled : enabled).add(t)
    if (off || !getAnalysisBlock(cmd.blockId)?.toStage) return
    runs = true
    if (!STATIC_BLOCKS.has(cmd.blockId)) return
    statics++
    if (!tags.length) takesRest ??= index
  }
  commands.forEach((c, i) => visit(c, i, false))
  const leftOut = new Map<number, 'disabled' | 'unlisted'>()
  if (runs) for (const p of model.patterns.values()) {
    if (p.patternType !== 'Plain' || enabled.has(p.id)) continue
    if (disabled.has(p.id)) leftOut.set(p.id, 'disabled')
    else if (statics && takesRest === null) leftOut.set(p.id, 'unlisted')
  }
  return { leftOut, takesRest }
}

export const withoutPatterns = (model: Model, leftOut: ReadonlyMap<number, unknown>): Model =>
  leftOut.size ? { ...model, patterns: new Map([...model.patterns].filter(([id]) => !leftOut.has(id))) } : model
