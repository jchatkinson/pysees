import { describe, expect, it } from 'vitest'
import type { WallPier } from './wallPiers'
import { wallDiagram, wallPeak, wallReference, wallValues } from './wallDiagrams'
import { emptyModel } from '@/app/types/model'
import { applyModelWrites } from '@/app/lib/modelWrite'
import { withAnalysisModel } from './analysisModel'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { meshEdges } from '@/app/components/r3f/meshEdges'

// A 3 m wall whose edges' centroids are over (2, 0): axes 1, 2, 3 = Z, X, Y.
const edge = (z: number) => ({ z, point: [2, 0, z] as [number, number, number], corners: [] })
const pier = (z: number): WallPier => ({ key: `w${z}`, name: 'W', areas: [1], bottom: edge(z), top: edge(z + 3), axes: [[0, 0, 1], [1, 0, 0], [0, 1, 0]] })
const colors = { positive: [1, 0, 0], negative: [0, 0, 1] }
const at = (a: Float32Array, k: number) => Array.from(a.subarray(3 * k, 3 * k + 3))

describe('wall diagrams', () => {
  // A cantilever's P, V2, V3, T, M2, M3 at its base and top, pushed 10 along the wall and 2 across it.
  const values = [-60, 10, 2, 0, -6, 30, -60, 10, 2, 0, 0, 0]

  it('draw a force up the centreline: P, V2 and M3 in the wall\'s plane, V3 and M2 out of it, moments on the tension side', () => {
    const draw = (type: Parameters<typeof wallDiagram>[2]) => wallDiagram([pier(0)], values, type, 0.1, colors)
    // Lines: the centreline, base end, the curve, top end.
    const tips = (type: Parameters<typeof wallDiagram>[2]) => { const { lines } = draw(type); return [at(lines, 3), at(lines, 6)].map((p) => p.map((v) => +v.toFixed(5))) }
    expect(tips('axial')).toEqual([[-4, 0, 0], [-4, 0, 3]])
    expect(tips('shear')).toEqual([[3, 0, 0], [3, 0, 3]])
    expect(tips('shearZ')).toEqual([[2, 0.2, 0], [2, 0.2, 3]])
    // The push toward +X stretches the −X side of the base, and the one toward +Y its −Y side.
    expect(tips('moment')).toEqual([[-1, 0, 0], [2, 0, 3]])
    expect(tips('momentY')).toEqual([[2, -0.6, 0], [2, 0, 3]])
    expect(draw('axial').labels).toHaveLength(1) // one value along it
    expect(draw('moment').labels.map((l) => l.value)).toEqual([30, 0])
    expect(Array.from(draw('axial').color.subarray(0, 3))).toEqual(colors.negative)
  })

  it('change colour where the force changes sign, and leave out walls the view hides', () => {
    const v = [...values]; v[11] = -10 // M3 from 30 to −10: zero at three quarters of the height
    const d = wallDiagram([pier(0), pier(3)], [...v, ...values], 'moment', 0.1, colors, (p) => p.bottom.z === 0)
    expect(d.count).toBe(1)
    expect(at(d.fill, 2).map((x) => +x.toFixed(5))).toEqual([2, 0, 2.25])
    expect([at(d.color, 0), at(d.color, 5)]).toEqual([colors.positive, colors.negative])
  })

  it('take one scale from the largest value, round-off aside', () => {
    expect(wallPeak('moment', values)).toBe(30)
    expect(wallPeak('shearZ', [-60, 10, 1e-6, 0, 0, 0, -60, 10, 1e-6, 0, 0, 0])).toBe(0)
    expect(wallValues('axial', values)).toEqual([[-60, -60]])
    expect(wallReference([pier(0)], 1000)).toBeCloseTo(1.8)
    expect(wallReference([pier(0)], 10)).toBeCloseTo(0.5)
  })
})

it('a meshed wall\'s outline and the mesh inside it are told apart', () => {
  // Two 4 × 3 walls end to end, one metre shells: each keeps its own outline.
  const xy = [0, 4, 8], model = applyModelWrites({ ...emptyModel(), config: { ndm: 3, ndf: 6 } }, [
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: 1, nu: 0.2, h: 0.2, rho: 0 }, children: [] } },
    ...xy.flatMap((x, i) => [{ kind: 'node' as const, entity: { id: i + 1, coords: [x, 0, 0] } }, { kind: 'node' as const, entity: { id: i + 11, coords: [x, 0, 3] } }]),
    ...[0, 1].map((i) => ({ kind: 'element' as const, entity: { id: 101 + i, eleType: 'area', nodes: [i + 1, i + 2, i + 12, i + 11], args: { secTag: 1, meshSize: 1 } } })),
  ])
  const m = withAnalysisModel(model).model, index = buildSceneIndex(m.nodes, m.elements, m.geomTransfs, 3), { outline, mesh } = meshEdges(index)
  expect(mesh).toHaveLength(2 * (3 * 3 + 2 * 4))
  expect(outline).toHaveLength(2 * 14 - 3) // the edge they share is drawn once
  expect(new Set([...outline, ...mesh]).size).toBe(index.segmentCount)
  // Before the run the objects themselves are all outline.
  const before = meshEdges(buildSceneIndex(model.nodes, model.elements, model.geomTransfs, 3))
  expect(before.mesh).toHaveLength(0)
})
