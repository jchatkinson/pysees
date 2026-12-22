import { describe, expect, it } from 'vitest'
import { emptyModel, type LoadAssignment, type Model } from '@/app/types/model'
import { applyModelWrites, type ModelWrite } from '@/app/lib/modelWrite'
import { callTool } from '@/app/lib/llm'
import { MemoryHost } from '@/app/lib/llm/memoryHost'
import { withAnalysisModel } from './analysisModel'
import { pierSupports, wallPiers } from './wallPiers'

const H = 3, E = 25e6
type Ends = Record<'P' | 'V2' | 'V3' | 'T' | 'M2' | 'M3', number>
interface Pier { name: string; areas: number[]; bottom: Ends; top: Ends }

/** Walls 3 m tall on plan lines [x0, y0, x1, y1], fixed along their base; `loads` are nodal loads on the corners at their tops, in pattern 1. */
function walls(lines: [number, number, number, number][], label: string | undefined, loads: [number, number, number[]][]): Model {
  const w: ModelWrite[] = [
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { secTag: 1, eMod: E, nu: 0.2, h: 0.2, rho: 0 }, children: [] } },
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    { kind: 'timeSeries', entity: { id: 2, tsType: 'Path', args: { type: 'Path', tag: 2, time: [0, 0.05, 10], values: [1, 3, 0.5], factor: 1 } } },
  ]
  const ids = new Map<string, number>()
  const node = (x: number, y: number, z: number) => {
    const k = `${x},${y},${z}`
    if (!ids.has(k)) { ids.set(k, ids.size + 1); w.push({ kind: 'node', entity: { id: ids.size, coords: [x, y, z] } }) }
    return ids.get(k)!
  }
  lines.forEach(([x0, y0, x1, y1], i) => w.push({ kind: 'element', entity: { id: 101 + i, eleType: 'area', nodes: [node(x0, y0, 0), node(x1, y1, 0), node(x1, y1, H), node(x0, y0, H)], args: { secTag: 1, meshSize: 1, ...(label ? { label } : {}), edgeSupports: [{ edge: 0, dofs: [1, 2, 3, 4, 5, 6] }] } } }))
  const children: LoadAssignment[] = loads.map(([x, y, values]) => ({ kind: 'load', args: { nodeTag: node(x, y, H), values } }))
  w.push({ kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1, fact: 1 }, children } })
  return applyModelWrites({ ...emptyModel(), config: { ndm: 3, ndf: 6 } }, w)
}

async function run(model: Model, blocks: unknown[]) {
  const h = new MemoryHost()
  h.ctx.project = { ...h.ctx.project, model }
  const call = async <T>(name: string, args: Record<string, unknown> = {}) => {
    const r = await callTool(h, name, args), text = r.content.find((c) => c.type === 'text')
    if (r.isError || !text || !('text' in text)) throw new Error(`${name}: ${JSON.stringify(r.content)}`)
    return JSON.parse(text.text) as T
  }
  await call('set_analysis', { blocks: [{ block: 'whole-model-recorder' }, ...blocks] })
  expect((await call<{ status: string }>('run')).status).toBe('done')
  return call
}
const gravity = { block: 'run-gravity-analysis', params: { patterns: [1], steps: 1, holdLoads: 'Yes' } }
const close = (got: Ends, want: Ends) => { for (const k of Object.keys(want) as (keyof Ends)[]) expect(got[k], k).toBeCloseTo(want[k], 3) }

describe('wall piers', () => {
  it('sum a wall to one P, V2, V3, T, M2, M3 that balance its loads, at its bottom and top', async () => {
    // A 4 m wall along X, its nodes given from +X to −X (axis 2 stays +X); 60 down, 10 along and 2 across at the corner x = 4.
    const call = await run(walls([[4, 0, 0, 0]], undefined, [[4, 0, [10, 2, -60, 0, 0, 0]]]), [gravity])
    const [p, ...rest] = (await call<{ piers: Pier[] }>('wall_forces')).piers
    expect(rest).toEqual([])
    expect(p.name).toBe('Wall 101')
    // About the middle of the edge the load sits at r = (2, 0, H) from the base's: M = r × F, axes 1, 2, 3 = Z, X, Y.
    close(p.top, { P: -60, V2: 10, V3: 2, T: 2 * 2, M2: 0, M3: 2 * 60 })
    close(p.bottom, { P: -60, V2: 10, V3: 2, T: 2 * 2, M2: -2 * H, M3: 10 * H + 2 * 60 })
  })

  it('walls with one label on a story act as one, along the longer direction', async () => {
    // An L: 4 m along Y and 2 m along X, meeting at the origin.
    const lines: [number, number, number, number][] = [[0, 0, 0, 4], [0, 0, 2, 0]], loads: [number, number, number[]][] = [[0, 4, [5, 20, -30, 0, 0, 0]], [2, 0, [0, 0, -12, 0, 0, 0]]]
    const model = walls(lines, 'CORE', loads), call = await run(model, [gravity])
    const { piers } = await call<{ piers: Pier[] }>('wall_forces')
    expect(piers.map((p) => [p.name, p.areas])).toEqual([['CORE', [101, 102]]])
    // Centroid of the L's base: (2·1, 4·2) / 6. Axes 1, 2, 3 = Z, Y, −X.
    const cx = 1 / 3, cy = 4 / 3
    const mx = (4 - cy) * -30 - H * 20 + (0 - cy) * -12, my = H * 5 - (0 - cx) * -30 - (2 - cx) * -12, mz = (0 - cx) * 20 - (4 - cy) * 5
    close(piers[0].bottom, { P: -42, V2: 20, V3: -5, T: mz, M2: my, M3: -mx })
    // Unlabelled, each is its own wall, and what they carry adds up to the same.
    const apart = (await (await run(walls(lines, undefined, loads), [gravity]))<{ piers: Pier[] }>('wall_forces')).piers
    expect(apart).toHaveLength(2)
    expect(apart[0].bottom.P + apart[1].bottom.P).toBeCloseTo(-42, 3)
    // The shared corner's reaction belongs to neither wall alone.
    const analysis = withAnalysisModel(model).model
    expect(pierSupports(wallPiers(model, analysis), analysis)[0]).toHaveLength(7)
  })

  it('a spectrum case sums each mode over the wall before combining, so the base shear is the run\'s', async () => {
    const model = walls([[0, 0, 4, 0]], undefined, [[4, 0, [0, 0, -1, 0, 0, 0]]])
    const top = [...model.nodes.values()].filter((n) => n.coords[2] === H).map((n) => n.id)
    const call = await run(applyModelWrites(model, top.map((nodeId, i) => ({ kind: 'mass' as const, entity: { nodeId, values: [20 + 30 * i, 20 + 30 * i, 0, 0, 0, 0] } }))),
      [gravity, { block: 'run-response-spectrum', params: { seriesTag: 2, direction: 'X', modes: 4 } }])
    const { sum } = await call<{ sum: Record<string, number> }>('reactions', { case: 'response-spectrum' })
    const [p] = (await call<{ piers: Pier[] }>('wall_forces', { case: 'response-spectrum' })).piers
    expect(sum.Fx).toBeGreaterThan(1)
    expect(p.bottom.V2 / sum.Fx).toBeCloseTo(1, 4)
    expect(Math.abs(p.bottom.P - Math.abs(sum.Fz))).toBeLessThan(1e-3 * sum.Fx)
    // A section cut just above the base combines the same way, in global and in its own axes (its V2 is along X).
    await call('section_cuts', { action: 'set', cuts: [{ name: 'base', kind: 'level', at: 0.01 }, { name: 'left half', kind: 'line', line: [[1, -1], [1, 1]] }] })
    type Cut = { force: number[]; moment: number[]; local: { force: number[]; moment: number[] }; crossing: { shells: number } }
    const [base, upright] = (await call<{ cuts: Cut[] }>('section_cuts', { action: 'results', case: 'response-spectrum' })).cuts
    expect(base.crossing.shells).toBe(4)
    expect(base.force[0] / sum.Fx).toBeCloseTo(1, 4)
    expect(base.local.force[1] / sum.Fx).toBeCloseTo(1, 4)
    expect(base.moment[1] / p.bottom.M3).toBeCloseTo(1, 4)
    expect(base.force[2]).toBeLessThan(1e-3 * sum.Fx)
    expect(upright.force.every((v) => v >= 0)).toBe(true)
    // A combination: the static case ± the spectrum.
    await call('combos', { action: 'set', combos: [{ name: 'E', factors: { 'static-load': 1, 'response-spectrum': 0.5 } }] })
    const [c] = (await call<{ piers: Pier[] }>('wall_forces', { combo: 'E' })).piers
    expect(c.bottom.V2 / (0.5 * sum.Fx)).toBeCloseTo(1, 4)
    const [e] = (await call<{ cuts: Cut[] }>('section_cuts', { action: 'results', combo: 'E', names: ['base'] })).cuts
    expect(e.force[0] / (0.5 * sum.Fx)).toBeCloseTo(1, 4)
    expect(e.force[2]).toBeCloseTo(c.bottom.P, 3)
  })
})
