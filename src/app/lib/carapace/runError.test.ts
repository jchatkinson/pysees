import { describe, expect, it } from 'vitest'
import { runErrorText, thrownText } from './runError'

describe('runErrorText', () => {
  it('names node tags, reads a nested cause and adds a hint', () => {
    expect(runErrorText({ kind: 'failedToConverge', step: 1 })).toMatch(/^Failed to converge \(step 1\)\. Check supports/)
    const nested = runErrorText(JSON.stringify({ kind: 'invalidModel', error: { kind: 'slaveIsFixed', node: 2, dof: 5 } }), [10, 20, 30])
    expect(nested).toMatch(/^Invalid model: Slave is fixed \(node 30, DOF 6\)\. A support fixes a DOF/)
    expect(runErrorText({ kind: 'invalidModeCount', requested: 7, freeDofs: 6 })).toMatch(/requested 7, freeDofs 6\)\. Ask for at most/)
  })

  it('survives the worker boundary: a thrown object is not "[object Object]"', () => {
    expect(runErrorText(thrownText({ kind: 'invalidModel', error: { kind: 'massOnConstrainedDof' } }))).toMatch(/^Invalid model: Mass on constrained dof\..*master node/)
    expect(runErrorText(thrownText(new Error('Out of memory')))).toBe('Out of memory')
  })
})
