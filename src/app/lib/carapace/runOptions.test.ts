import { describe, expect, it } from 'vitest'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { TEMPLATE_FIXTURES } from '@/app/lib/commands/testkit'
import { DEFAULT_RUN_OPTIONS, parseRunOptions, recordEvery, storeEstimate } from './runOptions'

describe('run options', () => {
  const f = TEMPLATE_FIXTURES.find((x) => x.name === 'frame-elastic')!
  const c = compileInputV1(f.model, f.history), input = c.input!

  it('parses saved options, dropping invalid fields', () => {
    expect(parseRunOptions({ precision: 'f64', transientEvery: 5, threads: 2 })).toEqual({ precision: 'f64', transientEvery: 5, threads: 2 })
    expect(parseRunOptions({ precision: 'x', transientEvery: 0, threads: -1 })).toEqual(DEFAULT_RUN_OPTIONS)
    expect(parseRunOptions(null)).toEqual(DEFAULT_RUN_OPTIONS)
  })

  it('thins only time-history stages', () => {
    const every = recordEvery(input, { ...DEFAULT_RUN_OPTIONS, transientEvery: 10 })
    expect(every).toEqual(input.sequence.stages.map((s) => (s.kind === 'transient' ? 10 : 1)))
  })

  it('estimates about twice the kept values, halved by f32 and by a recording interval', () => {
    const full = storeEstimate(input, c.rowLayout.width, { ...DEFAULT_RUN_OPTIONS, precision: 'f64' })
    const f32 = storeEstimate(input, c.rowLayout.width, DEFAULT_RUN_OPTIONS)
    const thin = storeEstimate(input, c.rowLayout.width, { ...DEFAULT_RUN_OPTIONS, transientEvery: 10 })
    expect(f32.bytes).toBeLessThan(full.bytes * 0.6)
    expect(thin.samples).toBeLessThan(f32.samples / 4)
    // This fixture's real store (f32, every step) is ~2.8 MB for 2114 samples of 158 columns.
    expect(f32.bytes / 2 ** 20).toBeGreaterThan(2)
    expect(f32.bytes / 2 ** 20).toBeLessThan(4)
  })
})
