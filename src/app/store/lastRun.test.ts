import { beforeEach, describe, expect, it, vi } from 'vitest'
import { shownRun, useAppStore, type CarapaceRunState } from './useAppStore'

vi.mock('@/app/lib/resultsStorage/resultsStorageClient', async (orig) => {
  const mod = await orig<Record<string, unknown>>()
  return Object.fromEntries(Object.entries(mod).map(([k, v]) => [k, typeof v === 'function' ? () => Promise.resolve() : v]))
})

const st = () => useAppStore.getState()
const run = (status: CarapaceRunState['status']): CarapaceRunState => ({ status, diagnostics: [{ severity: 'warning', message: 'Pre-flight: soft', commandIndex: -1 }], result: null, error: null, progress: null, runId: 'r1' })
const edit = () => st().runOp('entity.write', { writes: [{ kind: 'node', entity: { id: st().model.nodes.size + 1, coords: [0, 0, 0] } }] })

beforeEach(() => { st().runOp('project.init', { ndm: 3, ndf: 6 }); st().clearCarapaceRun() })

describe('the last run', () => {
  it.each(['done', 'error', 'cancelled'] as const)('keeps a %s run\'s diagnostics readable through edits, undo and redo', (status) => {
    useAppStore.setState({ carapaceRun: run(status) })
    expect(shownRun(st())).toBe(st().carapaceRun)
    edit()
    expect(st().carapaceRun.status).toBe('idle') // its results are off screen
    edit(); st().modelUndo(); st().modelRedo()
    expect(shownRun(st())).toMatchObject({ status, diagnostics: [{ message: 'Pre-flight: soft' }] })
  })

  it('gives way to a new run', () => {
    useAppStore.setState({ carapaceRun: run('done') })
    edit()
    useAppStore.setState({ carapaceRun: { ...run('running'), runId: 'r2' } })
    expect(shownRun(st()).runId).toBe('r2')
  })

  it('is forgotten by Clear and by another project', () => {
    useAppStore.setState({ carapaceRun: run('done') })
    edit(); st().clearResults()
    expect(shownRun(st()).status).toBe('idle')
    useAppStore.setState({ carapaceRun: run('done') })
    edit(); st().runOp('project.init', { ndm: 2, ndf: 3 })
    expect(shownRun(st()).status).toBe('idle')
    useAppStore.setState({ carapaceRun: run('error') })
    st().runOp('project.init', { ndm: 3, ndf: 6 })
    expect(shownRun(st()).status).toBe('idle')
  })
})
