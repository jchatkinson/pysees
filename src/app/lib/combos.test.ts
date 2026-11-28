import { describe, expect, it } from 'vitest'
import { runCarapace, type CarapaceRun } from '@/app/lib/commands/carapaceRunner'
import { TEMPLATE_FIXTURES } from '@/app/lib/commands/testkit'
import { caseChange, comboRow, pickRow, type ComboSource } from '@/app/lib/resultsStorage/useResultFrame'
import { comboCases, guessLoadType, nbc2020Combos } from '@/app/lib/combos'
import { EMPTY_COMBO_SET, resolveComboPick, type ComboSet } from '@/app/types/combos'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { CaseInfo } from '@/app/lib/resultsStorage/stepFrames'

const template = TEMPLATE_FIXTURES.find((f) => f.name === 'frame-elastic')!
const model = { ...template.model, patterns: new Map([...template.model.patterns].filter(([, p]) => p.patternType !== 'UniformExcitation')) }
const block = (blockId: string, params: Record<string, unknown> = {}): AnalysisCommand => ({ type: 'ANALYSIS_BLOCK', blockId, params })
const gravity = (p: number) => block('run-gravity-analysis', { patterns: [p], steps: 2, holdLoads: 'Yes' })
const history = (...commands: AnalysisCommand[]) => ({ commands: [block('whole-model-recorder', { directory: 'out' }), ...commands], cursor: commands.length })

/** The run as the app stores it: each stage's initial row, then its steps; cases from those sample ranges. */
function source(run: CarapaceRun): ComboSource & { rows: Float64Array[] } {
  const rows: Float64Array[] = [], cases: CaseInfo[] = []
  const stages = run.compile.input!.sequence.stages
  run.stageOfStep.forEach((stage, i) => {
    const row = (vals: number[]) => Float64Array.from([0, ...vals])
    if (cases.at(-1)?.stageIndex !== stage) { cases.push({ stageIndex: stage, stageId: stages[stage].id, kind: stages[stage].kind, first: rows.length, count: 0 }); rows.push(row(run.initial.get(stage)!)); cases.at(-1)!.count++ }
    rows.push(row(run.columns.map((c) => c[i]))); cases.at(-1)!.count++
  })
  return {
    rows,
    cases: async () => cases,
    descriptive: () => [],
    getSince: async (step, base) => {
      const r = rows[step]
      return { step, pseudoTime: 0, row: base === null ? r : r.map((v, i) => (i ? v - rows[base][i] : v)) }
    },
  }
}

describe('load combinations', () => {
  const h = history(gravity(1), gravity(2), gravity(3))
  const run = runCarapace(model, h)
  const src = source(run)
  const ids = run.compile.input!.sequence.stages.map((s) => s.id)

  it('combines each held case\'s change: all factors 1 is the total at the end (a linear frame)', async () => {
    expect(run.error).toBeNull()
    const row = await comboRow(src, { id: 1, name: 'all', factors: Object.fromEntries(ids.map((id) => [id, 1])) })
    const total = src.rows.at(-1)!
    const peak = Math.max(...total.map(Math.abs))
    row!.forEach((v, i) => { if (i) expect(Math.abs(v - total[i])).toBeLessThan(1e-9 * peak) })
  })

  it('scales and adds the case changes; an envelope is their value-by-value max and min', async () => {
    const [d, l, w] = await Promise.all(ids.map((id) => caseChange(src, id)))
    const a = { id: 1, name: 'a', factors: { [ids[0]]: 1.25, [ids[1]]: 1.5, [ids[2]]: 0.4 } }, b = { id: 2, name: 'b', factors: { [ids[0]]: 0.9, [ids[2]]: -1.4 } }
    const ra = (await comboRow(src, a))!, rb = (await comboRow(src, b))!
    for (let i = 1; i < ra.length; i++) {
      expect(ra[i]).toBeCloseTo(1.25 * d![i] + 1.5 * l![i] + 0.4 * w![i], 9)
      expect(rb[i]).toBeCloseTo(0.9 * d![i] - 1.4 * w![i], 9)
    }
    const set: ComboSet = { ...EMPTY_COMBO_SET, combos: [a, b], envelopes: [{ id: 3, name: 'env', combos: [1, 2] }] }
    const max = (await pickRow(src, resolveComboPick('e3:max', set)!))!, min = (await pickRow(src, resolveComboPick('e3:min', set)!))!
    for (let i = 1; i < ra.length; i++) { expect(max[i]).toBe(Math.max(ra[i], rb[i])); expect(min[i]).toBe(Math.min(ra[i], rb[i])) }
    expect(resolveComboPick('e3:max', { ...set, combos: [] })).toBeNull()
  })

  it('measures a case after a reset from the reset state, not from the previous stage\'s end', async () => {
    const reset = runCarapace(model, history(gravity(1), block('reset-model'), gravity(1)))
    const r = source(reset)
    const stages = (await r.cases()).map((c) => c.stageId)
    const [first, second] = await Promise.all(stages.map((id) => caseChange(r, id)))
    // Every column: the initial row after a reset is the reset state (no held element load's fixed-end forces at zero displacement).
    expect(r.rows[(await r.cases())[1].first].slice(1).every((v) => v === 0)).toBe(true)
    const peak = Math.max(...first!.slice(1).map(Math.abs))
    expect(peak).toBeGreaterThan(0)
    for (let i = 1; i < first!.length; i++) expect(Math.abs(second![i] - first![i])).toBeLessThan(1e-9 * peak)
  })
})

describe('NBC 2020 combinations', () => {
  it('guesses load types from pattern names', () => {
    expect(['Dead', 'SDL', 'Live load', 'Snow', 'Wind N-S', 'W2', 'EQx', 'Seismic', 'Temperature'].map(guessLoadType)).toEqual(['D', 'D', 'L', 'S', 'W', 'W', 'E', 'E', '-'])
  })

  it('generates Table 4.1.3.2.-A from the case types, both 1.25D and 0.9D, wind in both signs', () => {
    const cases = [{ stageId: 'd', name: 'D', guess: 'D' as const }, { stageId: 'l', name: 'L', guess: 'L' as const }, { stageId: 'w', name: 'W', guess: 'W' as const }]
    const combos = nbc2020Combos(cases, EMPTY_COMBO_SET)
    const names = combos.map((c) => c.name)
    expect(names).toContain('NBC 1: 1.4D')
    expect(names).toContain('NBC 2: 1.25D + 1.5L')
    expect(names).toContain('NBC 2: 1.25D + 1.5L + 0.4W')
    expect(names).toContain('NBC 2: 0.9D + 1.5L - 0.4W')
    expect(names).toContain('NBC 4: 1.25D + 0.5L + 1.4W')
    expect(names).toContain('NBC 4: 0.9D - 1.4W')
    expect(names.some((n) => n.startsWith('NBC 3') || n.startsWith('NBC 5'))).toBe(false) // no snow or earthquake case
    expect(combos.find((c) => c.name === 'NBC 4: 0.9D - 1.4W')!.factors).toEqual({ d: 0.9, w: -1.4 })
    expect(new Set(names).size).toBe(names.length)
    // A case typed "other" is left out; retyping it puts it in.
    expect(nbc2020Combos(cases, { ...EMPTY_COMBO_SET, caseTypes: { w: '-' } }).some((c) => c.factors.w)).toBe(false)
  })

  it('names the static cases after their patterns', () => {
    const cases = comboCases(model, history(gravity(1), gravity(2)))
    expect(cases.map((c) => c.stageId)).toEqual(['static-load', 'static-load-2'])
    expect(cases[0].name).toBe(model.patterns.get(1)?.name ?? 'Pattern 1')
  })
})
