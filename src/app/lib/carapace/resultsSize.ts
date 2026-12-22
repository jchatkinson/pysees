import type { AnalysisHistory } from '@/app/types/analysisCommands'
import type { Model } from '@/app/types/model'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { compileAnalysisSequence } from '@/app/lib/compileAnalysisSequence'
import { isShell } from '@/app/lib/commands/tables'
import { eleLoadKind } from '@/app/lib/shells'
import { patternUse, withoutPatterns } from '@/app/lib/patternUse'
import { reactionNode } from '@/app/lib/diaphragmMass'
import { compileInputV1, SHELL_RESULTANTS } from './compileInputV1'
import { stagePlan, type StagePlan } from './runProgress'

/** What a run would store: its stages and the values per step (`rowLayout.width`), counted from the recorders' targets without compiling
 * the model, which takes seconds on a large one. Input errors are not looked for: the run's own compile reports them. */
export function resultsSize(authored: Model, history: AnalysisHistory): { plan: StagePlan[]; width: number } {
  if (!authored.config) return { plan: [], width: 0 }
  const model = withoutPatterns(withAnalysisModel(authored).model, patternUse(authored, history.commands.slice(0, history.cursor + 1)).leftOut), { ndm, ndf } = authored.config
  // Stud walls and joist floors record what their framing layout holds: only the compiler knows how much. These models are small.
  if ([...model.elements.values()].some((e) => e.eleType === 'studWall' || e.eleType === 'joistFloor')) {
    const c = compileInputV1(authored, history)
    if (c.input) return { plan: stagePlan(c.input), width: c.rowLayout.width }
  }
  const { stages, recorders } = compileAnalysisSequence(history, model).sequence
  const plan = stages.map((s): StagePlan => ({ id: s.id, kind: s.kind, steps: s.kind === 'static' ? s.steps : s.kind === 'transient' ? s.config.nSteps : s.kind === 'responseSpectrum' ? s.modes : s.kind === 'modal' ? 1 : 0 }))

  const targets = { disp: new Set<number>(), reaction: new Set<number>(), vel: new Set<number>(), accel: new Set<number>(), force: new Set<number>() }
  for (const r of recorders) if ((r.targetKind === 'element') === (r.responseKind === 'force')) for (const tag of r.targetTags) targets[r.responseKind].add(tag)
  // Frame members under a uniform load also record the load.
  const loaded = new Set<number>()
  for (const p of model.patterns.values()) for (const c of p.children) {
    if (c.kind !== 'eleLoad' || eleLoadKind(c.args) !== 'beam') continue
    const a = c.args as { eleTags?: number[]; wx?: number; wy?: number; wz?: number }
    if (Number(a.wx) || Number(a.wy) || (ndm === 3 && Number(a.wz))) for (const tag of a.eleTags ?? []) loaded.add(tag)
  }
  let width = ndf * (targets.disp.size + targets.vel.size + targets.accel.size)
  width += ndf * [...targets.reaction].filter(reactionNode(model)).length
  for (const tag of targets.force) {
    const type = model.elements.get(tag)?.eleType
    if (!type || type === 'diaphragm') continue
    if (isShell(type)) width += (type === 'ShellMITC4' ? 24 : 18) + SHELL_RESULTANTS.length * (type === 'ASDShellT3' ? 3 : 4)
    else width += (ndm === 2 ? 6 : 12) + (loaded.has(tag) && /BeamColumn$/i.test(type) ? ndm : 0)
  }
  return { plan, width }
}
