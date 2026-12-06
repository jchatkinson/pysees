import { describe, expect, it } from 'vitest'
import { emptyModel, type Model } from '@/app/types/model'
import { applyModelWrite, applyModelWrites } from '@/app/lib/modelWrite'
import { DrawBatch } from '@/app/lib/editor/draw'
import { applyTableEdits, deleteTableRows, parseClipboard, pasteEdits, tableView, type TableId } from './modelTables'

const plain = (_q: unknown, t: string) => { const n = Number(t); return Number.isFinite(n) ? n : null }
/** A 2D portal: nodes 1 (0,0) and 4 fixed, members 1–3, nodal load on node 2, a uniform load on member 2, a Steel01 material and an Elastic section. */
function portal(): Model {
  const b = new DrawBatch({ ...emptyModel(), config: { ndm: 2, ndf: 3 } })
  const el = { eleType: 'ElasticBeamColumn', args: { A: 0.01, E: 2e11, Iz: 1e-4 } }
  b.member(el, [0, 0, 0], [0, 3, 0]); b.member(el, [0, 3, 0], [6, 3, 0]); b.member(el, [6, 3, 0], [6, 0, 0])
  b.support(1, [1, 2, 3]); b.support(4, [1, 2, 3])
  return applyModelWrites(b.model, [
    { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: {}, children: [] } },
    { kind: 'patternChild', patternId: 1, child: { kind: 'load', args: { nodeTag: 2, values: [10, 0, 0] } } },
    { kind: 'patternChild', patternId: 1, child: { kind: 'eleLoad', args: { eleTags: [2], wy: -5, wx: 0 } } },
    { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Steel01', args: { matTag: 1, matType: 'Steel01', fy: 350e6, e0: 2e11, b: 0.01 } } },
    { kind: 'section', entity: { id: 1, secType: 'Elastic', args: { type: 'Elastic', secTag: 1, eMod: 2e11, a: 0.01, iz: 1e-4 }, children: [] } },
  ])
}
const cells = (m: Model, t: TableId, key: string) => tableView(m, t).rows.find((r) => r.key === key)?.cells

describe('model tables', () => {
  it('lists nodes with restraints and members with their properties', () => {
    const m = portal()
    expect(tableView(m, 'nodes').columns.map((c) => c.id)).toEqual(['id', 'x', 'y', 'support', 'mx', 'my'])
    expect(cells(m, 'nodes', 'n:1')).toMatchObject({ id: 1, x: 0, y: 0, support: '111' })
    expect(cells(m, 'nodes', 'n:2')).toMatchObject({ support: '', mx: null })
    expect(cells(m, 'members', 'e:2')).toMatchObject({ type: 'ElasticBeamColumn', i: 2, j: 3, length: 6, A: 0.01, Iz: 1e-4, release: 0, integrationTag: null })
    expect(tableView(m, 'members').rows.find((r) => r.key === 'e:2')!.fixed).toEqual(expect.arrayContaining(['integrationTag', 'matTag']))
    expect(cells(m, 'nodalLoads', 'l:1:0')).toMatchObject({ pattern: 1, node: 2, v0: 10, v1: 0, v2: 0 })
    expect(cells(m, 'memberLoads', 'l:1:1')).toMatchObject({ pattern: 1, elements: [2], wy: -5, wx: 0 })
  })

  it('lists materials and sections by their schema args, with units', () => {
    const m = portal()
    const mats = tableView(m, 'materials')
    expect(mats.columns.find((c) => c.id === 'fy')).toMatchObject({ type: 'number', qty: 'stress' })
    expect(cells(m, 'materials', 'm:1')).toMatchObject({ type: 'Steel01', fy: 350e6, e0: 2e11, b: 0.01 })
    expect(tableView(m, 'sections').columns.find((c) => c.id === 'iz')).toMatchObject({ qty: 'inertia' })
    expect(cells(m, 'sections', 's:1')).toMatchObject({ type: 'Elastic', eMod: 2e11, a: 0.01, iz: 1e-4 })
  })

  it('edits cells: coordinates, restraints, mass, member nodes and releases', () => {
    let m = portal()
    m = applyTableEdits(m, 'nodes', [{ key: 'n:3', values: { x: 7, support: '110', mx: 100 } }]).model
    expect(m.nodes.get(3)!.coords).toEqual([7, 3])
    expect(m.fixes.get(3)!.dofs).toEqual([1, 2])
    expect(m.masses.get(3)!.values).toEqual([100, 0, 0])
    m = applyTableEdits(m, 'nodes', [{ key: 'n:3', values: { support: null, mx: null } }]).model
    expect(m.fixes.has(3)).toBe(false); expect(m.masses.has(3)).toBe(false)
    m = applyTableEdits(m, 'members', [{ key: 'e:2', values: { release: 3, Iz: 2e-4 } }]).model
    expect(m.elements.get(2)!.args).toMatchObject({ release: 3, Iz: 2e-4 })
    m = applyTableEdits(m, 'members', [{ key: 'e:2', values: { release: 0 } }]).model
    expect(m.elements.get(2)!.args.release).toBeUndefined()
  })

  it('reports bad edits and leaves those rows alone', () => {
    const m = portal()
    const r = applyTableEdits(m, 'members', [{ key: 'e:1', values: { j: 99 } }, { key: 'e:2', values: { integrationTag: 1 } }, { key: 'e:3', values: { id: 7 } }, { key: 'e:1', values: { A: 0.02 } }])
    expect(r.errors).toEqual(['Row 1: Node 99 does not exist.', 'Row 2: ElasticBeamColumn has no integrationTag.', expect.stringMatching(/^Row 3: Ids can't be changed/)])
    expect(r.model.elements.get(1)!.args.A).toBe(0.02)
    expect(r.changed).toBe(1)
    expect(applyTableEdits(m, 'nodes', [{ key: 'n:2', values: { support: '1112' } }]).errors[0]).toMatch(/Restraint/)
  })

  it('adds rows: nodes with or without ids, members copying a template, loads into a pattern', () => {
    let m = portal()
    const r = applyTableEdits(m, 'nodes', [{ key: null, values: { x: 3, y: 6 } }, { key: null, values: { id: 20, x: 9, y: 0, support: 'pinned' } }])
    m = r.model
    expect(r.created).toBe(2)
    expect(m.nodes.get(5)!.coords).toEqual([3, 6])
    expect(m.fixes.get(20)!.dofs).toEqual([1, 2])
    m = applyTableEdits(m, 'members', [{ key: null, values: { i: 2, j: 5 }, template: 'e:2' }]).model
    expect(m.elements.get(4)).toMatchObject({ eleType: 'ElasticBeamColumn', nodes: [2, 5], args: { A: 0.01, Iz: 1e-4 } })
    m = applyTableEdits(m, 'nodalLoads', [{ key: null, values: { node: 5, v1: -20 } }]).model
    expect(m.patterns.get(1)!.children[2]).toEqual({ kind: 'load', args: { nodeTag: 5, values: [0, -20, 0] } })
    m = applyTableEdits(m, 'memberLoads', [{ key: null, values: { elements: [1, 3], wy: 2 } }]).model
    expect(m.patterns.get(1)!.children[3]).toEqual({ kind: 'eleLoad', args: { eleTags: [1, 3], wy: 2, wx: 0 } })
    m = applyTableEdits(m, 'materials', [{ key: null, values: { type: 'Steel01', fy: 420e6 } }]).model
    expect(m.materials.get(2)).toMatchObject({ matType: 'Steel01', args: { matTag: 2, fy: 420e6, e0: 2e11, b: 0.01 } })
    expect(applyTableEdits(m, 'materials', [{ key: null, values: { type: 'Concrete02' } }]).errors[0]).toMatch(/copies an existing one/)
  })

  it('deletes rows, loads by index from the end', () => {
    let m = portal()
    m = applyModelWrite(m, { kind: 'patternChild', patternId: 1, child: { kind: 'load', args: { nodeTag: 3, values: [1, 0, 0] } } })
    m = deleteTableRows(m, ['l:1:0', 'l:1:2'])
    expect(m.patterns.get(1)!.children.map((c) => c.kind)).toEqual(['eleLoad'])
    m = deleteTableRows(m, ['e:2'])
    expect(m.elements.has(2)).toBe(false)
  })

  it('pastes from Excel: by id updates and adds, elsewhere fills rows down and adds past the end', () => {
    const m = portal()
    const nodes = tableView(m, 'nodes')
    const byId = pasteEdits(nodes, nodes.columns, nodes.rows, parseClipboard('Node\tX\tY\n2\t0.5\t3\n\t1\t1\n30\t2\t2\n'), 0, 0, plain)
    expect(byId.errors).toEqual([])
    expect(byId.edits).toEqual([{ key: 'n:2', values: { x: 0.5, y: 3 } }, { key: null, values: { id: null, x: 1, y: 1 }, template: 'n:1' }, { key: null, values: { id: 30, x: 2, y: 2 }, template: 'n:1' }])
    const r = applyTableEdits(m, 'nodes', byId.edits)
    expect([r.changed, r.created, r.model.nodes.get(30)?.coords]).toEqual([1, 2, [2, 2]])
    // From the Y column of the third row down: rows 3 and 4 change, the third line adds a node at (0, 9).
    const down = pasteEdits(nodes, nodes.columns, nodes.rows, [['5'], ['6'], ['9']], 2, 2, plain)
    expect(down.edits.map((e) => [e.key, e.values])).toEqual([['n:3', { y: 5 }], ['n:4', { y: 6 }], [null, { y: 9 }]])
    expect(pasteEdits(nodes, nodes.columns, nodes.rows, [['x']], 0, 1, plain).errors[0]).toMatch(/not a valid value/)
  })
})
