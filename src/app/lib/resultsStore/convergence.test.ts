/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import * as wasm from '@/app/carapace/wasm/carapace_wasm.js'
import type { CarapaceInputV1 } from '@/app/types/carapaceInputV1'
import { MemoryStore, StoreReader } from './reader'
import { convergenceReport, nonlinearityAt, preflightDiagnostics, stepTotals } from './convergence'
import type { PyseesRunInfo } from './storeRun'

/** Carapace's coarse step-response SDOF (`input/tests/wire/recovery.rs`): m = 1 on a spring to ground, a step load of 10, dt = 0.1
 * under a displacement test of 0.02 with one Newton iteration, so most steps need recovery. With `yielding`, the spring is
 * elastic-perfectly-plastic (yield at 0.15) and a much stiffer spring ties the mass to a free massless node: a penalty-spring warning. */
function sdof(diagnostics: 'normal' | 'high', yielding = false): CarapaceInputV1 {
  return {
    header: { schemaVersion: 1, ndm: 2, engineVersion: 'test', diagnostics },
    nodes: { coords: [0, 0, 1, 0, 1, 0], fixed: [0b111, 0b110, 0b110], massNodeIndex: [1], mass: [1, 0, 0] },
    materials: [yielding ? { kind: 'elasticPp', e: 100, eyp: 0.15 } : { kind: 'elastic', e: 100 }, { kind: 'elastic', e: 1e9 }],
    zeroLengths: { nodeI: [0, ...(yielding ? [1] : [])], nodeJ: [1, ...(yielding ? [2] : [])], materials: [[0, 0, 0], ...(yielding ? [[1, 0, 1] as [number, number, number]] : [])], friction: [], orient: [] },
    loadPatterns: { series: [{ kind: 'constant' }], scaleFactor: [1] },
    nodalLoads: { pattern: [0], node: [1], dof: [0], value: [10], stage: [0] },
    sequence: {
      stages: [{
        kind: 'transient', id: 'dynamic', steps: 20, dt: 0.1, damping: { alphaM: 0, betaK: 0 }, groundMotions: [], algorithm: { kind: 'newton' },
        convergence: { kind: 'normDispIncr', tol: 0.02, maxIter: 1 }, recovery: { attempts: [], maxHalvings: 3 },
      }],
      recorders: [
        { response: 'nodeDisp', node: 1, dof: 0 },
        ...(yielding ? [{ response: 'bulk' as const, table: 'elements' as const, elementKind: 'zeroLength' as const, quantity: 'nonlinearity' as const, rows: [0, 1] }] : []),
      ],
    },
  } as unknown as CarapaceInputV1
}

function store(input: CarapaceInputV1) {
  const memory = new MemoryStore()
  const session = wasm.decodeInput(input as never)
  session.attachStore(memory.sink(), { precision: 'f64' })
  let inStep = 0
  for (;;) {
    const outcome = session.advance(64) as { done: boolean; error: unknown; inStep?: unknown }
    expect(outcome.error ?? null).toBeNull()
    if (outcome.inStep) inStep++
    if (outcome.done) break
  }
  session.finishStore('complete', undefined)
  return { memory, inStep }
}

const info = (extra: Partial<PyseesRunInfo> = {}): PyseesRunInfo => ({
  run: { runId: 't', modelHash: '', sequenceHash: '', schemaVersion: 1, engineVersion: 'test', startedAt: 0, status: 'complete', dofsPerNode: 3, nodeCount: 3, columnCount: 0, nodeTags: [10, 20, 30], sampleCount: 0 },
  stages: [], recorders: [], rowColumns: [], width: 0, elementRows: { zeroLength: [100, 200] }, materialTags: [7, 8], ...extra,
})

describe('convergence report', () => {
  it('reads recovered steps, their verdicts and failed attempts, and the stage totals', async () => {
    const { memory, inStep } = store(sdof('normal'))
    expect(inStep).toBeGreaterThan(0)
    const r = await convergenceReport(await StoreReader.open(memory), info())
    expect(r.diagnostics).toBe('normal')
    expect(r.steps).toHaveLength(20)
    expect(r.steps.map((s) => s.stageStep)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    const recovered = r.steps.filter((s) => s.recovered)
    expect(recovered.length).toBeGreaterThan(0)
    expect(recovered.every((s) => s.deepest >= 1 && s.end <= s.deepest)).toBe(true)
    expect(r.steps.some((s) => s.carried)).toBe(true)
    expect(r.attempts.length).toBe(r.steps.reduce((a, s) => a + s.failedAttempts, 0))
    expect(r.attempts.every((a) => !a.converged && a.verdict && a.record?.length && a.stage === 0 && !a.hot)).toBe(true)
    const totals = stepTotals(r.steps)
    expect(totals.recovered).toBe(r.convergence[0].recoveredSteps)
    expect(totals.failed).toBe(r.convergence[0].failedAttempts)
    expect(r.convergence[0].algorithms.find((a) => a.algorithm === 'newton')!.attempts).toBeGreaterThan(0)
    expect(r.events).toEqual([])
  })

  it('reads high diagnostics: hot DOFs, blame, events, nonlinearity and pre-flight warnings with model tags', async () => {
    const input = sdof('high', true)
    const { memory } = store(input)
    const reader = await StoreReader.open(memory)
    const nonlinearity = [{ recorder: 1, kind: 'zeroLength', rows: [0, 1] }]
    const r = await convergenceReport(reader, info({ nonlinearity }))
    expect(r.diagnostics).toBe('high')
    const failed = r.attempts.filter((a) => !a.converged)
    expect(failed.length).toBeGreaterThan(0)
    expect(failed.every((a) => [1, 2].includes(a.hot![0].node) && a.hot![0].dof === 0 && a.cost)).toBe(true)
    expect(r.events).toHaveLength(20)
    expect(r.events.some((e) => e.yielded > 0)).toBe(true)
    // The penalty spring (row 1) to the massless node 2.
    const penalty = r.warnings.find((w) => w.kind === 'penaltySpring')!
    expect(penalty.elements).toContainEqual(['zeroLength', 1])
    const d = preflightDiagnostics(r).find((x) => x.message.includes('elements 200'))!
    expect(d.select?.elements).toEqual([200])
    // The yielding spring reaches its flat branch at the peak (and unloads after); the elastic penalty spring never reports.
    const states = await Promise.all(Array.from({ length: reader.recordedSamples }, (_, k) => nonlinearityAt(reader, info({ nonlinearity }), k)))
    const off = states.flatMap((st) => st!.top)
    expect(off.length).toBeGreaterThan(0)
    expect(off.every((e) => e.tag === 100)).toBe(true)
    expect(off.some((e) => e.regime === 2)).toBe(true)
    expect(states[0]!.top).toEqual([])
  })
})
