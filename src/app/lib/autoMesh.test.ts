import { describe, expect, it } from 'vitest'
import type { ModelWrite } from '@/app/lib/modelWrite'
import type { Model } from '@/app/types/model'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { withAutoMesh } from './autoMesh'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { compareRuns } from '@/app/lib/commands/comparison'
import { opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'
import { exportScript } from '@/app/lib/exportScript'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import { newell, len, v3, type AreaArgs } from './areas'

type XYZ = [number, number, number]
/** A 3D model: one plate section (1), nodes at `pts`, areas over node loops, and extra writes. */
function build(pts: XYZ[], areas: { id: number; nodes: number[]; args?: Partial<AreaArgs> }[], more: ModelWrite[] = []): Model {
  const writes: ModelWrite[] = [{ kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: 30e3, nu: 0.2, h: 0.2, rho: 0 }, children: [] } }]
  pts.forEach((p, i) => writes.push({ kind: 'node', entity: { id: i + 1, coords: p } }))
  for (const a of areas) writes.push({ kind: 'element', entity: { id: a.id, eleType: 'area', nodes: a.nodes, args: { secTag: 1, meshSize: 1, ...a.args } } })
  return modelFromWrites(3, 6, [...writes, ...more])
}
const shells = (m: Model) => [...m.elements.values()].filter((e) => e.eleType === 'ShellMITC4' || e.eleType === 'ShellDKGT' || e.eleType === 'ASDShellT3')
const areaOfShells = (m: Model) => shells(m).reduce((s, e) => s + len(newell(e.nodes.map((n) => v3(m.nodes.get(n)!.coords)))) / 2, 0)
/** Nodes lying inside an edge of a shell that doesn't use them (non-conforming mesh). */
function hanging(m: Model): number {
  let n = 0
  const all = [...new Set(shells(m).flatMap((e) => e.nodes))].map((id) => ({ id, p: v3(m.nodes.get(id)!.coords) }))
  for (const e of shells(m)) {
    const c = e.nodes.map((id) => v3(m.nodes.get(id)!.coords))
    c.forEach((a, k) => {
      const b = c[(k + 1) % c.length], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2
      for (const { id, p } of all) {
        if (e.nodes.includes(id)) continue
        const t = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / L2
        if (t > 1e-6 && t < 1 - 1e-6 && Math.hypot(a[0] + t * d[0] - p[0], a[1] + t * d[1] - p[1], a[2] + t * d[2] - p[2]) < 1e-6) n++
      }
    })
  }
  return n
}

describe('mesh at compile', () => {
  it('meshes a rectangle into a regular grid of quads, keeping the id, winding and section', () => {
    const m = build([[0, 0, 3], [4, 0, 3], [4, 3, 3], [0, 3, 3]], [{ id: 10, nodes: [1, 2, 3, 4] }])
    const r = withAutoMesh(m)
    expect(r.problems).toEqual([])
    const s = shells(r.model)
    expect(s).toHaveLength(12)
    expect(s.every((e) => e.eleType === 'ShellMITC4' && e.args.secTag === 1 && e.args.meshOf === 10)).toBe(true)
    expect(r.model.elements.get(10)?.eleType).toBe('ShellMITC4')
    expect(r.model.elements.has(10) && ![...r.model.elements.values()].some((e) => e.eleType === 'area')).toBe(true)
    expect(areaOfShells(r.model)).toBeCloseTo(12, 9)
    // Winding follows the area's: normals along +Z.
    for (const e of s) expect(newell(e.nodes.map((n) => v3(r.model.nodes.get(n)!.coords)))[2]).toBeGreaterThan(0)
    expect(r.model.nodes.size).toBe(20)
    expect(m.elements.get(10)?.eleType).toBe('area')
  })

  it('divides each gap evenly under the mesh size', () => {
    const r = withAutoMesh(build([[0, 0, 0], [5, 0, 0], [5, 2, 0], [0, 2, 0]], [{ id: 10, nodes: [1, 2, 3, 4], args: { meshSize: 2 } }]))
    // 5 / 2 → 3 parts, 2 / 2 → 1 part.
    expect(shells(r.model)).toHaveLength(3)
  })

  it('reverses the shells of a clockwise outline and meshes a wall in its own plane', () => {
    const r = withAutoMesh(build([[0, 0, 0], [0, 0, 3], [4, 0, 3], [4, 0, 0]], [{ id: 10, nodes: [1, 2, 3, 4] }]))
    expect(shells(r.model)).toHaveLength(12)
    for (const e of shells(r.model)) expect(newell(e.nodes.map((n) => v3(r.model.nodes.get(n)!.coords)))[1]).toBeGreaterThan(0)
  })

  it('meshes an L-shape, a skew edge and an opening without slivers or hanging nodes, preserving the area', () => {
    const L = withAutoMesh(build([[0, 0, 0], [4, 0, 0], [4, 2, 0], [2, 2, 0], [2, 4, 0], [0, 4, 0]], [{ id: 10, nodes: [1, 2, 3, 4, 5, 6] }]))
    expect(shells(L.model)).toHaveLength(12)
    expect(areaOfShells(L.model)).toBeCloseTo(12, 9)

    const skew = withAutoMesh(build([[0, 0, 0], [4, 0, 0], [3, 3, 0], [0, 3, 0]], [{ id: 10, nodes: [1, 2, 3, 4] }]))
    expect(areaOfShells(skew.model)).toBeCloseTo(10.5, 9)
    expect(hanging(skew.model)).toBe(0)
    expect(shells(skew.model).some((e) => e.eleType === 'ASDShellT3')).toBe(true)

    const holed = withAutoMesh(build([[0, 0, 0], [6, 0, 0], [6, 6, 0], [0, 6, 0], [2, 2, 0], [4, 2, 0], [4, 4, 0], [2, 4, 0]], [{ id: 10, nodes: [1, 2, 3, 4, 5, 6, 7, 8], args: { openings: [4] } }]))
    expect(holed.problems).toEqual([])
    expect(areaOfShells(holed.model)).toBeCloseTo(32, 9)
    expect(shells(holed.model)).toHaveLength(32)
    expect(hanging(holed.model)).toBe(0)
  })

  it('makes only triangles in tri mode', () => {
    const r = withAutoMesh(build([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]], [{ id: 10, nodes: [1, 2, 3, 4], args: { shellType: 'tri' } }]))
    expect(shells(r.model).map((e) => e.eleType)).toEqual(Array(8).fill('ASDShellT3'))
    expect(areaOfShells(r.model)).toBeCloseTo(4, 9)
  })

  it('conforms coplanar areas along their shared edge, whatever their sizes', () => {
    const r = withAutoMesh(build([[0, 0, 0], [3, 0, 0], [3, 2, 0], [0, 2, 0], [7, 0, 0], [7, 2, 0]], [{ id: 10, nodes: [1, 2, 3, 4], args: { meshSize: 1 } }, { id: 11, nodes: [2, 5, 6, 3], args: { meshSize: 0.7 } }]))
    expect(hanging(r.model)).toBe(0)
    expect(areaOfShells(r.model)).toBeCloseTo(14, 9)
  })

  it('splits beams lying in the slab and columns through it at the mesh nodes, and puts nodes where they meet it', () => {
    const more: ModelWrite[] = [
      { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { transfTag: 1, vecxz: [0, 0, 1] } } },
      { kind: 'node', entity: { id: 20, coords: [0, 1.5, 0] } }, { kind: 'node', entity: { id: 21, coords: [4, 1.5, 0] } },
      { kind: 'node', entity: { id: 22, coords: [1.3, 1.3, -3] } }, { kind: 'node', entity: { id: 23, coords: [1.3, 1.3, 3] } },
      { kind: 'element', entity: { id: 30, eleType: 'ElasticBeamColumn', nodes: [20, 21], args: { A: 1, E: 1, G: 1, J: 1, Iy: 1, Iz: 1, transfTag: 1 } } },
      { kind: 'element', entity: { id: 31, eleType: 'ElasticBeamColumn', nodes: [22, 23], args: { A: 1, E: 1, G: 1, J: 1, Iy: 1, Iz: 1, transfTag: 1 } } },
      { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { tsTag: 1 }, children: [{ kind: 'eleLoad', args: { eleTags: [30], wy: -1, wz: 0 } }, { kind: 'eleLoad', args: { eleTags: [10], loadType: 'Shell pressure', pressure: 2 } }] } },
    ]
    const r = withAutoMesh(build([[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]], [{ id: 10, nodes: [1, 2, 3, 4] }], more))
    expect(r.problems).toEqual([])
    const beam = r.pieces.get(30)!, column = r.pieces.get(31)!
    // u lines 0, 1.3 (the column) and 4, divided under 1: 0, 0.65, 1.3, 2.2, 3.1, 4.
    expect(beam).toHaveLength(5)
    expect(beam[0]).toBe(30)
    expect(column).toHaveLength(2)
    expect(r.model.elements.get(column[1])!.args.meshOf).toBe(31)
    // The column's node at the slab is a corner of the mesh.
    const mid = r.model.elements.get(31)!.nodes[1]
    expect(r.model.nodes.get(mid)!.coords).toEqual([1.3, 1.3, 0])
    expect(shells(r.model).some((e) => e.nodes.includes(mid))).toBe(true)
    expect(hanging(r.model)).toBe(0)
    const loads = r.model.patterns.get(1)!.children
    expect(loads[0].args.eleTags).toEqual(beam)
    expect((loads[1].args.eleTags as number[]).length).toBe(shells(r.model).length)
  })

  it('conforms a slab and the wall under it along their shared edge', () => {
    // Slab 0..4 × 0..3 at z = 3, size 1; wall along y = 0 from x = 0 to 4, z 0..3, size 0.7 (its own divisions).
    const r = withAutoMesh(build([[0, 0, 3], [4, 0, 3], [4, 3, 3], [0, 3, 3], [0, 0, 0], [4, 0, 0]], [{ id: 10, nodes: [1, 2, 3, 4], args: { meshSize: 1 } }, { id: 11, nodes: [5, 6, 2, 1], args: { meshSize: 0.7 } }]))
    expect(r.problems).toEqual([])
    expect(hanging(r.model)).toBe(0)
    expect(areaOfShells(r.model)).toBeCloseTo(24, 9)
  })

  it('conforms a skew wall standing in a slab and a wall passing through one', () => {
    // A wall along the slab's diagonal, standing on the ground and carrying it (its top edge inside the slab).
    const skew = withAutoMesh(build([[0, 0, 3], [4, 0, 3], [4, 4, 3], [0, 4, 3], [0, 0, 0], [4, 4, 0]], [{ id: 10, nodes: [1, 2, 3, 4] }, { id: 11, nodes: [5, 6, 3, 1], args: { meshSize: 0.8 } }]))
    expect(skew.problems).toEqual([])
    expect(hanging(skew.model)).toBe(0)
    expect(areaOfShells(skew.model)).toBeCloseTo(16 + 3 * Math.hypot(4, 4), 9)
    // A wall at y = 1.7 rising through a slab at z = 3 (from z = 0 to 5).
    const through = withAutoMesh(build([[0, 0, 3], [4, 0, 3], [4, 3, 3], [0, 3, 3], [0, 1.7, 0], [4, 1.7, 0], [4, 1.7, 5], [0, 1.7, 5]], [{ id: 10, nodes: [1, 2, 3, 4] }, { id: 11, nodes: [5, 6, 7, 8] }]))
    expect(through.problems).toEqual([])
    expect(hanging(through.model)).toBe(0)
    expect(areaOfShells(through.model)).toBeCloseTo(12 + 20, 9)
  })

  it('warns about a hand-meshed shell its mesh leaves hanging', () => {
    const r = withAutoMesh(build([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0], [4, 0, 0], [4, 2, 0]], [{ id: 10, nodes: [1, 2, 3, 4], args: { meshSize: 0.5 } }], [{ kind: 'element', entity: { id: 11, eleType: 'ShellMITC4', nodes: [2, 5, 6, 3], args: { secTag: 1 } } }]))
    expect(r.problems.map((p) => p.message)).toEqual([expect.stringMatching(/Shell 11 meets an area's mesh with 3 nodes/)])
  })

  it('reports what it cannot mesh', () => {
    expect(withAutoMesh(build([[0, 0, 0], [1, 0, 0], [1, 1, 0.5], [0, 1, 0]], [{ id: 10, nodes: [1, 2, 3, 4] }])).problems[0].message).toMatch(/not planar/)
    expect(withAutoMesh(build([[0, 0, 0], [1, 0, 0], [1, 1, 0]], [{ id: 10, nodes: [1, 2, 3], args: { meshSize: 0 } }])).problems[0].message).toMatch(/mesh size/)
  })
})

describe('members meshed at compile', () => {
  const beam = (id: number, i: number, j: number, mesh?: Record<string, unknown>): ModelWrite => ({ kind: 'element', entity: { id, eleType: 'ElasticBeamColumn', nodes: [i, j], args: { A: 1, E: 1, G: 1, J: 1, Iy: 1, Iz: 1, transfTag: 1, ...(mesh ? { autoMesh: mesh } : {}) } } })
  const frame = (pts: XYZ[], more: ModelWrite[]) => build(pts, [], [{ kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { transfTag: 1, vecxz: [0, 0, 1] } } }, ...more])

  it('splits crossing auto-meshed members at a shared node, and at nodes lying on them', () => {
    const m = frame([[0, 0, 0], [4, 0, 0], [1, -1, 0], [1, 3, 0], [3, 0, 0]], [beam(1, 1, 2, { atIntersections: true }), beam(2, 3, 4, { atIntersections: true })])
    const r = withAutoMesh(m)
    expect(r.pieces.get(1)).toHaveLength(3) // at the crossing (1, 0) and at node 5 (3, 0)
    expect(r.pieces.get(2)).toHaveLength(2)
    const shared = r.model.elements.get(1)!.nodes[1]
    expect(r.model.nodes.get(shared)!.coords).toEqual([1, 0, 0])
    expect(r.model.elements.get(2)!.nodes[1]).toBe(shared)
    // A member without auto mesh is left whole even where an auto-meshed one crosses it.
    const one = withAutoMesh(frame([[0, 0, 0], [4, 0, 0], [1, -1, 0], [1, 3, 0]], [beam(1, 1, 2, { atIntersections: true }), beam(2, 3, 4)]))
    expect(one.pieces.size).toBe(0)
  })

  it('divides under a maximum length, and areas split the pieces further, all owned by the member', () => {
    const r = withAutoMesh(frame([[0, 0, 0], [5, 0, 0]], [beam(1, 1, 2, { maxLength: 2 })]))
    expect(r.pieces.get(1)).toHaveLength(3)
    expect([...r.model.elements.values()].filter((e) => e.args.meshOf === 1)).toHaveLength(2)
    // A beam along a slab's edge with max length 2.5 (pieces at 0, 2.5, 5), then split again by the slab's 1 m mesh.
    const slab = build([[0, 0, 0], [5, 0, 0], [5, 2, 0], [0, 2, 0]], [{ id: 10, nodes: [1, 2, 3, 4] }], [{ kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { transfTag: 1, vecxz: [0, 0, 1] } } }, beam(1, 1, 2, { maxLength: 2.5 })])
    const s = withAutoMesh(slab)
    expect(s.pieces.get(1)).toHaveLength(6)
    expect(s.pieces.get(1)!.every((id) => id === 1 || s.model.elements.get(id)!.args.meshOf === 1)).toBe(true)
    expect(hanging(s.model)).toBe(0)
  })
})

describe('an area slab in analysis', () => {
  const history: AnalysisHistory = { commands: [{ type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } }, { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 1 } }], cursor: 1 }
  const loads = (tags: number[]): ModelWrite[] => [
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1 } } },
    { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1 }, children: [{ kind: 'eleLoad', args: { eleTags: tags, loadType: 'Shell pressure', pressure: -2 } }] } },
    ...[1, 2, 3, 4].map((n): ModelWrite => ({ kind: 'fix', entity: { nodeId: n, dofs: [1, 2, 3, 4, 5, 6] } })),
  ]
  const area = build([[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]], [{ id: 1, nodes: [1, 2, 3, 4] }], loads([1]))
  // The same slab meshed by hand: nodes 1-4 at the corners, then the rest of the 5 × 4 grid; 12 quads.
  function byHand(): Model {
    const pts: XYZ[] = [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]]
    for (let j = 0; j <= 3; j++) for (let i = 0; i <= 4; i++) if (!pts.some((p) => p[0] === i && p[1] === j)) pts.push([i, j, 0])
    const id = (x: number, y: number) => pts.findIndex((p) => p[0] === x && p[1] === y) + 1
    const els: ModelWrite[] = []
    for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) els.push({ kind: 'element', entity: { id: 1 + els.length, eleType: 'ShellMITC4', nodes: [id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)], args: { secTag: 1 } } })
    return build(pts, [], [...els, ...loads(els.map((_, k) => k + 1))])
  }
  const uzAt = (model: Model, run: ReturnType<typeof runCarapace>, x: number, y: number) => {
    const node = [...withAutoMesh(model).model.nodes.values()].find((n) => n.coords[0] === x && n.coords[1] === y)!
    const plan = run.compile.recorderPlans.find((p) => p.kind === 'disp' && p.targetTag === node.id)!
    return run.columns[plan.columnOffset + 2].at(-1)!
  }

  it('deflects as the same slab meshed by hand', () => {
    const a = runCarapace(area, history), h = runCarapace(byHand(), history)
    expect(a.error).toBeNull()
    expect(a.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const ua = uzAt(area, a, 2, 1)
    expect(ua).toBeLessThan(0)
    expect(ua).toBeCloseTo(uzAt(byHand(), h, 2, 1), 12)
  })

  it.skipIf(!opensesAvailable)('agrees with OpenSees running the exported mesh', () => {
    const run = runCarapace(area, history), os = runOpenSees(exportScript(area, history, 'py'))
    expect(os.failures, os.stderr).toEqual([])
    const cmp = compareRuns(withAutoMesh(area).model, run, os.files)
    expect(cmp.compared.disp).toBeGreaterThan(0)
    expect(cmp.maxRel.disp).toBeLessThan(1e-5)
  })
})

describe('mesh methods', () => {
  it('meshes a skew area free (auto), as triangles carrying the area, with no hanging nodes and its full area', () => {
    const m = build([[0, 0, 0], [6, 0, 0], [5, 4, 0], [-1, 3, 0]], [{ id: 10, nodes: [1, 2, 3, 4], args: { meshSize: 0.6, meshMethod: 'auto' } }], [
      { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
      { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1, fact: 1 }, children: [] } },
      { kind: 'patternChild', patternId: 1, child: { kind: 'eleLoad', args: { eleTags: [10], loadType: 'Shell pressure', pressure: 2 } } },
    ])
    const out = withAutoMesh(m)
    expect(out.problems).toEqual([])
    const s = shells(out.model)
    expect(s.length).toBeGreaterThan(60)
    expect(s.every((e) => e.eleType === 'ASDShellT3' && (e.args.meshOf === 10))).toBe(true)
    expect(out.pieces.get(10)).toHaveLength(s.length)
    expect(out.model.elements.has(10)).toBe(true)
    expect(hanging(out.model)).toBe(0)
    expect(areaOfShells(out.model)).toBeCloseTo(21.5, 9)
    expect([...(out.model.patterns.get(1)!.children[0].args.eleTags as number[])].sort((a, b) => a - b)).toEqual([...out.pieces.get(10)!].sort((a, b) => a - b))
  })

  it('keeps an aligned area on the grid with auto, and words a method overridden in a shared plane', () => {
    const pts: XYZ[] = [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0], [7, 0, 0], [7, 3, 0]]
    const grid = withAutoMesh(build(pts.slice(0, 4), [{ id: 10, nodes: [1, 2, 3, 4], args: { meshMethod: 'auto' } }]))
    expect(shells(grid.model).every((e) => e.eleType === 'ShellMITC4')).toBe(true)
    const two = withAutoMesh(build(pts, [{ id: 10, nodes: [1, 2, 3, 4], args: { meshMethod: 'free' } }, { id: 11, nodes: [2, 5, 6, 3] }]))
    expect(two.problems).toEqual([{ severity: 'warning', message: 'Area 11 lies in the plane of area 10 and is meshed by its method (free).' }])
    expect(hanging(two.model)).toBe(0)
  })

  it('makes triangles ASDShellT3 unless the area asks for ShellDKGT; quads stay MITC4', () => {
    const pts: XYZ[] = [[0, 0, 0], [6, 0, 0], [5, 4, 0], [-1, 3, 0]]
    const types = (args: Partial<AreaArgs>) => new Set(shells(withAutoMesh(build(pts, [{ id: 10, nodes: [1, 2, 3, 4], args: { meshSize: 0.8, ...args } }])).model).map((e) => e.eleType))
    expect(types({})).toEqual(new Set(['ShellMITC4', 'ASDShellT3']))
    expect(types({ triElement: 'ShellDKGT' })).toEqual(new Set(['ShellMITC4', 'ShellDKGT']))
    expect(types({ meshMethod: 'free', triElement: 'ShellDKGT' })).toEqual(new Set(['ShellDKGT']))
    expect(types({ meshMethod: 'free' })).toEqual(new Set(['ASDShellT3']))
  })
})
