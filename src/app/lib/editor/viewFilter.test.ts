import { describe, expect, it } from 'vitest'
import type { ElementEntity, NodeEntity } from '@/app/types/model'
import { boxAround, boxBounds, cuttingLimits, dragBox, extentOf, EMPTY_VIEW_FILTER, elementCategory, filterSummary, filterView, isFilterActive, parseViewFilter, type ViewFilter } from './viewFilter'

// One bay, two 3 m stories: columns, beams, a brace, a wall panel, a floor panel, a zero-length spring and a free node.
const levels = [{ id: 7, label: 'L1', height: 3 }, { id: 8, label: 'L2', height: 3 }]
const nodes = new Map<number, NodeEntity>()
let nid = 1
const at = (x: number, y: number, z: number) => { const id = nid++; nodes.set(id, { id, coords: [x, y, z] }); return id }
const elements = new Map<number, ElementEntity>()
let eid = 1
const ele = (eleType: string, ns: number[]) => { const id = eid++; elements.set(id, { id, eleType, nodes: ns, args: {} }); return id }

const a0 = at(0, 0, 0), b0 = at(6, 0, 0), a1 = at(0, 0, 3), b1 = at(6, 0, 3), a2 = at(0, 0, 6), b2 = at(6, 0, 6), c1 = at(0, 5, 3), d1 = at(6, 5, 3), s1 = at(0, 0, 3), free = at(3, 3, 6)
const col = ele('elasticBeamColumn', [a0, a1]), col2 = ele('elasticBeamColumn', [a1, a2]), beam = ele('elasticBeamColumn', [a1, b1]), beam2 = ele('ElasticTimoshenkoBeamColumn', [a2, b2])
const brace = ele('Truss', [b0, a1]), wall = ele('ShellMITC4', [a0, b0, b1, a1]), floor = ele('ShellMITC4', [a1, b1, d1, c1]), spring = ele('zeroLength', [a1, s1])
const ids = (m: { elements: Map<number, ElementEntity> } | null) => [...(m?.elements.keys() ?? [])].sort((x, y) => x - y)
const f = (patch: Partial<ViewFilter>) => ({ ...EMPTY_VIEW_FILTER, ...patch })

describe('view filter', () => {
  it('sorts elements into categories by kind and by how they sit', () => {
    const cat = (id: number) => elementCategory(elements.get(id)!, nodes, 3)
    expect([col, beam, brace, wall, floor, spring].map(cat)).toEqual(['columns', 'beams', 'braces', 'walls', 'floors', 'springs'])
    expect(elementCategory({ id: 99, eleType: 'FiberWall', nodes: [], args: {} }, nodes, 3)).toBe('walls')
    // In 2D the up axis is Y.
    const flat = new Map<number, NodeEntity>([[1, { id: 1, coords: [0, 0] }], [2, { id: 2, coords: [0, 4] }], [3, { id: 3, coords: [5, 4] }]])
    expect(elementCategory({ id: 1, eleType: 'elasticBeamColumn', nodes: [1, 2], args: {} }, flat, 2)).toBe('columns')
    expect(elementCategory({ id: 2, eleType: 'elasticBeamColumn', nodes: [2, 3], args: {} }, flat, 2)).toBe('beams')
  })

  it('is off when empty, and hides categories and element types', () => {
    expect(isFilterActive(EMPTY_VIEW_FILTER)).toBe(false)
    expect(filterView(EMPTY_VIEW_FILTER, nodes, elements, levels, 3)).toBeNull()
    const noSprings = filterView(f({ hiddenCategories: ['springs'] }), nodes, elements, levels, 3)!
    expect(ids(noSprings)).toEqual([col, col2, beam, beam2, brace, wall, floor])
    expect(noSprings.nodes.has(s1)).toBe(false) // only the hidden spring used it
    expect(noSprings.nodes.has(free)).toBe(true) // used by no element
    expect(ids(filterView(f({ hiddenTypes: ['ShellMITC4', 'zeroLength'] }), nodes, elements, levels, 3))).toEqual([col, col2, beam, beam2, brace])
  })

  it('shows stories as their plans do, any set of them', () => {
    expect(ids(filterView(f({ stories: [7] }), nodes, elements, levels, 3))).toEqual([col, beam, brace, wall, floor, spring])
    const top = filterView(f({ stories: [8] }), nodes, elements, levels, 3)!
    expect(ids(top)).toEqual([col2, beam2])
    expect(top.nodes.has(free)).toBe(true)
    expect(ids(filterView(f({ stories: [-1] }), nodes, elements, levels, 3))).toEqual([])
    expect(ids(filterView(f({ stories: [7, 8] }), nodes, elements, levels, 3))).toEqual([...elements.keys()])
  })

  it('cuts with a section box, any side of it open', () => {
    const below = filterView(f({ box: { min: [null, null, null], max: [null, null, 3] } }), nodes, elements, levels, 3)!
    expect(ids(below)).toEqual([col, beam, brace, wall, floor, spring])
    expect(below.nodes.has(free)).toBe(false)
    // An element partly inside stays, to be cut in the view; one that only touches a face doesn't.
    expect(ids(filterView(f({ box: { min: [null, 1, null], max: [null, null, null] } }), nodes, elements, levels, 3))).toEqual([floor])
    expect(ids(filterView(f({ box: { min: [null, null, null], max: [2, null, 2] } }), nodes, elements, levels, 3))).toEqual([col, wall, brace].sort((x, y) => x - y))
    expect(ids(filterView(f({ box: { min: [null, null, 3], max: [null, null, null] } }), nodes, elements, levels, 3))).toEqual([col2, beam, beam2, floor, spring])
  })

  it('drags the section box by its faces', () => {
    const model = extentOf(nodes.values())!, all = boxAround(model, model, 3), at = boxBounds(all, model, 3), size = Math.hypot(6, 5, 6)
    expect(model).toEqual({ min: [0, 0, 0], max: [6, 5, 6] })
    expect(all.min[0]).toBeCloseTo(-0.03 * size, 9)
    expect(cuttingLimits(all, model)).toEqual([]) // around everything: nothing is cut
    const down = dragBox(at, 2, 'max', -3, model)
    expect(down.max[2]).toBeCloseTo(3 + 0.03 * size, 9)
    expect(cuttingLimits(down, model)).toEqual([{ axis: 2, side: 'max', at: down.max[2] }])
    // A face stops short of the one opposite; with both, the box slides at its size.
    expect(dragBox(at, 2, 'max', -100, model).max[2]).toBeCloseTo(at.min[2] + 0.01 * size, 9)
    const slid = dragBox(down, 2, 'max', 2, model, true)
    expect(slid.max[2] - slid.min[2]).toBeCloseTo(down.max[2] - down.min[2], 9)
    // An open side is drawn around the model, and nothing is bounded along Z in 2D.
    expect(boxBounds({ min: [null, null, null], max: [null, null, 3] }, model, 3)).toEqual({ min: at.min, max: [at.max[0], at.max[1], 3] })
    expect(boxAround(model, model, 2).min[2]).toBeNull()
  })

  it('summarises itself and reads back what was saved', () => {
    expect(filterSummary(f({ hiddenCategories: ['springs'], stories: [7], box: { min: [0, null, null], max: [null, null, null] } }), 2)).toBe('Springs hidden, 1 of 3 stories, section box')
    const saved = f({ hiddenCategories: ['springs'], hiddenTypes: ['Truss'], stories: [-1, 7], box: { min: [0, null, 1], max: [null, 2, null] } })
    expect(parseViewFilter(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
    expect(parseViewFilter({ hiddenCategories: ['bogus', 'walls'], stories: 'x', box: { min: [null, null, null], max: [null, null, null] } })).toEqual(f({ hiddenCategories: ['walls'] }))
    expect(parseViewFilter(null)).toEqual(EMPTY_VIEW_FILTER)
  })
})
