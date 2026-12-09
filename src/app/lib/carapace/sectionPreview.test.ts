import { describe, expect, it } from 'vitest'
import * as wasm from '@/app/carapace/wasm/carapace_wasm.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MaterialEntity } from '@/app/types/model'
import { runSectionPreview } from '@/app/lib/carapace/sectionPreview'
import { sectionFibers } from '@/app/lib/sections/fibers'
import { circPatch, rectPatch, singleFiber } from '@/app/lib/sections/discretize'
import { generateLoadingProtocol } from '@/app/lib/materialPreviewProtocol'

wasm.initSync({ module: readFileSync(join(process.cwd(), 'src/app/carapace/wasm/carapace_wasm_bg.wasm')) })

const mats = (...m: MaterialEntity[]) => new Map(m.map((x) => [x.id, x]))
const elastic: MaterialEntity = { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { e: 200 } }
const steel: MaterialEntity = { id: 2, kind: 'uniaxial', matType: 'ElasticPP', args: { e: 200, epsyP: 0.002 } }
// 100 × 200 rectangle (y deep), 1 × 40 subdivisions.
const rect = [rectPatch(1, -100, -50, 100, 50, 40, 1)]

describe('sectionFibers', () => {
  it('cuts rect and circ patches into cells of the right total area', () => {
    const { fibers } = sectionFibers([rectPatch(1, -1, -2, 1, 2, 3, 5), circPatch(1, 0, 0, 1, 2, 64, 4)])
    expect(fibers.length).toBe(15 + 256)
    expect(fibers.slice(0, 15).reduce((a, f) => a + f.area, 0)).toBeCloseTo(8, 10)
    // Chords: area of the polygon, a little under π(4 − 1).
    expect(fibers.slice(15).reduce((a, f) => a + f.area, 0)).toBeCloseTo(3 * Math.PI, 1)
  })
})

describe('runSectionPreview', () => {
  it('elastic moment–curvature is EI κ with the sign of κ', async () => {
    const { points, error } = await runSectionPreview(rect, mats(elastic), { mode: 'moment', axis: 'z', axial: 0, protocol: [0, 1e-5, -1e-5, 2e-5] }, { wasm })
    expect(error).toBeNull()
    // Fibers at cell centroids: I = Σ A y² = (b h³/12)(1 − 1/n²).
    const ei = 200 * (100 * 200 ** 3 / 12) * (1 - 1 / 40 ** 2)
    expect(points.map((p) => p.kappa)).toEqual([0, 1e-5, -1e-5, 2e-5].map((v) => expect.closeTo(v, 12)))
    points.forEach((p) => { expect(p.m).toBeCloseTo(ei * p.kappa, 3); expect(p.n).toBeCloseTo(0, 6) })
  })

  it('elastic axial: N = EA ε', async () => {
    const { points } = await runSectionPreview(rect, mats(elastic), { mode: 'axial', axis: 'z', axial: 0, protocol: [0, 0.001, -0.001] }, { wasm })
    expect(points.map((p) => p.n)).toEqual([0, 200 * 20000 * 0.001, -200 * 20000 * 0.001].map((v) => expect.closeTo(v, 4)))
  })

  it('holds the axial load while bending', async () => {
    const protocol = generateLoadingProtocol({ type: 'cyclic', maxStrain: 1e-4, approxSteps: 80, numberOfCycles: 2, strainIncrement: 'evenly_per_cycle', customText: '' })
    const { points, error } = await runSectionPreview([rectPatch(2, -100, -50, 100, 50, 40, 1)], mats(steel), { mode: 'moment', axis: 'z', axial: -4000, protocol }, { wasm })
    expect(error).toBeNull()
    expect(points.length).toBe(protocol.length)
    points.forEach((p) => expect(p.n).toBeCloseTo(-4000, 4))
    // Plastic: the moment saturates below the elastic value at the peak.
    const peak = points.reduce((a, p) => (Math.abs(p.m) > Math.abs(a.m) ? p : a))
    expect(Math.abs(peak.m)).toBeLessThan(200 * (100 * 200 ** 3 / 12) * 1e-4)
  })

  it('bending about y uses z', async () => {
    const bars = [singleFiber(1, 0, 50, 10), singleFiber(1, 0, -50, 10)]
    const { points } = await runSectionPreview(bars, mats(elastic), { mode: 'moment', axis: 'y', axial: 0, protocol: [1e-4] }, { wasm })
    expect(points[0].m).toBeCloseTo(200 * 2 * 10 * 50 ** 2 * 1e-4, 6)
  })

  it('reports a missing material', async () => {
    await expect(runSectionPreview(rect, new Map(), { mode: 'moment', axis: 'z', axial: 0, protocol: [0, 1e-5] }, { wasm })).rejects.toThrow(/material/)
  })
})

describe('runSectionPreview failures', () => {
  it('reports an axial load beyond the squash load', async () => {
    const steel: MaterialEntity = { id: 2, kind: 'uniaxial', matType: 'ElasticPP', args: { e: 200, epsyP: 0.002 } }
    const { points, error } = await runSectionPreview([rectPatch(2, -100, -50, 100, 50, 40, 1)], new Map([[2, steel]]), { mode: 'moment', axis: 'z', axial: -1e6, protocol: [0, 1e-5] }, { wasm })
    expect(points).toEqual([])
    expect(error).toMatch(/axial load/)
  })

  it('names the target it failed to reach', async () => {
    const conc: MaterialEntity = { id: 3, kind: 'uniaxial', matType: 'Concrete01', args: { fpc: -30, epsc0: -0.002, fpcu: 0, epsU: -0.004 } }
    const protocol = [0, 0.001, 0.002, 0.003]
    const { points, failure } = await runSectionPreview([rectPatch(3, -100, -50, 100, 50, 10, 1)], new Map([[3, conc]]), { mode: 'axial', axis: 'z', axial: 0, protocol }, { wasm })
    expect(failure).toMatchObject({ phase: 'protocol', index: points.length, target: protocol[points.length] })
  })
})
