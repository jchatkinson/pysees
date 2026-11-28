import { describe, expect, it } from 'vitest'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { Model } from '@/app/types/model'
import { hoverTable } from './resultHover'

describe('result hover tooltip', () => {
  it('pairs a beam\'s i and j ends by quantity and leaves out round-off rows', () => {
    const labels = ['Ni', 'Vyi', 'Vzi', 'Ti', 'Myi', 'Mzi', 'Nj', 'Vyj', 'Vzj', 'Tj', 'Myj', 'Mzj']
    const values = [0, -1e-31, 8000, 0, -3e-12, -2.6e-29, 0, 1e-31, -8000, 0, -1.2e7, -1e-28]
    const layout = { columns: { force: new Map([[8, { offset: 1, labels }]]), studWall: new Map() } } as unknown as RunLayout
    const model = { nodes: new Map(), elements: new Map([[8, { id: 8, eleType: 'ElasticBeamColumn', nodes: [1, 2], args: {} }]]) } as unknown as Model
    const t = hoverTable(model, layout, Float64Array.from([0, ...values]), 8, [0, 0, 0], (_, v) => String(v / 1000), (cat) => (cat === 'moment' ? 'kN·m' : 'kN'))!
    expect(t.title).toBe('ElasticBeamColumn 8')
    expect(t.sections[0].rows).toEqual([['Vz', '8', '-8', 'kN'], ['My', '0', '-12000', 'kN·m']])
    expect(t.sections[0].note).toBe('N, Vy, T, Mz zero')
  })
})
