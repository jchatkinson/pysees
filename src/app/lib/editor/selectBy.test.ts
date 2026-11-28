import { describe, expect, it } from 'vitest'
import { extrasFixture, TEMPLATE_FIXTURES } from '@/app/lib/commands/testkit'
import { elementsInView, elementsOfType, elementsWithMaterial, invertSelection, similarElements } from './selectBy'
import { templateKey, templateOf } from './properties'
import type { ElementEntity } from '@/app/types/model'

const frame = TEMPLATE_FIXTURES.find((f) => f.name === 'frame-elastic')!.model

describe('select by', () => {
  it('selects elements of the same property (type and args minus the transform)', () => {
    const [first] = [...frame.elements.values()]
    const similar = similarElements(frame, first.id)
    expect(similar).toContain(first.id)
    const key = templateKey(templateOf(first))
    for (const e of frame.elements.values()) expect(similar.includes(e.id)).toBe(templateKey(templateOf(e)) === key)
  })

  it('selects by element type and by material, directly or through a section', () => {
    const extras = extrasFixture().model
    expect(elementsOfType(extras, 'Truss').sort()).toEqual([1, 2])
    expect(elementsWithMaterial(extras, 2)).toEqual([2])
  })

  it('inverts a selection', () => {
    const inv = invertSelection(frame, [...frame.nodes.keys()].slice(1), [[...frame.elements.keys()][0]])
    expect(inv.nodes).toEqual([[...frame.nodes.keys()][0]])
    expect(inv.elements).toHaveLength(frame.elements.size - 1)
  })

  it('selects a story as its plan shows it, and nothing for the 3D view', () => {
    const m = { ...frame, config: { ...frame.config!, ndm: 3 as const } }
    expect(elementsInView(m, { kind: '3d' }, [], [])).toBeNull()
    const nodes = new Map([[1, { id: 1, coords: [0, 0, 0] }], [2, { id: 2, coords: [0, 0, 3] }], [3, { id: 3, coords: [5, 0, 3] }], [4, { id: 4, coords: [0, 0, 6] }]])
    const el = (id: number, a: number, b: number): [number, ElementEntity] => [id, { id, eleType: 'ElasticBeamColumn', nodes: [a, b], args: {} }]
    const model = { ...m, nodes, elements: new Map([el(1, 1, 2), el(2, 2, 3), el(3, 2, 4)]) }
    const levels = [{ id: 1, label: 'L1', height: 3 }, { id: 2, label: 'L2', height: 3 }]
    expect(elementsInView(model, { kind: 'plan', level: 0 }, levels, [])!.elements.sort()).toEqual([1, 2])
    expect(elementsInView(model, { kind: 'plan', level: 1 }, levels, [])!.elements).toEqual([3])
  })
})
