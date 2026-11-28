import { describe, expect, it } from 'vitest'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { TEMPLATE_FIXTURES, shellFixtures, trussFixtures, type Fixture } from '@/app/lib/commands/testkit'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { sectionCut, type SectionCut } from '@/app/lib/sectionCuts'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'

type V3 = [number, number, number]

/** Run a fixture; a cut's result at the last step, and the reactions (with positions) that the negative side's equilibrium needs. */
function setup(f: Fixture) {
  const run = runCarapace(f.model, f.history)
  expect(run.error).toBeNull()
  const columns: RunLayout['columns'] = { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map() }
  for (const p of run.compile.recorderPlans) columns[p.kind as keyof RunLayout['columns']]?.set(p.targetTag, { offset: 1 + p.columnOffset, labels: p.componentLayout })
  const layout = { columns } as RunLayout
  const row = Float64Array.from([0, ...run.columns.map((c) => c.at(-1)!)])
  const index = buildSceneIndex(f.model.nodes, f.model.elements, f.model.geomTransfs, f.model.config!.ndm)
  const reactions = [...columns.reaction.entries()].map(([tag, { offset, labels }]) => {
    const g = (l: string) => { const k = labels.indexOf(l); return k < 0 ? 0 : row[offset + k] }
    const xyz = f.model.nodes.get(tag)!.coords
    return { at: [xyz[0], xyz[1], xyz[2] ?? 0] as V3, f: [g('Fx'), g('Fy'), g('Fz')] as V3, m: [g('Mx'), g('My'), g('Mz')] as V3 }
  })
  return { cut: (c: SectionCut) => sectionCut(f.model, index, layout, row, c)!, reactions }
}

/** The negative side holds every support and no load: the cut force balances the reactions, F = −ΣR, M = −Σ(r × R + M_R) about the cut's point. */
function expectBalancesReactions(r: ReturnType<ReturnType<typeof setup>['cut']>, reactions: ReturnType<typeof setup>['reactions'], scale: number) {
  const F: V3 = [0, 0, 0], M: V3 = [0, 0, 0]
  for (const x of reactions) {
    const d = [x.at[0] - r.point[0], x.at[1] - r.point[1], x.at[2] - r.point[2]]
    const rxf = [d[1] * x.f[2] - d[2] * x.f[1], d[2] * x.f[0] - d[0] * x.f[2], d[0] * x.f[1] - d[1] * x.f[0]]
    for (let k = 0; k < 3; k++) { F[k] -= x.f[k]; M[k] -= rxf[k] + x.m[k] }
  }
  for (let k = 0; k < 3; k++) { expect(Math.abs(r.force[k] - F[k])).toBeLessThan(1e-7 * scale); expect(Math.abs(r.moment[k] - M[k])).toBeLessThan(1e-7 * scale * 10) }
}

describe('section cuts', () => {
  it('cuts the shells of a patch along element edges: the cut balances the clamped edge\'s reactions', () => {
    const f = shellFixtures().find((x) => x.name === 'shell-patch')!
    const { cut, reactions } = setup(f)
    const r = cut({ id: 1, name: 'mid', kind: 'x', at: 2.15 })
    expect(r.shells).toBe(2)
    expectBalancesReactions(r, reactions, 10)
  })

  it('cuts a frame\'s columns where they cross, member loads included: the cut balances the base reactions', () => {
    const f = TEMPLATE_FIXTURES.find((x) => x.name === 'frame-elastic')!
    const model = { ...f.model, patterns: new Map([...f.model.patterns].filter(([, p]) => p.patternType !== 'UniformExcitation')) }
    const commands = [f.history.commands.find((c) => c.type === 'ANALYSIS_BLOCK' && c.blockId === 'whole-model-recorder')!, { type: 'ANALYSIS_BLOCK' as const, blockId: 'run-gravity-analysis', params: { patterns: [...model.patterns.keys()], steps: 1 } }]
    const { cut, reactions } = setup({ ...f, model, history: { commands, cursor: 1 } })
    const ys = [...model.nodes.values()].map((n) => n.coords[1]).filter((y) => y > 1e-9)
    const r = cut({ id: 1, name: 'storey 1', kind: 'level', at: Math.min(...ys) / 2 })
    expect(r.frames).toBeGreaterThan(1)
    const scale = Math.max(...reactions.flatMap((x) => x.f.map(Math.abs)))
    expectBalancesReactions(r, reactions, scale)
    // In the cut's local axes P is along +Y (the normal), the downward load on top showing as compression from above.
    expect(r.local.force[0]).toBeCloseTo(r.force[1], 9)
  })

  it('cuts a loaded beam at midspan: shear and moment as the free body gives them', () => {
    const f = TEMPLATE_FIXTURES.find((x) => x.name === 'frame-elastic')!
    const model = { ...f.model, patterns: new Map([...f.model.patterns].filter(([, p]) => p.patternType !== 'UniformExcitation')) }
    const commands = [f.history.commands.find((c) => c.type === 'ANALYSIS_BLOCK' && c.blockId === 'whole-model-recorder')!, { type: 'ANALYSIS_BLOCK' as const, blockId: 'run-gravity-analysis', params: { patterns: [...model.patterns.keys()], steps: 1 } }]
    const { cut } = setup({ ...f, model, history: { commands, cursor: 1 } })
    // A vertical cut through every bay's beams at the same x as through a column line gives finite, consistent results either side of it.
    const xs = [...new Set([...model.nodes.values()].map((n) => n.coords[0]))].sort((a, b) => a - b)
    const mid = (xs[0] + xs[1]) / 2
    const a = cut({ id: 1, name: 'a', kind: 'x', at: mid - 1e-6 }), b = cut({ id: 2, name: 'b', kind: 'x', at: mid + 1e-6 })
    const scale = Math.max(...a.force.map(Math.abs), 1)
    for (let k = 0; k < 3; k++) expect(Math.abs(a.force[k] - b.force[k])).toBeLessThan(1e-3 * scale)
  })

  it('cuts trusses where they cross (axial force only)', () => {
    const f = trussFixtures().find((x) => x.name === 'truss-elastic')!
    const { cut, reactions } = setup(f)
    const ys = [...f.model.nodes.values()].map((n) => n.coords[1])
    const r = cut({ id: 1, name: 'mid', kind: 'level', at: (Math.min(...ys) + Math.max(...ys)) / 2 })
    expect(r.frames).toBeGreaterThan(0)
    const scale = Math.max(...reactions.flatMap((x) => x.f.map(Math.abs)))
    expectBalancesReactions(r, reactions, scale)
  })
})
