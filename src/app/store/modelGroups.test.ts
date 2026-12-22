import { expect, it } from 'vitest'
import { useAppStore } from './useAppStore'

it('a new or loaded project starts with the model panel collapsed; edits leave its open groups alone', () => {
  const st = () => useAppStore.getState()
  st().runOp('project.init', { ndm: 3, ndf: 6 })
  useAppStore.setState({ openModelGroups: ['Nodes'] })
  st().runOp('entity.write', { writes: [{ kind: 'node', entity: { id: 1, coords: [0, 0, 0] } }] })
  expect(st().openModelGroups).toEqual(['Nodes'])
  st().runOp('project.init', { ndm: 2, ndf: 3 })
  expect(st().openModelGroups).toEqual([])
})
