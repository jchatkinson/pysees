import { describe, expect, it } from 'vitest'
import { emptyModel, type LoadAssignment, type Model } from '@/app/types/model'
import { applyModelWrites } from '@/app/lib/modelWrite'
import { DrawBatch } from '@/app/lib/editor/draw'
import { runCarapaceModal } from '@/app/lib/commands/carapaceRunner'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import { withDiaphragmMass } from './diaphragmMass'
import { withAnalysisModel } from './analysisModel'
import { callTool } from './llm'
import { MemoryHost } from './llm/memoryHost'

/** One storey, columns at (0,0), (6,0), (0,4), (6,4), 3 m tall; a rigid diaphragm at the top (retained node 9 at (3,2,3)) with unequal
 * lateral masses on the column tops, as a mass source makes them. */
function storey(): Model {
  const b = new DrawBatch({ ...emptyModel(), config: { ndm: 3, ndf: 6 } })
  const col = { eleType: 'ElasticBeamColumn', args: { A: 0.09, E: 2.5e7, G: 1e7, J: 1e-3, Iy: 6.75e-4, Iz: 6.75e-4 } }
  for (const [x, y] of [[0, 0], [6, 0], [0, 4], [6, 4]]) b.member(col, [x, y, 0], [x, y, 3])
  const base = [...b.model.nodes.values()].filter((n) => n.coords[2] === 0).map((n) => n.id), top = [...b.model.nodes.values()].filter((n) => n.coords[2] === 3).map((n) => n.id)
  for (const n of base) b.support(n, [1, 2, 3, 4, 5, 6])
  const m = [10, 20, 30, 40]
  return applyModelWrites(b.model, [
    { kind: 'node', entity: { id: 9, coords: [3, 2, 3] } },
    { kind: 'fix', entity: { nodeId: 9, dofs: [3, 4, 5] } },
    { kind: 'mpConstraint', entity: { id: 1, kind: 'rigidDiaphragm', args: { perpDirn: 3, rNodeTag: 9, cNodeTags: top } } },
    ...top.map((n, i) => ({ kind: 'mass' as const, entity: { nodeId: n, values: [m[i], m[i], 0, 0, 0, 0] } })),
  ])
}
const eigen: AnalysisHistory = { commands: [{ type: 'ANALYSIS_BLOCK', blockId: 'run-eigen-analysis', params: { modes: 3 } }], cursor: 0 }

describe('rigid diaphragm mass', () => {
  it('moves the in-plane mass to a retained node at the centre of mass, with the rotational inertia about it', () => {
    const m = withDiaphragmMass(storey()).model
    const c = m.mpConstraints.get(1)!, r = Number(c.args.rNodeTag)
    expect(r).not.toBe(9)
    expect(c.args.cNodeTags).toContain(9)
    // Masses 10 (0,0), 20 (6,0), 30 (0,4), 40 (6,4): centre (3.6, 2.8), I = Σ m r².
    expect(m.nodes.get(r)!.coords).toEqual([3.6, 2.8, 3])
    const I = [[0, 0, 10], [6, 0, 20], [0, 4, 30], [6, 4, 40]].reduce((s, [x, y, w]) => s + w * ((x - 3.6) ** 2 + (y - 2.8) ** 2), 0)
    expect(m.masses.get(r)!.values[0]).toBe(100)
    expect(m.masses.get(r)!.values[5]).toBeCloseTo(I, 9)
    expect([...m.masses.values()].filter((x) => x.nodeId !== r).every((x) => x.values[0] === 0 && x.values[1] === 0)).toBe(true)
    expect(m.fixes.get(r)!.dofs).toEqual([3, 4, 5])
  })

  it('lets Carapace run what it would otherwise reject, with OpenSees\' periods', () => {
    const { error, stages } = runCarapaceModal(withAnalysisModel(storey()).model, eigen)
    expect(error).toBeNull()
    const periods = stages[0].modes.map((md: { frequency: number }) => (2 * Math.PI) / md.frequency)
    // OpenSeesPy 3.8.0.0, the same model with the masses left on the column tops (constraints Transformation).
    expect(periods.map((t: number) => Number(t.toPrecision(6)))).toEqual(OPENSEES_PERIODS)
  })

  it('leaves a model without diaphragm mass alone', () => {
    const m = applyModelWrites(storey(), [...storey().masses.keys()].map((n) => ({ kind: 'mass' as const, entity: { nodeId: n, values: [0, 0, 5, 0, 0, 0] } })))
    expect(withDiaphragmMass(m).model).toBe(m)
  })
})

describe('story loads on a rigid diaphragm', () => {
  it('balance the reactions once, and "case only" after a spectrum case is that case\'s change', async () => {
    const h = new MemoryHost()
    const pattern = (id: number, children: LoadAssignment[]) => ({ kind: 'pattern' as const, entity: { id, patternType: 'Plain' as const, args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
    h.ctx.project = { ...h.ctx.project, model: applyModelWrites(storey(), [
      { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
      { kind: 'timeSeries', entity: { id: 2, tsType: 'Path', args: { type: 'Path', tag: 2, time: [0, 10], values: [1, 1], factor: 1 } } },
      pattern(1, [...storey().masses.keys()].map((n) => ({ kind: 'load' as const, args: { nodeTag: n, values: [0, 0, -100, 0, 0, 0] } }))),
      pattern(2, [{ kind: 'diaphragmLoad', args: { nodeTag: 9, fx: 50, fy: 0, mz: 0 } }]),
    ]) }
    const gravity = (p: number) => ({ block: 'run-gravity-analysis', params: { patterns: [p], steps: 1, holdLoads: 'Yes' } })
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await callTool(h, name, args), text = r.content.find((c) => c.type === 'text')
      if (r.isError || !text || !('text' in text)) throw new Error(`${name}: ${JSON.stringify(r.content)}`)
      return JSON.parse(text.text) as { status: string; sum: Record<string, number> }
    }
    await call('set_analysis', { blocks: [{ block: 'whole-model-recorder' }, gravity(1), { block: 'run-response-spectrum', params: { seriesTag: 2, direction: 'X', modes: 3 } }, gravity(2)] })
    expect((await call('run')).status).toBe('done')
    const total = (await call('reactions', { case: 'static-load-2' })).sum, own = (await call('reactions', { case: 'static-load-2', caseOnly: true })).sum
    expect(total.Fx).toBeCloseTo(-50, 3); expect(total.Fz).toBeCloseTo(400, 3)
    expect(own.Fx).toBeCloseTo(-50, 3); expect(own.Fz).toBeCloseTo(0, 3)
  })
})

const OPENSEES_PERIODS = [0.797031, 0.72552, 0.595127]
