import { describe, expect, it } from 'vitest'
import type { ModelWrite } from '@/app/lib/modelWrite'
import type { Model } from '@/app/types/model'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { compareRuns } from '@/app/lib/commands/comparison'
import { opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'
import { exportScript } from '@/app/lib/exportScript'
import { withAnalysisModel } from './analysisModel'
import { tributaryAreas } from './soilSprings'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { shellNodalValues } from './shellContour'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'

const history: AnalysisHistory = { commands: [{ type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } }, { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 1 } }], cursor: 1 }
const pattern = (children: Record<string, unknown>[]): ModelWrite[] => [
  { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1 } } },
  { kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1 }, children: children as never } },
]
/** The final value of node `id`'s displacement component `k`. */
const disp = (run: ReturnType<typeof runCarapace>, id: number, k: number) => run.columns[run.compile.recorderPlans.find((p) => p.kind === 'disp' && p.targetTag === id)!.columnOffset + k].at(-1)!

describe('tributary areas', () => {
  it('gives a quarter of a parallelogram to each corner, a third of a triangle, and sums to the area of a distorted quad', () => {
    expect(tributaryAreas([[0, 0, 0], [2, 0, 0], [3, 1, 0], [1, 1, 0]])).toEqual([0.5, 0.5, 0.5, 0.5].map(() => expect.closeTo(0.5, 12)))
    expect(tributaryAreas([[0, 0, 0], [3, 0, 0], [0, 2, 0]])).toEqual([1, 1, 1])
    const w = tributaryAreas([[0, 0, 0], [4, 0, 0], [3, 3, 0], [0, 2, 0]])
    expect(w.reduce((s, x) => s + x, 0)).toBeCloseTo(9, 12)
    expect(w[2]).toBeGreaterThan(w[0])
  })
})

describe('soil springs on an area', () => {
  /** A 4 × 3 slab area (mesh 1) on springs ks, its corners held in plan, under a uniform pressure q (down). */
  const slab = (behavior: 'linear' | 'compression', q = -10, ks = 2000): Model => modelFromWrites(3, 6, [
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 1, eMod: 30e6, nu: 0.2, h: 0.3, rho: 0 }, children: [] } },
    ...([[0, 0], [4, 0], [4, 3], [0, 3]] as const).map(([x, y], i): ModelWrite => ({ kind: 'node', entity: { id: i + 1, coords: [x, y, 0] } })),
    ...[1, 2, 3, 4].map((n): ModelWrite => ({ kind: 'fix', entity: { nodeId: n, dofs: [1, 2, 6] } })),
    { kind: 'element', entity: { id: 1, eleType: 'area', nodes: [1, 2, 3, 4], args: { secTag: 1, meshSize: 1, soil: { k: ks, behavior } } } },
    ...pattern([{ kind: 'eleLoad', args: { eleTags: [1], loadType: 'Shell pressure', pressure: q } }]),
  ])

  it('puts one spring at each mesh node, sized by its tributary area', () => {
    const r = withAnalysisModel(slab('linear'))
    const springs = [...r.model.elements.values()].filter((e) => e.eleType === 'zeroLength')
    expect(springs).toHaveLength(20)
    expect(springs.every((e) => e.args.springOf === 1 && JSON.stringify(e.args.dir) === '[3]')).toBe(true)
    const k = springs.map((e) => Number(r.model.materials.get((e.args.mat as number[])[0])!.args.e)).sort((a, b) => a - b)
    // Corners a quarter of a 1 × 1 cell, edges a half, inside a whole: k × area.
    expect(k.filter((v) => v === 500)).toHaveLength(4)
    expect(k.filter((v) => v === 1000)).toHaveLength(10)
    expect(k.filter((v) => v === 2000)).toHaveLength(6)
    expect(k.reduce((s, v) => s + v, 0)).toBeCloseTo(2000 * 12, 9)
    expect([...r.model.fixes.values()].filter((f) => f.dofs.length === 6)).toHaveLength(20)
  })

  it('settles uniformly by q / ks under a uniform pressure, both ways and compression only', () => {
    for (const behavior of ['linear', 'compression'] as const) {
      const m = slab(behavior), run = runCarapace(m, history)
      expect(run.error).toBeNull()
      expect(run.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
      const analysis = withAnalysisModel(m).model
      const mid = [...analysis.nodes.values()].find((n) => n.coords[0] === 2 && n.coords[1] === 1)!
      expect(disp(run, mid.id, 2) / (-10 / 2000)).toBeCloseTo(1, 9)
      expect(disp(run, 1, 2) / (-10 / 2000)).toBeCloseTo(1, 9)
    }
  })

  it('contours the bearing pressure: q at every node under a uniform pressure', () => {
    for (const [q, want] of [[-10, 10]] as const) {
      const m = slab('compression', q), run = runCarapace(m, history), analysis = withAnalysisModel(m).model
      const columns: RunLayout['columns'] = { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map(), joistFloor: new Map() }
      for (const p of run.compile.recorderPlans) columns[p.kind as keyof RunLayout['columns']]?.set(p.targetTag, { offset: 1 + p.columnOffset, labels: p.componentLayout })
      const row = Float64Array.from([0, ...run.columns.map((c) => c.at(-1)!)])
      const index = buildSceneIndex(analysis.nodes, analysis.elements, analysis.geomTransfs, 3)
      const out = new Float32Array(index.nodeIds.length), counts = new Uint16Array(index.nodeIds.length)
      const range = shellNodalValues(index, { columns } as RunLayout, row, 'q', out, counts)
      expect(index.bearing).toHaveLength(20)
      expect(run.error).toBeNull()
      expect(range!.min).toBeCloseTo(want, 6)
      expect(range!.max).toBeCloseTo(want, 6)
    }
  })

  it.skipIf(!opensesAvailable)('agrees with OpenSees running the exported springs', () => {
    const m = slab('linear'), run = runCarapace(m, history), os = runOpenSees(exportScript(m, history, 'py'))
    expect(os.failures, os.stderr).toEqual([])
    const cmp = compareRuns(withAnalysisModel(m).model, run, os.files)
    expect(cmp.compared.disp).toBeGreaterThan(0)
    expect(cmp.maxRel.disp).toBeLessThan(1e-5)
    expect(cmp.maxRel.reaction).toBeLessThan(1e-5)
  })
})

describe('soil springs on a member', () => {
  // Hetényi's infinite beam on an elastic foundation under a point load: w₀ = Pλ / 2k and M₀ = P / 4λ, λ = (k / 4EI)^¼. A 60 long
  // beam (about 13 / λ) meshed at compile into 0.25 pieces, the load at its middle.
  const E = 1e4, I = 1, k = 100, P = 10, lambda = (k / (4 * E * I)) ** 0.25
  const beam = (): Model => modelFromWrites(2, 3, [
    { kind: 'node', entity: { id: 1, coords: [0, 0] } }, { kind: 'node', entity: { id: 2, coords: [30, 0] } }, { kind: 'node', entity: { id: 3, coords: [60, 0] } },
    { kind: 'fix', entity: { nodeId: 2, dofs: [1] } },
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } },
    ...[[1, 1, 2], [2, 2, 3]].map(([id, i, j]): ModelWrite => ({ kind: 'element', entity: { id, eleType: 'ElasticBeamColumn', nodes: [i, j], args: { A: 1, E, Iz: I, transfTag: 1, autoMesh: { maxLength: 0.25 }, soil: { k, behavior: 'linear', dir: 'y' } } } })),
    ...pattern([{ kind: 'load', args: { nodeTag: 2, values: [0, -P, 0] } }]),
  ])

  it("matches Hetényi's infinite beam", () => {
    const m = beam(), run = runCarapace(m, history)
    expect(run.error).toBeNull()
    expect(run.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const w0 = (P * lambda) / (2 * k)
    expect(disp(run, 2, 1) / -w0).toBeCloseTo(1, 2)
    // The moment under the load from the piece just left of it (its end j).
    const left = [...withAnalysisModel(m).model.elements.values()].find((e) => e.nodes[1] === 2 && e.eleType === 'ElasticBeamColumn')!
    const plan = run.compile.recorderPlans.find((p) => p.kind === 'force' && p.targetTag === left.id)!
    const M = run.columns[plan.columnOffset + plan.componentLayout.indexOf('Mj')].at(-1)!
    expect(Math.abs(M) / (P / (4 * lambda))).toBeCloseTo(1, 2)
  })
})
