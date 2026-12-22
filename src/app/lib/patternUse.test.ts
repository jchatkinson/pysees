import { describe, expect, it } from 'vitest'
import type { AnalysisCommand, AnalysisHistory } from '@/app/types/analysisCommands'
import { DEFAULT_PLOT_VIEW } from '@/app/types/plotView'
import { DEFAULT_RESULTS_VIEW } from '@/app/types/resultsView'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { compareRuns } from '@/app/lib/commands/comparison'
import { opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { exportScript } from '@/app/lib/exportScript'
import { parseProject } from '@/app/lib/project/parse'
import { serializeProject } from '@/app/lib/project/serialize'
import { captureProject } from '@/app/lib/project/types'
import { patternUse } from './patternUse'

/** A 2D cantilever column with a dead (vertical), live (vertical) and lateral load at its top, one pattern each. */
const model = modelFromWrites(2, 3, [
  { kind: 'node', entity: { id: 1, coords: [0, 0] } }, { kind: 'node', entity: { id: 2, coords: [0, 3] } },
  { kind: 'fix', entity: { nodeId: 1, dofs: [1, 2, 3] } },
  { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } },
  { kind: 'element', entity: { id: 1, eleType: 'ElasticBeamColumn', nodes: [1, 2], args: { A: 0.01, E: 2e8, Iz: 1e-4, transfTag: 1 } } },
  { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1 } } },
  ...([[1, 'Dead', [0, -10, 0]], [2, 'Live', [0, -5, 0]], [3, 'Lateral', [7, 0, 0]]] as const).map(([id, name, values]) => ({
    kind: 'pattern' as const, entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1 }, children: [{ kind: 'load' as const, args: { nodeTag: 2, values: [...values] } }] },
  })),
] as Parameters<typeof modelFromWrites>[2])
const block = (blockId: string, params: Record<string, unknown> = {}, disabled?: true): AnalysisCommand => ({ type: 'ANALYSIS_BLOCK', blockId, params, ...(disabled ? { disabled } : {}) })
const recorder = block('whole-model-recorder', { directory: 'out' })
const load = (patterns: number[], disabled?: true) => block('run-gravity-analysis', { patterns, steps: 1, holdLoads: 'Yes' }, disabled)
const history = (...commands: AnalysisCommand[]): AnalysisHistory => ({ commands: [recorder, ...commands], cursor: commands.length })
/** The base reaction [Fx, Fy] at the end of each stage. */
const base = (h: AnalysisHistory) => {
  const c = compileInputV1(model, h), run = runCarapace(model, h)
  expect(run.error).toBeNull()
  const at = c.recorderPlans.find((p) => p.kind === 'reaction')!.columnOffset
  const steps = run.columns[at].length
  return Array.from({ length: steps }, (_, k) => [0, 1].map((d) => Math.round(run.columns[at + d][k] * 1e6) / 1e6 + 0))
}

describe('the load patterns an analysis applies', () => {
  it('turns off a disabled analysis\'s loads with it', () => {
    const h = history(load([1]), load([2], true), load([3], true))
    expect(base(h)).toEqual([[0, 10]])
    expect(compileInputV1(model, h).diagnostics).toEqual([])
    expect(base(history(load([1], true), load([2], true), load([3])))).toEqual([[-7, 0]])
    expect(base(history(load([1]), load([2]), load([3])))).toEqual([[0, 10], [0, 15], [-7, 15]]) // each held for the next
  })

  it('keeps a pattern another enabled analysis lists', () => {
    expect(base(history(load([1, 2]), load([2, 3], true)))).toEqual([[0, 15]])
  })

  it('leaves out a pattern no analysis lists, with a warning, unless one lists none', () => {
    const h = history(load([1]), load([2]))
    expect(base(h)).toEqual([[0, 10], [0, 15]])
    expect(compileInputV1(model, h).diagnostics.map((d) => d.message)).toEqual(['Pattern 3 (Lateral) is not applied: no analysis lists it. Add it to an analysis to use it.'])
    expect(base(history(load([])))).toEqual([[-7, 15]])
    expect(base(history(load([1]), load([])))).toEqual([[0, 10], [-7, 15]]) // the empty one takes the rest, not the first
    expect(base(history(load([]), load([3], true)))).toEqual([[0, 15]])
  })

  it('writes scripts that apply the same, and says what they leave out', () => {
    const h = history(load([1]), load([2], true))
    for (const lang of ['py', 'tcl'] as const) {
      const s = exportScript(model, h, lang)
      expect(s).toContain('# Load pattern 2 (Live) is left out: only disabled analyses use it.')
      expect(s).toContain('# Load pattern 3 (Lateral) is left out: no analysis lists it.')
      expect(s.match(/pattern\W+Plain/g)).toHaveLength(1)
    }
    // Nothing enabled to run: the script is the model, with all its loads.
    expect(patternUse(model, history(load([1], true)).commands).leftOut.size).toBe(0)
    expect(exportScript(model, history(load([1], true)), 'py').match(/pattern\W+Plain/g)).toHaveLength(3)
  })

  it('keeps every pattern in a saved project', () => {
    const h = history(load([1]), load([2], true))
    const doc = captureProject({
      model, analysisHistory: h, gridlines: [], levels: [], nextGridlineId: 1, nextLevelId: 1, savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null,
      viewSettings: {}, unitPrefs: {}, hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW,
    } as unknown as Parameters<typeof captureProject>[0])
    const back = parseProject(serializeProject(doc))
    expect(back.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(back.project!.model.patterns).toEqual(model.patterns)
    expect(back.project!.analysis).toEqual(h)
  })

  it.skipIf(!opensesAvailable).each([
    ['a disabled case', history(load([1]), load([2], true), load([3]))],
    ['an unlisted pattern', history(load([1]), load([2]))],
    ['an empty list after a listed one', history(load([1]), load([]))],
  ])('agrees with OpenSees: %s', (_, h) => {
    const run = runCarapace(model, h), opensees = runOpenSees(exportScript(model, h, 'py'))
    expect(run.error).toBeNull()
    const cmp = compareRuns(model, run, opensees.files)
    expect(opensees.failures, opensees.stderr).toEqual([])
    expect(cmp.steps.opensees).toBe(cmp.steps.carapace)
    for (const q of ['disp', 'reaction', 'force'] as const) { expect(cmp.compared[q]).toBeGreaterThan(0); expect(cmp.maxRel[q], q).toBeLessThan(1e-6) }
  })
})
