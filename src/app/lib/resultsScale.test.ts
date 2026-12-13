import { describe, expect, it } from 'vitest'
import { autoScale, type ModelMetrics } from './resultsScale'
import type { RunExtents } from '@/app/types/resultsStorage'

describe('member view scale', () => {
  // The largest member force spans 45% of the stud spacing, whatever the model size.
  it('sizes member bars by the stud spacing', () => {
    const metrics: ModelMetrics = { ndm: 3, diagonal: 20000, trussOnly: false, memberSpacing: 400 }
    const extents = { disp: {}, vel: {}, accel: {}, reaction: {}, force: {}, shell: {}, studWall: { 'm1.bottom': -5000, 'm2.top': 8000, axial: 30000 }, joistFloor: {} } as RunExtents
    expect(autoScale('axial', extents, metrics, 'members')).toBeCloseTo((0.45 * 400) / 8000, 12)
    expect(autoScale('axial', extents, metrics, 'piers')).toBeCloseTo((0.05 * 20000) / 30000, 12)
  })
  it('ignores a diagram whose peak is round-off next to the case\'s forces', () => {
    const metrics: ModelMetrics = { ndm: 3, diagonal: 20000, trussOnly: false, memberSpacing: 0 }
    const extents = { disp: {}, vel: {}, accel: {}, reaction: {}, force: { Ni: 12000, Vyi: 3e-12, Mzi: 2e-9, Myi: 4e6 }, shell: {}, studWall: { shear: 1e-13 } } as unknown as RunExtents
    expect(autoScale('shear', extents, metrics)).toBe(1)
    expect(autoScale('moment', extents, metrics)).toBe(1)
    expect(autoScale('axial', extents, metrics)).toBeCloseTo((0.05 * 20000) / 12000, 12)
  })
  it('keeps diagrams within a storey in a wall model, and draws headers in Vz', () => {
    const metrics: ModelMetrics = { ndm: 3, diagonal: 90000, trussOnly: false, memberSpacing: 400, wallHeight: 2440 }
    const extents = { disp: {}, vel: {}, accel: {}, reaction: {}, force: {}, shell: {}, studWall: { 'h1.shear': 10000, 'h1.moment': 3e6, axial: 20000 } } as unknown as RunExtents
    expect(autoScale('shearZ', extents, metrics, 'members')).toBeCloseTo((0.25 * 2440) / 10000, 12)
    expect(autoScale('momentY', extents, metrics, 'members')).toBeCloseTo((0.25 * 2440) / 3e6, 12)
    expect(autoScale('shear', extents, metrics, 'members')).toBe(1)
  })
})
