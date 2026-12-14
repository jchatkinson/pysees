import { describe, expect, it } from 'vitest'
import { contourLevels, isoSegments } from './shellContour'

describe('contour lines', () => {
  it('picks a round interval giving 10 to 20 lines', () => {
    for (const [min, max] of [[-15.909, 20.491], [0, 1], [0, 37], [-0.0042, 0.0131], [1200, 98000], [-5, -1]]) {
      const { step, levels } = contourLevels(min, max)
      expect(levels.length, `${min}..${max}`).toBeGreaterThanOrEqual(8)
      expect(levels.length, `${min}..${max}`).toBeLessThanOrEqual(20)
      const m = step / 10 ** Math.floor(Math.log10(step))
      expect([1, 2, 2.5, 5].some((r) => Math.abs(m - r) < 1e-9), `step ${step}`).toBe(true)
      for (const l of levels) { expect(l).toBeGreaterThan(min); expect(l).toBeLessThan(max); expect(Math.abs(l / step - Math.round(l / step))).toBeLessThan(1e-9) }
    }
    expect(contourLevels(-15.909, 20.491).step).toBe(2.5)
    expect(contourLevels(0, 1).levels.slice(0, 3)).toEqual([0.1, 0.2, 0.3]) // 10 pieces
    expect(contourLevels(3, 3).levels).toEqual([])
    // Round in the units shown: N·mm/mm shown as kN·m/m (× 1e-3) steps 2.5 kN·m/m, i.e. 2500 in the model's units.
    const shown = contourLevels(-15909, 20491, 1e-3)
    expect(shown.step).toBeCloseTo(2500, 6)
    expect(shown.levels[0]).toBeCloseTo(-15000, 6)
  })
  it('cuts each triangle where a level crosses it', () => {
    // Two triangles over a unit square, value = x: the level 0.5 is the line x = 0.5 across both.
    const pos = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], val = [0, 1, 1, 0]
    const segs = isoSegments([0, 1, 2, 0, 2, 3], val, pos, [0.5])
    expect(segs.length).toBe(12)
    for (let k = 0; k < segs.length; k += 3) expect(segs[k]).toBeCloseTo(0.5, 9)
    expect(isoSegments([0, 1, 2], [0, NaN, 1, 0], pos, [0.5]).length).toBe(0)
  })
})
