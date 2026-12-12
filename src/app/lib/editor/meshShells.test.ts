import { describe, expect, it } from 'vitest'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import type { ModelWrite } from '@/app/lib/modelWrite'
import type { Model } from '@/app/types/model'
import { meshShells, type MeshOptions } from './meshShells'

type XYZ = [number, number, number]
const opts = (o: Partial<MeshOptions>): MeshOptions => ({ mode: 'divide', n: 2, size: 1, shape: 'quad', connect: false, ...o })

/** Nodes at `pts` (ids from 1), one section, shells over the given node lists, and a pressure on shell 1. */
function model(pts: XYZ[], shells: number[][], extra: ModelWrite[] = []): Model {
  return modelFromWrites(3, 6, [
    ...pts.map((coords, i): ModelWrite => ({ kind: 'node', entity: { id: i + 1, coords } })),
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 1, eMod: 3e4, nu: 0.2, h: 0.2, rho: 0 }, children: [] } },
    ...shells.map((nodes, i): ModelWrite => ({ kind: 'element', entity: { id: i + 1, eleType: nodes.length === 4 ? 'ShellMITC4' : 'ShellDKGT', nodes, args: { secTag: 1 } } })),
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1, fact: 1 }, children: [] } },
    { kind: 'patternChild', patternId: 1, child: { kind: 'eleLoad', args: { eleTags: [1], loadType: 'Shell pressure', pressure: 2 } } },
    ...extra,
  ])
}

const xyz = (m: Model, id: number): XYZ => m.nodes.get(id)!.coords as XYZ
/** Signed area (z component of the normal) of a shell, so winding is checked along with size. */
const area = (m: Model, id: number) => {
  const p = m.elements.get(id)!.nodes.map((n) => xyz(m, n))
  let a = 0
  for (let k = 0; k < p.length; k++) { const q = p[(k + 1) % p.length]; a += p[k][0] * q[1] - q[0] * p[k][1] }
  return a / 2
}
const shells = (m: Model, type?: string) => [...m.elements.values()].filter((e) => (type ? e.eleType === type : /^Shell/.test(e.eleType)))
const nodesOnLine = (m: Model, x: number) => [...m.nodes.values()].filter((n) => Math.abs(n.coords[0] - x) < 1e-9).length

describe('mesh shells', () => {
  it('divides a quad n × n, keeping its id, winding and section, and moving its pressure to the parts', () => {
    const m0 = model([[0, 0, 0], [4, 0, 0], [4, 2, 0], [0, 2, 0]], [[1, 2, 3, 4]])
    const r = meshShells(m0, [1], opts({ n: 2 }))
    expect(r.elements).toHaveLength(4)
    expect(r.elements[0]).toBe(1)
    expect(r.model.nodes.size).toBe(9)
    for (const id of r.elements) { expect(area(r.model, id)).toBeCloseTo(2, 12); expect(r.model.elements.get(id)!.args.secTag).toBe(1) }
    expect([...r.model.patterns.get(1)!.children[0].args.eleTags as number[]].sort()).toEqual([...r.elements].sort())
  })

  it('meshes to a target size, as triangles split along the shorter diagonal', () => {
    const m0 = model([[0, 0, 0], [4, 0, 0], [4, 2, 0], [0, 2, 0]], [[1, 2, 3, 4]])
    expect(meshShells(m0, [1], opts({ mode: 'size', size: 1 })).elements).toHaveLength(8)
    const r = meshShells(m0, [1], opts({ mode: 'size', size: 1, shape: 'tri' }))
    expect(shells(r.model, 'ASDShellT3')).toHaveLength(16)
    expect(shells(meshShells(m0, [1], opts({ mode: 'size', size: 1, shape: 'tri', triElement: 'ShellDKGT' })).model, 'ShellDKGT')).toHaveLength(16)
    expect(shells(r.model, 'ShellMITC4')).toHaveLength(0)
    expect(r.elements.reduce((s, id) => s + area(r.model, id), 0)).toBeCloseTo(8, 12)
    for (const id of r.elements) expect(area(r.model, id)).toBeGreaterThan(0)
  })

  it('splits a triangle into three quads, or their triangles', () => {
    const m0 = model([[0, 0, 0], [3, 0, 0], [0, 3, 0]], [[1, 2, 3]])
    const q = meshShells(m0, [1], opts({ n: 2 }))
    expect(shells(q.model, 'ShellMITC4')).toHaveLength(3)
    const t = meshShells(m0, [1], opts({ n: 4, shape: 'tri' }))
    expect(shells(t.model, 'ASDShellT3')).toHaveLength(3 * 4 * 2)
    expect(t.elements.reduce((s, id) => s + area(t.model, id), 0)).toBeCloseTo(4.5, 12)
  })

  it('keeps neighbours conforming: the larger division count wins across a shared edge', () => {
    // A is 4 × 2; B a trapezoid whose far side is 3 long, so it wants 5 divisions up the shared edge where A wants 3.
    const m0 = model([[0, 0, 0], [4, 0, 0], [4, 2, 0], [0, 2, 0], [5, 0, 0], [5, 3, 0]], [[1, 2, 3, 4], [2, 5, 6, 3]])
    const r = meshShells(m0, [1, 2], opts({ mode: 'size', size: 0.7 }))
    expect(r.hanging).toBe(0)
    expect(nodesOnLine(r.model, 0)).toBe(6)
    expect(nodesOnLine(r.model, 4)).toBe(6)
  })

  it('carries a neighbour\'s node on part of an edge across the patch (T-junctions)', () => {
    const m0 = model([[0, 0, 0], [4, 0, 0], [4, 2, 0], [0, 2, 0], [6, 0, 0], [6, 1, 0], [4, 1, 0], [6, 2, 0]], [[1, 2, 3, 4], [2, 5, 6, 7], [7, 6, 8, 3]])
    const r = meshShells(m0, [1, 2, 3], opts({ n: 1 }))
    expect(r.hanging).toBe(0)
    expect(r.elements).toHaveLength(4)
  })

  it('reports hanging nodes on an unselected neighbour', () => {
    const m0 = model([[0, 0, 0], [4, 0, 0], [4, 2, 0], [0, 2, 0], [6, 0, 0], [6, 2, 0]], [[1, 2, 3, 4], [2, 5, 6, 3]])
    expect(meshShells(m0, [1], opts({ n: 2 })).hanging).toBe(1)
  })

  it('connects: nodes where a column pierces and a beam lies in the slab, and splits those members there', () => {
    const extra: ModelWrite[] = [
      { kind: 'node', entity: { id: 5, coords: [1.3, 2.2, -3] } }, { kind: 'node', entity: { id: 6, coords: [1.3, 2.2, 3] } },
      { kind: 'node', entity: { id: 7, coords: [0, 3, 0] } }, { kind: 'node', entity: { id: 8, coords: [4, 3, 0] } },
      { kind: 'element', entity: { id: 10, eleType: 'Truss', nodes: [5, 6], args: { A: 1, matTag: 1 } } },
      { kind: 'element', entity: { id: 11, eleType: 'Truss', nodes: [7, 8], args: { A: 1, matTag: 1 } } },
    ]
    const m0 = model([[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]], [[1, 2, 3, 4]], extra)
    const off = meshShells(m0, [1], opts({ n: 2 }))
    expect(off.splitMembers).toBe(0)
    expect(off.elements).toHaveLength(4)
    const r = meshShells(m0, [1], opts({ n: 2, connect: true }))
    // u at 0, 0.325, 0.5, 1 and v at 0, 0.5, 0.55, 0.75, 1.
    expect(r.elements).toHaveLength(3 * 4)
    expect(r.splitMembers).toBe(2)
    const trusses = [...r.model.elements.values()].filter((e) => e.eleType === 'Truss')
    expect(trusses).toHaveLength(2 + 3)
    expect(trusses.some((e) => e.nodes.some((n) => { const p = xyz(r.model, n); return Math.abs(p[0] - 1.3) < 1e-9 && Math.abs(p[1] - 2.2) < 1e-9 && Math.abs(p[2]) < 1e-9 }))).toBe(true)
  })
})
