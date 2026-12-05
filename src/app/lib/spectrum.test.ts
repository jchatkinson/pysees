import { describe, expect, it } from 'vitest'
import { combineModes, cqcRho } from '@/app/lib/spectrum'
import { comboSides, pickRow, spectrumRow, type ComboSource, type Spectra } from '@/app/lib/resultsStorage/useResultFrame'
import { comboCases, nbc2020Combos } from '@/app/lib/combos'
import { EMPTY_COMBO_SET, resolveComboPick } from '@/app/types/combos'
import type { CaseInfo } from '@/app/lib/resultsStorage/stepFrames'
import { emptyModel } from '@/app/types/model'
import type { AnalysisCommand } from '@/app/types/analysisCommands'

const row = (...v: number[]) => Float64Array.from([0, ...v])

describe('modal combination', () => {
  it('correlates equal frequencies fully and separated ones weakly', () => {
    expect(cqcRho(10, 10, 0.05)).toBeCloseTo(1, 12)
    expect(cqcRho(10, 12, 0.05)).toBeCloseTo(cqcRho(12, 10, 0.05), 12)
    // r = 0.9, 5% damping, by hand: 8(0.05²)(1.9)(0.9^1.5) / ((1 − 0.81)² + 4(0.05²)(0.9)(1.9²)) = 0.032443 / 0.068590 = 0.4730.
    expect(cqcRho(10, 9, 0.05)).toBeCloseTo(0.4730, 4)
    expect(cqcRho(10, 8, 0.05)).toBeLessThan(cqcRho(10, 9, 0.05))
    expect(cqcRho(1, 10, 0.05)).toBeLessThan(0.01)
  })

  it('combines by SRSS, and by CQC with close modes adding as if in phase', () => {
    const rows = [row(3, -1, NaN), row(4, 1, NaN)]
    expect([...combineModes(rows, [10, 30], 'SRSS', 0.05)!]).toEqual([0, 5, Math.SQRT2, NaN])
    const cqc = combineModes(rows, [10, 10], 'CQC', 0.05)!
    expect(cqc[1]).toBeCloseTo(7, 12)
    expect(cqc[2]).toBeCloseTo(0, 6)
    // Well-separated modes: CQC is SRSS.
    expect(combineModes(rows, [1, 100], 'CQC', 0.05)![1]).toBeCloseTo(5, 3)
  })
})

describe('response spectrum cases in combinations', () => {
  // A static case (stage 0: initial row then one step) and a spectrum case of two modes (stage 1, pseudo-time = mode number).
  const rows = [row(0, 0), row(10, -2), Object.assign(row(3, 1), { 0: 1 }), Object.assign(row(4, 1), { 0: 2 })]
  const cases: CaseInfo[] = [{ stageIndex: 0, stageId: 'static-load', kind: 'static', first: 0, count: 2 }, { stageIndex: 1, stageId: 'response-spectrum', kind: 'responseSpectrum', first: 2, count: 2 }]
  const src: ComboSource = {
    cases: async () => cases, descriptive: () => [],
    getSince: async (step, base) => ({ step, pseudoTime: rows[step][0], row: base === null ? rows[step] : rows[step].map((v, i) => (i ? v - rows[base][i] : v)) }),
  }
  const spectra: Spectra = new Map([['response-spectrum', { omegas: [10, 40], rule: 'SRSS', damping: 0.05 }]])

  it('combines the modes of a spectrum case', async () => {
    expect([...(await spectrumRow(src, 'response-spectrum', spectra.get('response-spectrum')!))!]).toEqual([0, 5, Math.SQRT2])
    expect([...(await pickRow(src, resolveComboPick('r:response-spectrum', EMPTY_COMBO_SET)!, spectra))!]).toEqual([0, 5, Math.SQRT2])
  })

  it('adds and subtracts the spectrum case in a combination', async () => {
    const combo = { id: 1, name: 'D + E', factors: { 'static-load': 1, 'response-spectrum': -0.5 } }
    const sides = (await comboSides(src, combo, spectra))!
    expect([...sides.max]).toEqual([0, 12.5, -2 + Math.SQRT2 / 2])
    expect([...sides.min]).toEqual([0, 7.5, -2 - Math.SQRT2 / 2])
    const set = { ...EMPTY_COMBO_SET, combos: [combo], envelopes: [{ id: 2, name: 'env', combos: [1] }] }
    expect([...(await pickRow(src, resolveComboPick('c1:min', set)!, spectra))!]).toEqual([...sides.min])
    expect([...(await pickRow(src, resolveComboPick('e2:max', set)!, spectra))!]).toEqual([...sides.max])
  })

  it('generates NBC earthquake combinations 100% / 30% by direction', () => {
    const rs = (direction: string): AnalysisCommand => ({ type: 'ANALYSIS_BLOCK', blockId: 'run-response-spectrum', params: { seriesTag: 1, direction } })
    const model = { ...emptyModel(), config: { ndm: 3 as const, ndf: 6 } }
    const cs = comboCases(model, { commands: [rs('X'), rs('Y')], cursor: 1 })
    expect(cs.map((c) => [c.name, c.spectrum])).toEqual([['RS X', true], ['RS Y (response-spectrum-2)', true]])
    const quake = nbc2020Combos([{ stageId: 'dead', name: 'Dead', guess: 'D' }, ...cs], EMPTY_COMBO_SET).filter((c) => c.name.startsWith('NBC 5')).map((c) => c.factors)
    expect(quake).toEqual([{ dead: 1, 'response-spectrum': 1, 'response-spectrum-2': 0.3 }, { dead: 1, 'response-spectrum': 0.3, 'response-spectrum-2': 1 }])
  })
})
