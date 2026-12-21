import { describe, expect, it } from 'vitest'
import { emptyProgress, formatDuration, historyFromSteps, nextProgress, runFraction, runSteps, stageStates, timeRemaining, type ProgressRecord, type StagePlan } from './runProgress'

const plan: StagePlan[] = [{ id: 'eigen', kind: 'modal', steps: 1 }, { id: 'gravity', kind: 'static', steps: 10 }, { id: 'eq', kind: 'transient', steps: 1000 }, { id: 'r', kind: 'reset', steps: 0 }]
const rec = (r: Partial<ProgressRecord>): ProgressRecord => ({
  stageIndex: 0, stageId: 'eigen', kind: 'modal', stageCount: 4, stageStep: 0, stepsPlanned: 0, pseudoTime: 0, steps: 0,
  iterations: { last: 0, mean: 0, max: 0 }, factorizations: 0, cutbacks: 0, elapsed: 0, stepsPerSecond: 0, done: false, ...r,
})

describe('run progress', () => {
  it('counts stages before the current one as done', () => {
    let p = emptyProgress(plan)
    expect(runFraction(p)).toBe(0)
    p = nextProgress(p, rec({ stageIndex: 2, stageStep: 500, steps: 511, elapsed: 10, stepsPerSecond: 50 }))
    expect(runFraction(p)).toBeCloseTo(511 / 1011)
    expect(stageStates(p).map((s) => s.state)).toEqual(['done', 'done', 'running', 'waiting'])
    expect(timeRemaining(p)).toBeCloseTo(500 / 50)
    p = nextProgress(p, rec({ stageIndex: 2, stageStep: 1000, steps: 1011, elapsed: 20, done: true, stepsPerSecond: 50 }))
    expect(runFraction(p)).toBe(1)
    expect(stageStates(p).every((s) => s.state === 'done')).toBe(true)
  })

  it('smooths the rate over about 30 s', () => {
    let p = nextProgress(emptyProgress(plan), rec({ stageIndex: 2, elapsed: 1, stepsPerSecond: 100 }))
    expect(p.rate).toBe(100)
    p = nextProgress(p, rec({ stageIndex: 2, elapsed: 2, stepsPerSecond: 10 }))
    expect(p.rate).toBeGreaterThan(90)
    for (let t = 3; t < 200; t++) p = nextProgress(p, rec({ stageIndex: 2, elapsed: t, stepsPerSecond: 10 }))
    expect(p.rate).toBeCloseTo(10, 0)
    expect(p.history.length).toBeLessThanOrEqual(601)
  })

  it('rebuilds the convergence history from a step table', () => {
    const count = 1000
    const t = { count, iterations: new Uint16Array(count).fill(2), retries: new Uint16Array(count), elapsed: new Float32Array(count).map((_, i) => i / 100), flags: new Uint32Array(count).fill(1) }
    t.iterations[0] = 0 // a stage's initial sample: no step
    t.iterations[500] = 9; t.retries[500] = 3
    const h = historyFromSteps(t, 100)
    expect(h.length).toBeGreaterThanOrEqual(99)
    expect(h.at(-1)!.steps).toBe(999)
    expect(Math.max(...h.map((p) => p.maxIterations))).toBe(9)
    expect(h.reduce((a, p) => a + p.cutbacks, 0)).toBe(3)
    expect(h[0].iterations).toBe(2)
  })

  it('follows a recovering step: partial progress, a paused rate, the carried size, recovered steps and the last failure', () => {
    let p = nextProgress(emptyProgress(plan), rec({ stageIndex: 2, stageStep: 100, steps: 111, elapsed: 10, stepsPerSecond: 10 }))
    const rate = p.rate
    const at = { stageStep: 101, attempts: 3, failedAttempts: 3, halvings: 2, fraction: 0.5, nextAlgorithm: 'newton', seconds: 40 }
    p = nextProgress(p, rec({ stageIndex: 2, stageStep: 100, steps: 111, elapsed: 50, stepsPerSecond: 0, inStep: at, pieceHalvings: 2, pseudoTime: 2.02 }))
    expect(runSteps(p).done).toBeCloseTo(11 + 100.5)
    expect(p.rate).toBe(rate)
    expect(p.carried).toEqual({ halvings: 2, since: 2.02 })
    const failure = { stageId: 'eq', stageStep: 101, time: 2.02, verdict: 'oscillating', failedAttempts: 5, deepestHalving: 3 }
    p = nextProgress(p, rec({ stageIndex: 2, stageStep: 101, steps: 112, elapsed: 60, stepsPerSecond: 0.1, pieceHalvings: 1, pseudoTime: 2.04, recovered: 1, lastFailure: failure }))
    expect(p.carried).toEqual({ halvings: 1, since: 2.02 })
    expect(p.history.at(-1)).toMatchObject({ recovered: 1, verdict: 'oscillating' })
    p = nextProgress(p, rec({ stageIndex: 2, stageStep: 120, steps: 131, elapsed: 70, stepsPerSecond: 2, pieceHalvings: 0, recovered: 1, lastFailure: failure }))
    expect(p.carried).toBeNull()
    expect(p.history.at(-1)!.recovered).toBeUndefined()
  })

  it('marks recovered steps in a rebuilt history', () => {
    const count = 10
    const t = { count, iterations: new Uint16Array(count).fill(2), retries: new Uint16Array(count), elapsed: new Float32Array(count), flags: new Uint32Array(count).fill(1), recoveryDetail: new Uint16Array(count) }
    t.recoveryDetail[4] = 1 | (1 << 5); t.flags[4] |= 2 | (2 << 8); t.retries[4] = 2
    const h = historyFromSteps(t, 10)
    expect(h.filter((x) => x.recovered)).toEqual([expect.objectContaining({ recovered: 1, verdict: 'oscillating' })])
  })

  it('formats durations', () => {
    expect(formatDuration(0.33)).toBe('0.3 s')
    expect(formatDuration(42)).toBe('42 s')
    expect(formatDuration(125)).toBe('2 min 5 s')
    expect(formatDuration(3 * 3600 + 120)).toBe('3 h 2 min')
  })
})
