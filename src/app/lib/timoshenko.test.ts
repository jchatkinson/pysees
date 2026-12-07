import { describe, expect, it } from 'vitest'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { exportScript } from '@/app/lib/exportScript'
import { importScript } from '@/app/lib/scriptImport'
import { beamDeflection } from '@/app/lib/memberDetail'
import type { ModelWrite } from '@/app/lib/modelWrite'

const TIM = 'ElasticTimoshenkoBeamColumn'
const gravity = { type: 'ANALYSIS_BLOCK' as const, blockId: 'run-gravity-analysis', params: {} }
function cantilever(ndm: 2 | 3, args: Record<string, unknown>, transfType = 'Linear', dI?: number[]) {
  const w: ModelWrite[] = [
    { kind: 'node', entity: { id: 1, coords: ndm === 2 ? [0, 0] : [0, 0, 0] } }, { kind: 'node', entity: { id: 2, coords: ndm === 2 ? [2, 0] : [2, 0, 0] } },
    { kind: 'fix', entity: { nodeId: 1, dofs: ndm === 2 ? [1, 2, 3] : [1, 2, 3, 4, 5, 6] } },
    { kind: 'geomTransf', entity: { id: 1, transfType, args: { type: transfType, transfTag: 1, ...(ndm === 3 ? { vecxz: [0, 0, 1] } : {}), ...(dI ? { dI, dJ: dI.map(() => 0) } : {}) } } },
    { kind: 'element', entity: { id: 1, eleType: TIM, nodes: [1, 2], args: { E: 200e6, G: 80e6, A: 0.01, Iz: 1e-4, Avy: 0.005, transfTag: 1, ...(ndm === 3 ? { J: 2e-4, Iy: 5e-5, Avz: 0.004 } : {}), ...args } } },
  ]
  return modelFromWrites(ndm, ndm === 2 ? 3 : 6, w)
}
const errors = (m: ReturnType<typeof cantilever>) => compileInputV1(m, { commands: [gravity], cursor: 0 }).diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)

describe('ElasticTimoshenkoBeam', () => {
  it('compiles to an elastic beam-column row with a shear row: G in 2D, Avz in 3D, -geomNonlinear', () => {
    const c2 = compileInputV1(cantilever(2, {}), { commands: [gravity], cursor: 0 }).input!
    expect(c2.elasticBeamColumns2d!.shear).toEqual([{ row: 0, avy: 0.005, g: 80e6 }])
    const c3 = compileInputV1(cantilever(3, { geomNonlinear: true }), { commands: [gravity], cursor: 0 }).input!
    expect(c3.elasticBeamColumns3d!.shear).toEqual([{ row: 0, avy: 0.005, avz: 0.004, geomNonlinear: true }])
    expect(c3.elasticBeamColumns3d!.g).toEqual([80e6])
  })

  it('refuses joint offsets, a consistent mass and missing shear areas; warns that PDelta geometry is ignored', () => {
    expect(errors(cantilever(2, {}, 'Linear', [0.1, 0]))[0]).toMatch(/joint offsets/)
    expect(errors(cantilever(2, { cMass: true }))[0]).toMatch(/-cMass/)
    expect(errors(cantilever(3, { Avz: 0 }))[0]).toMatch(/Avy and Avz/)
    const d = compileInputV1(cantilever(2, {}, 'PDelta'), { commands: [gravity], cursor: 0 })
    expect(d.diagnostics.map((x) => x.message)).toContainEqual(expect.stringMatching(/ignores PDelta geometry/))
    expect(d.input!.elasticBeamColumns2d!.transform).toEqual(['linear'])
  })

  it('exports as OpenSees ElasticTimoshenkoBeam (3D order E G A J Iy Iz Avy Avz) and reads back', () => {
    const m = cantilever(3, { geomNonlinear: true, mass: 3 })
    const py = exportScript(m, { commands: [], cursor: -1 })
    expect(py).toContain("ops.element('ElasticTimoshenkoBeam', 1, 1, 2, 200000000, 80000000, 0.01, 0.0002, 0.00005, 0.0001, 0.005, 0.004, 1, '-mass', 3, '-geomNonlinear')")
    const back = importScript(py, 'model.py').model.elements.get(1)!
    expect(back).toMatchObject({ eleType: TIM, args: { Iy: 5e-5, Iz: 1e-4, Avz: 0.004, mass: 3, geomNonlinear: true } })
  })

  it('member detail: a cantilever under tip shear deflects P x² (3L − x) / 6EI + P x / GAv between its ends', () => {
    const [L, P, EI, GAv] = [2, -10, 2e4, 4e5]
    const v2 = P * L ** 3 / (3 * EI) + P * L / GAv, t2 = P * L * L / (2 * EI)
    for (const x of [0.3, 1, 1.7]) expect(beamDeflection(L, 0, 0, v2, t2, 0, EI, GAv, x)).toBeCloseTo(P * x * x * (3 * L - x) / (6 * EI) + P * x / GAv, 12)
    // A fixed-fixed member under w: w x²(L − x)² / 24EI + w x (L − x) / 2GAv.
    expect(beamDeflection(L, 0, 0, 0, 0, -3, EI, GAv, 0.5)).toBeCloseTo(-3 * 0.25 * 2.25 / (24 * EI) - 3 * 0.5 * 1.5 / (2 * GAv), 14)
    expect(beamDeflection(L, 0, 0, 1, 0, 0, EI, Infinity, 1)).toBeCloseTo(0.5) // Euler-Bernoulli: the Hermite cubic
  })
})
