import { describe, expect, it } from 'vitest'
import { useAppStore } from '@/app/store/useAppStore'
import { captureProject } from '@/app/lib/project/types'
import { handleAgentCall, restoreReplaced } from './storeHost'
import { useAgent } from './agentState'

/** A call as the companion relays it (client access and confirmations included); its text. */
const call = async (name: string, args: unknown) => { const r = await handleAgentCall(name, args, 'test'); const t = r.content.map((c) => ('text' in c ? c.text : '')).join(''); if (r.isError) throw new Error(t); return t }
/** The project as saved, without display state that a reopen may normalise. */
const saved = () => { const d = captureProject(useAppStore.getState()); return JSON.stringify({ ...d, display: undefined }, (_k, v) => (v instanceof Map ? [...v] : v)) }

describe('restoring a project an agent replaced', () => {
  it('undo past the start, and the user\'s Restore, bring back the whole project', async () => {
    await call('apply_template', { name: 'frame', params: { stories: 2 } })
    await call('set_layout', { x: [6, 6], y: [5], stories: [3, 3] })
    const before = saved()
    // No question on the dev channel (tests) or with confirmations off.
    await call('new_model', { ndm: 2, units: { length: 'm', force: 'kN' } })
    expect(useAgent.getState().replaced).toEqual(['new_model'])
    expect(saved()).not.toBe(before)
    const undone = await call('undo', { steps: 5 })
    expect(undone).toMatch(/restored the project new_model replaced/)
    expect(saved()).toBe(before)
    expect(useAgent.getState().replaced).toEqual([])

    // The user's Restore keeps the open project in its place, so a second Restore swaps back.
    await call('new_model', { ndm: 2, units: { length: 'm', force: 'kN' } })
    await call('define', { script: 'ops.node(1, 0.0, 0.0)' })
    const replacement = saved()
    expect(restoreReplaced(true)).toMatch(/restored/)
    expect(saved()).toBe(before)
    expect(restoreReplaced(true)).toMatch(/restored/)
    expect(saved()).toBe(replacement)
  })

  it('keeps a project with only a layout', async () => {
    await call('new_model', { ndm: 3, units: { length: 'm', force: 'kN' } })
    while (restoreReplaced(false)) { /* empty the stash */ }
    await call('set_layout', { x: [6], y: [5] })
    await call('new_model', { ndm: 3, units: { length: 'm', force: 'kN' } })
    expect(useAgent.getState().replaced).toEqual(['new_model'])
  })
})
