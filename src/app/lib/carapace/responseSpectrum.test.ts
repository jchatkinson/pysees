import { describe, expect, it } from 'vitest'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { exportScript } from '@/app/lib/exportScript'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisHistory } from '@/app/types/analysisCommands'

const path = (args: Record<string, unknown>): ModelWrite => ({ kind: 'timeSeries', entity: { id: 1, tsType: 'Path', args: { type: 'Path', tag: 1, time: [0, 1, 4], values: [9, 4.5, 1.125], ...args } } })
const model = (series: ModelWrite[]) => modelFromWrites(2, 3, [
  { kind: 'node', entity: { id: 1, coords: [0, 0] } }, { kind: 'node', entity: { id: 2, coords: [0, 3] } }, { kind: 'node', entity: { id: 3, coords: [0, 6] } },
  { kind: 'fix', entity: { nodeId: 1, dofs: [1, 2, 3] } }, { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } },
  { kind: 'element', entity: { id: 1, eleType: 'ElasticBeamColumn', nodes: [1, 2], args: { A: 0.1, E: 3e10, Iz: 1e-3, transfTag: 1 } } },
  { kind: 'element', entity: { id: 2, eleType: 'ElasticBeamColumn', nodes: [2, 3], args: { A: 0.1, E: 3e10, Iz: 1e-3, transfTag: 1 } } },
  { kind: 'mass', entity: { nodeId: 2, values: [1e3, 1e3, 0] } }, { kind: 'mass', entity: { nodeId: 3, values: [1e3, 1e3, 0] } }, ...series,
])
const history = (params: Record<string, unknown>): AnalysisHistory => ({ commands: [{ type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: {} }, { type: 'ANALYSIS_BLOCK', blockId: 'run-response-spectrum', params: { seriesTag: 1, direction: 'X', modes: 2, ...params } }], cursor: 1 })
const messages = (r: ReturnType<typeof compileInputV1>, severity: string) => r.diagnostics.filter((d) => d.severity === severity).map((d) => d.message).join('\n')

describe('response spectrum stage', () => {
  it('compiles a Path spectrum to a responseSpectrum stage', () => {
    const r = compileInputV1(model([path({ '-useLast': true })]), history({ scale: 2 }))
    expect(messages(r, 'error')).toBe('')
    const stage = r.input!.sequence.stages.find((s) => s.kind === 'responseSpectrum')
    expect(stage).toMatchObject({ kind: 'responseSpectrum', modes: 2, direction: 0, scaleFactor: 2, series: { kind: 'boundedPath', times: [0, 1, 4], useLast: true } })
  })
  it('rejects a missing or non-Path spectrum', () => {
    expect(messages(compileInputV1(model([]), history({})), 'error')).toMatch(/does not exist/)
    expect(messages(compileInputV1(model([{ kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1 } } }]), history({})), 'error')).toMatch(/must be a Path/)
  })
  it('warns that periods past a table without -useLast get no load', () => {
    expect(messages(compileInputV1(model([path({})]), history({})), 'warning')).toMatch(/no -useLast/)
  })
  it('exports eigen, modalProperties and one call per mode, with the scale in a copy of the spectrum (OpenSees ignores -scale)', () => {
    const py = exportScript(model([path({ '-useLast': true })]), history({ scale: 2 }), 'py')
    expect(py).toMatch(/ops\.eigen\(2\)\s+ops\.modalProperties\(\)/)
    expect(py).toContain("ops.timeSeries('Path', 2, '-values', 9, 4.5, 1.125, '-time', 0, 1, 4, '-factor', 2, '-useLast')")
    expect(py).toContain("ops.responseSpectrumAnalysis(2, 1, '-mode', 2)")
    expect(py).toContain("ops.remove('timeSeries', 2)")
    expect(py).not.toContain('-scale')
    expect(exportScript(model([path({ '-useLast': true })]), history({}), 'py')).toContain("ops.responseSpectrumAnalysis(1, 1, '-mode', 1)")
  })
})
