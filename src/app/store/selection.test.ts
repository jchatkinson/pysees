import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from './useAppStore'
import type { ModelWrite } from '@/app/lib/modelWrite'

// The store clears stored results through the IndexedDB worker; nothing here reads results.
vi.mock('@/app/lib/resultsStorage/resultsStorageClient', async (orig) => {
  const mod = await orig<Record<string, unknown>>()
  return Object.fromEntries(Object.entries(mod).map(([k, v]) => [k, typeof v === 'function' ? () => Promise.resolve() : v]))
})

const st = () => useAppStore.getState()
const node = (id: number, x: number): ModelWrite => ({ kind: 'node', entity: { id, coords: [x, 0, 0] } })
const truss = (id: number, a: number, b: number): ModelWrite => ({ kind: 'element', entity: { id, eleType: 'Truss', nodes: [a, b], args: {} } })

beforeEach(() => {
  st().runOp('project.init', { ndm: 3, ndf: 6 })
  st().setActivePanel('model')
})

describe('entity.write', () => {
  it('applies a batch as one undo step', () => {
    st().runOp('entity.write', { writes: [node(1, 0), node(2, 1), truss(1, 1, 2)] })
    expect(st().model.nodes.size).toBe(2)
    expect(st().model.elements.size).toBe(1)
    expect(st().modelPast).toHaveLength(1)
    st().modelUndo()
    expect(st().model.nodes.size).toBe(0)
    expect(st().model.elements.size).toBe(0)
  })

  it('ignores an empty batch', () => {
    st().runOp('entity.write', { writes: [] })
    expect(st().modelPast).toHaveLength(0)
  })
})

describe('scene selection', () => {
  beforeEach(() => st().runOp('entity.write', { writes: [node(1, 0), node(2, 1), node(3, 2), truss(1, 1, 2), truss(2, 2, 3)] }))

  it('one object drives the properties panel; several do not', () => {
    st().setSceneSelection({ nodes: [], elements: [1] })
    expect(st().selectedModelEntity).toEqual({ kind: 'element', id: 1 })
    st().setSceneSelection({ nodes: [3], elements: [] }, true)
    expect(st().selectedElementIds).toEqual([1])
    expect(st().selectedNodeIds).toEqual([3])
    expect(st().selectedModelEntity).toBeNull()
  })

  it('additive element clicks toggle', () => {
    st().selectElementFromScene(1)
    st().selectElementFromScene(2, true)
    expect(st().selectedElementIds).toEqual([1, 2])
    st().selectElementFromScene(1, true)
    expect(st().selectedElementIds).toEqual([2])
    expect(st().selectedModelEntity).toEqual({ kind: 'element', id: 2 })
  })

  it('select all and clear', () => {
    st().selectAll()
    expect(st().selectedNodeIds).toHaveLength(3)
    expect(st().selectedElementIds).toHaveLength(2)
    st().clearSceneSelection()
    expect(st().selectedNodeIds).toEqual([])
    expect(st().selectedElementIds).toEqual([])
  })

  it('a form picking nodes only ever selects nodes', () => {
    st().setNodePickMode('idlist')
    st().setSceneSelection({ nodes: [1, 2], elements: [1] })
    expect(st().selectedNodeIds).toEqual([1, 2])
    expect(st().selectedElementIds).toEqual([])
    st().setNodePickMode('none')
  })

  it('deleting an element drops it from the selection', () => {
    st().setSceneSelection({ nodes: [], elements: [1, 2] })
    st().runOp('entity.delete', { kind: 'element', id: 1 })
    expect(st().selectedElementIds).toEqual([2])
  })
})

describe('edit.delete', () => {
  beforeEach(() => st().runOp('entity.write', { writes: [node(1, 0), node(2, 1), node(3, 2), truss(1, 1, 2), truss(2, 2, 3)] }))
  it('deletes elements and nodes (taking their members) as one undo step', () => {
    st().setSceneSelection({ nodes: [3], elements: [1] })
    const past = st().modelPast.length
    st().runOp('edit.delete')
    expect([...st().model.elements.keys()]).toEqual([])
    expect([...st().model.nodes.keys()]).toEqual([1, 2])
    expect(st().modelPast.length).toBe(past + 1)
    expect(st().selectedElementIds).toEqual([])
    st().modelUndo()
    expect(st().model.elements.size).toBe(2)
  })
})

describe('runOp', () => {
  it('labels the undo step with the operation and reports it on undo', () => {
    st().runOp('entity.write', { writes: [node(1, 0), node(2, 1)] })
    st().setSceneSelection({ nodes: [1, 2], elements: [] })
    st().runOp('edit.move', { nodes: [1, 2], elements: [], offset: [0, 0, 3] })
    expect(st().modelPast.at(-1)?.label).toBe('Move')
    st().modelUndo()
    expect(st().status).toBe('Undid Move.')
    expect(st().model.nodes.get(1)?.coords).toEqual([0, 0, 0])
    st().modelRedo()
    expect(st().model.nodes.get(1)?.coords).toEqual([0, 0, 3])
  })

  it('an error changes nothing and shows in the status line', () => {
    st().runOp('entity.write', { writes: [node(1, 0)] })
    const before = st().model, past = st().modelPast.length
    const r = st().runOp('edit.copy', { nodes: [1], elements: [], offset: [1, 0, 0], count: 0 })
    expect(r.diagnostics?.[0].severity).toBe('error')
    expect(st().model).toBe(before)
    expect(st().modelPast).toHaveLength(past)
    expect(st().status).toMatch(/Copies/)
  })

  it('runs on the selection without parameters, and only when enabled', () => {
    st().runOp('entity.write', { writes: [node(1, 0), node(2, 0), node(3, 1)] })
    expect(st().runOp('edit.delete').diagnostics?.[0].message).toMatch(/Select/)
    st().setSceneSelection({ nodes: [1, 2], elements: [] })
    st().runOp('edit.merge')
    expect(st().model.nodes.size).toBe(2)
  })

  it('a replace operation resets undo, selection and view', () => {
    st().runOp('entity.write', { writes: [node(1, 0)] })
    st().setSceneSelection({ nodes: [1], elements: [] })
    st().setViewMode({ kind: 'elevation', gridId: null })
    st().runOp('template.apply', { name: 'cantilever', params: { n: 2, h: 3, eleType: 'elasticBeamColumn' } })
    expect(st().modelPast).toHaveLength(0)
    expect(st().selectedNodeIds).toEqual([])
    expect(st().viewMode).toEqual({ kind: '3d' })
    expect(st().model.config?.ndm).toBe(2)
    expect(st().lastOp).toBeNull()
  })

  it('remembers the last model operation for Repeat', () => {
    st().runOp('entity.write', { writes: [node(1, 0)] })
    st().runOp('edit.copy', { nodes: [1], elements: [], offset: [1, 0, 0], count: 1 })
    expect(st().lastOp?.id).toBe('edit.copy')
    expect(st().lastParams['edit.copy']).toMatchObject({ count: 1 })
  })
})
