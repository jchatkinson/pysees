import { describe, expect, it } from 'vitest'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { TEMPLATE_FIXTURES } from '@/app/lib/commands/testkit'
import { stagePlan } from './runProgress'
import { DEFAULT_RUN_OPTIONS, parseRunOptions, recordEvery, storeEstimate, withRunOptions } from './runOptions'

describe('run options', () => {
  const f = TEMPLATE_FIXTURES.find((x) => x.name === 'frame-elastic')!
  const c = compileInputV1(f.model, f.history), input = c.input!

  it('parses saved options, dropping invalid fields', () => {
    expect(parseRunOptions({ precision: 'f64', transientEvery: 5, threads: 2 })).toEqual({ precision: 'f64', transientEvery: 5, threads: 2, diagnostics: 'normal' })
    expect(parseRunOptions({ diagnostics: 'high' }).diagnostics).toBe('high')
    expect(parseRunOptions({ diagnostics: 'max' }).diagnostics).toBe('normal')
    expect(parseRunOptions({ precision: 'x', transientEvery: 0, threads: -1 })).toEqual(DEFAULT_RUN_OPTIONS)
    expect(parseRunOptions(null)).toEqual(DEFAULT_RUN_OPTIONS)
  })

  it('writes high diagnostics to the header and records nonlinearity outside the PySees row', () => {
    expect(withRunOptions(input, DEFAULT_RUN_OPTIONS)).toBe(input)
    expect(withRunOptions(input, { ...DEFAULT_RUN_OPTIONS, diagnostics: 'high' }).header.diagnostics).toBe('high')
    const fiber = TEMPLATE_FIXTURES.find((x) => x.model.elements.size && [...x.model.elements.values()].some((e) => /^disp|^zeroLength$/i.test(e.eleType)))!
    const high = compileInputV1(fiber.model, fiber.history, { nonlinearity: true }), plain = compileInputV1(fiber.model, fiber.history)
    expect(high.nonlinearity?.length).toBeGreaterThan(0)
    for (const n of high.nonlinearity!) {
      expect(high.input!.sequence.recorders[n.recorder]).toMatchObject({ response: 'bulk', table: 'elements', quantity: 'nonlinearity', elementKind: n.kind })
      expect(high.rowLayout.columns[n.recorder]).toHaveLength(0)
    }
    expect(high.rowLayout.width).toBe(plain.rowLayout.width)
    expect(plain.nonlinearity).toBeUndefined()
  })

  it('thins only time-history stages', () => {
    const every = recordEvery(input, { ...DEFAULT_RUN_OPTIONS, transientEvery: 10 })
    expect(every).toEqual(input.sequence.stages.map((s) => (s.kind === 'transient' ? 10 : 1)))
  })

  it('estimates about twice the kept values, halved by f32 and by a recording interval', () => {
    const full = storeEstimate(stagePlan(input), c.rowLayout.width, { ...DEFAULT_RUN_OPTIONS, precision: 'f64' })
    const f32 = storeEstimate(stagePlan(input), c.rowLayout.width, DEFAULT_RUN_OPTIONS)
    const thin = storeEstimate(stagePlan(input), c.rowLayout.width, { ...DEFAULT_RUN_OPTIONS, transientEvery: 10 })
    expect(f32.bytes).toBeLessThan(full.bytes * 0.6)
    expect(thin.samples).toBeLessThan(f32.samples / 4)
    // This fixture's real store (f32, every step) is ~2.8 MB for 2114 samples of 158 columns.
    expect(f32.bytes / 2 ** 20).toBeGreaterThan(2)
    expect(f32.bytes / 2 ** 20).toBeLessThan(4)
  })
})
