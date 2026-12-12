import { describe, expect, it } from 'vitest'
import type { ModelWrite } from '@/app/lib/modelWrite'
import type { Model } from '@/app/types/model'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { explodeAreas, mergeIntoArea } from './areaEdit'
import { withAutoMesh } from './autoMesh'
import { areaLoops } from './areas'

/** A 4 × 3 grid of 1 × 1 ShellMITC4s at z = 0 (ids 1..12, row by row), with `skip` cells left out, and a pressure on `loaded`. */
function grid(skip: number[] = [], loaded?: number[]): Model {
  const writes: ModelWrite[] = [{ kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: 1, nu: 0.2, h: 0.2, rho: 0 }, children: [] } }]
  const id = (i: number, j: number) => j * 5 + i + 1
  for (let j = 0; j <= 3; j++) for (let i = 0; i <= 4; i++) writes.push({ kind: 'node', entity: { id: id(i, j), coords: [i, j, 0] } })
  const cells: number[] = []
  for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
    const e = j * 4 + i + 1
    if (skip.includes(e)) continue
    cells.push(e)
    writes.push({ kind: 'element', entity: { id: e, eleType: 'ShellMITC4', nodes: [id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)], args: { secTag: 1 } } })
  }
  writes.push({ kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [{ kind: 'eleLoad', args: { eleTags: loaded ?? cells, loadType: 'Shell pressure', pressure: -3 } }] } })
  return modelFromWrites(3, 6, writes)
}
const all = Array.from({ length: 12 }, (_, i) => i + 1)

describe('merge into area', () => {
  it('keeps hand-drawn ShellDKGT triangles as ShellDKGT; ASDShellT3 ones take the default', () => {
    const tris = (eleType: string) => {
      const writes: ModelWrite[] = [{ kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: 1, nu: 0.2, h: 0.2, rho: 0 }, children: [] } }]
      ;[[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]].forEach((coords, i) => writes.push({ kind: 'node', entity: { id: i + 1, coords } }))
      writes.push({ kind: 'element', entity: { id: 1, eleType, nodes: [1, 2, 3], args: { secTag: 1 } } }, { kind: 'element', entity: { id: 2, eleType, nodes: [1, 3, 4], args: { secTag: 1 } } })
      const r = mergeIntoArea(modelFromWrites(3, 6, writes), [1, 2])
      if ('error' in r) throw new Error(r.error)
      return r.model.elements.get(r.id)!.args
    }
    expect(tris('ShellDKGT')).toMatchObject({ shellType: 'tri', triElement: 'ShellDKGT' })
    expect(tris('ASDShellT3')).toMatchObject({ shellType: 'tri' })
    expect(tris('ASDShellT3').triElement).toBeUndefined()
  })

  it('turns a hand mesh into one area through its corners, with its load, and meshes back the same', () => {
    const r = mergeIntoArea(grid(), all)
    if ('error' in r) throw new Error(r.error)
    const area = r.model.elements.get(r.id)!
    expect(r.id).toBe(1)
    expect(area.eleType).toBe('area')
    expect(area.nodes.map((n) => r.model.nodes.get(n)!.coords)).toEqual([[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]])
    expect(area.args).toMatchObject({ secTag: 1, meshSize: 1, shellType: 'quad' })
    expect(r.model.elements.size).toBe(1)
    expect(r.model.nodes.size).toBe(4)
    expect(r.model.patterns.get(1)!.children[0].args.eleTags).toEqual([1])
    expect([...withAutoMesh(r.model).model.elements.values()].filter((e) => e.eleType === 'ShellMITC4')).toHaveLength(12)
  })

  it('keeps a hole as an opening', () => {
    const r = mergeIntoArea(grid([6]), all.filter((e) => e !== 6))
    if ('error' in r) throw new Error(r.error)
    const loops = areaLoops(r.model.elements.get(r.id)!)
    expect(loops).toHaveLength(2)
    expect(loops[1].map((n) => r.model.nodes.get(n)!.coords).sort()).toEqual([[1, 1, 0], [1, 2, 0], [2, 1, 0], [2, 2, 0]].sort())
  })

  it('refuses a load on only some of the shells, and shells that are not one region', () => {
    expect(mergeIntoArea(grid([], [1, 2]), all)).toEqual({ error: expect.stringMatching(/only some/) })
    expect(mergeIntoArea(grid(), [1, 3])).toEqual({ error: expect.stringMatching(/one region/) })
  })
})

describe('explode to shells', () => {
  it('turns an area into its shells for good, splitting the members it meets, keeping its load', () => {
    const writes: ModelWrite[] = [
      { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: 1, nu: 0.2, h: 0.2, rho: 0 }, children: [] } },
      ...([[0, 0], [4, 0], [4, 3], [0, 3], [0, 1], [4, 1]] as const).map(([x, y], i): ModelWrite => ({ kind: 'node', entity: { id: i + 1, coords: [x, y, 0] } })),
      { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { transfTag: 1, vecxz: [0, 0, 1] } } },
      { kind: 'element', entity: { id: 1, eleType: 'area', nodes: [1, 2, 3, 4], args: { secTag: 1, meshSize: 1 } } },
      { kind: 'element', entity: { id: 2, eleType: 'ElasticBeamColumn', nodes: [5, 6], args: { A: 1, E: 1, G: 1, J: 1, Iy: 1, Iz: 1, transfTag: 1 } } },
      { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [{ kind: 'eleLoad', args: { eleTags: [1], loadType: 'Shell pressure', pressure: -3 } }] } },
    ]
    const r = explodeAreas(modelFromWrites(3, 6, writes), [1])
    expect(r.elements).toHaveLength(12)
    expect([...r.model.elements.values()].some((e) => e.eleType === 'area' || e.args.meshOf !== undefined)).toBe(false)
    expect([...r.model.elements.values()].filter((e) => e.eleType === 'ElasticBeamColumn')).toHaveLength(4)
    expect(r.model.patterns.get(1)!.children[0].args.eleTags).toEqual(r.elements)
  })
})
