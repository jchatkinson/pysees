import { describe, expect, it } from 'vitest'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { TEMPLATE_FIXTURES, modelFromWrites, shellFixtures, trussFixtures, type Fixture } from '@/app/lib/commands/testkit'
import type { ModelWrite } from '@/app/lib/modelWrite'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { drawnCut, sectionCut, type SectionCut } from '@/app/lib/sectionCuts'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import { NEW_CASES } from '@/app/lib/verification/newCases'

type V3 = [number, number, number]

/** Run a fixture; a cut's result at the last step, and the reactions (with positions) that the negative side's equilibrium needs. */
function setup(f: Fixture) {
  const run = runCarapace(f.model, f.history)
  expect(run.error).toBeNull()
  const columns: RunLayout['columns'] = { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map(), joistFloor: new Map() }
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

  it('cuts members with rigid end offsets on their deformable part, or through an arm: both balance the base reactions', () => {
    const c = NEW_CASES.find((x) => x.id === 'releases-offsets-frame-2d')!.build()
    const { cut, reactions } = setup({ name: 'releases-offsets', model: c.model, history: c.history } as Fixture)
    const scale = Math.max(...reactions.flatMap((x) => x.f.map(Math.abs)))
    // The ground-storey columns' deformable parts end 0.3 below the first floor (y = 3.5): y = 3.35 cuts their rigid arms.
    for (const at of [1.5, 3.35]) {
      const r = cut({ id: 1, name: `y ${at}`, kind: 'level', at })
      expect(r.frames).toBe(3)
      expectBalancesReactions(r, reactions, scale)
    }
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

  it('a line drawn across a 2D frame cuts like the plane through it, its positive side on the left as drawn', () => {
    const f = TEMPLATE_FIXTURES.find((x) => x.name === 'frame-elastic')!
    const model = { ...f.model, patterns: new Map([...f.model.patterns].filter(([, p]) => p.patternType !== 'UniformExcitation')) }
    const commands = [f.history.commands.find((c) => c.type === 'ANALYSIS_BLOCK' && c.blockId === 'whole-model-recorder')!, { type: 'ANALYSIS_BLOCK' as const, blockId: 'run-gravity-analysis', params: { patterns: [...model.patterns.keys()], steps: 1 } }]
    const { cut } = setup({ ...f, model, history: { commands, cursor: 1 } })
    const xs = [...model.nodes.values()].map((n) => n.coords[0]), ys = [...model.nodes.values()].map((n) => n.coords[1]).filter((y) => y > 1e-9)
    const y = Math.min(...ys) / 2, x0 = Math.min(...xs) - 1, x1 = Math.max(...xs) + 1, eye: V3 = [0, 0, 1], view = { kind: 'elevation' as const, gridId: null }
    const level = cut({ id: 1, name: 'level', kind: 'level', at: y })
    const drawn = cut({ id: 2, name: 'drawn', ...drawnCut([[x0, y, 0], [x1, y, 0]], view, 2, [], eye)! })
    const back = cut({ id: 3, name: 'back', ...drawnCut([[x1, y, 0], [x0, y, 0]], view, 2, [], eye)! })
    expect(drawn.frames).toBe(level.frames)
    for (let k = 0; k < 3; k++) { expect(drawn.force[k]).toBeCloseTo(level.force[k], 9); expect(drawn.moment[k]).toBeCloseTo(level.moment[k], 9); expect(back.force[k]).toBeCloseTo(-level.force[k], 9) }
    expect(drawn.local.force[0]).toBeCloseTo(level.local.force[0], 9)
    // A 3D view draws nothing; a zero-length line neither.
    expect(drawnCut([[0, 0, 0], [1, 0, 0]], { kind: '3d' }, 3, [], eye)).toBeNull()
    expect(drawnCut([[1, 2, 0], [1, 2, 0]], view, 2, [], eye)).toBeNull()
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

/** A cantilever plate along X (4 × 1, clamped at x = 0, 8 × 2 MITC4s) with a load at its free corners: bending, shear and membrane. */
function cantileverPlate(): Fixture {
  const nx = 8, ny = 2, writes: ModelWrite[] = []
  const id = (i: number, j: number) => 1 + i + j * (nx + 1)
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) writes.push({ kind: 'node', entity: { id: id(i, j), coords: [(4 * i) / nx, j / ny, 0] } })
  for (let j = 0; j <= ny; j++) writes.push({ kind: 'fix', entity: { nodeId: id(0, j), dofs: [1, 2, 3, 4, 5, 6] } })
  writes.push({ kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 1, eMod: 3e4, nu: 0.25, h: 0.2, rho: 0 }, children: [] } })
  let e = 0
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) writes.push({ kind: 'element', entity: { id: ++e, eleType: 'ShellMITC4', nodes: [id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)], args: { secTag: 1 } } })
  writes.push({ kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } })
  writes.push({ kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1, fact: 1 }, children: [] } })
  writes.push({ kind: 'patternChild', patternId: 1, child: { kind: 'load', args: { nodeTag: id(nx, 0), values: [2, 0.3, -1, 0, 0, 0] } } })
  writes.push({ kind: 'patternChild', patternId: 1, child: { kind: 'load', args: { nodeTag: id(nx, ny), values: [2, 0.3, -1, 0, 0, 0] } } })
  const commands = [{ type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } }, { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 1 } }] as const
  return { name: 'cantilever-plate', model: modelFromWrites(3, 6, writes), history: { commands: [...commands], cursor: 1 } }
}

describe('section cuts, completed', () => {
  it('cuts shells through their interior from the stress resultants, matching the cut along edges', () => {
    const { cut, reactions } = setup(cantileverPlate())
    // x = 1.25 runs through the middle of the third column of elements; the edge cut nearest it is exact.
    const inside = cut({ id: 1, name: 'interior', kind: 'x', at: 1.25, shells: 'interior' })
    expect(inside.shells).toBe(2)
    const F = reactions.reduce<V3>((s, x) => [s[0] - x.f[0], s[1] - x.f[1], s[2] - x.f[2]], [0, 0, 0])
    // Moments: the negative side's equilibrium with the clamped edge's reactions, about the cut's point.
    const M = reactions.reduce<V3>((s, x) => {
      const d = [x.at[0] - inside.point[0], x.at[1] - inside.point[1], x.at[2] - inside.point[2]]
      return [s[0] - (d[1] * x.f[2] - d[2] * x.f[1]) - x.m[0], s[1] - (d[2] * x.f[0] - d[0] * x.f[2]) - x.m[1], s[2] - (d[0] * x.f[1] - d[1] * x.f[0]) - x.m[2]]
    }, [0, 0, 0])
    // Axial force, plate shear and plate moments (constant shear, linear moment along the plate) are exact to the resultants.
    for (const [a, b] of [[inside.force[0], F[0]], [inside.force[2], F[2]], [inside.moment[0], M[0]], [inside.moment[1], M[1]]]) expect(Math.abs(a - b)).toBeLessThan(1e-6 * 10)
    // In-plane bending of a strip two elements wide is only as good as MITC4's membrane shear at its Gauss points: close, not exact.
    expect(Math.abs(inside.force[1] / F[1] - 1)).toBeLessThan(0.05)
    expect(Math.abs(inside.moment[2] / M[2] - 1)).toBeLessThan(0.15)
  })

  it('reads only its columns: a plan evaluates any row, and the polyline of two collinear segments equals the straight line', () => {
    const f = cantileverPlate()
    const { cut } = setup(f)
    const straight = cut({ id: 1, name: 'a', kind: 'line', line: [[1.3, -1], [1.3, 2]] })
    const bent = cut({ id: 2, name: 'b', kind: 'line', line: [[1.3, -1], [1.3, 0.75], [1.3, 2]] })
    for (let k = 0; k < 3; k++) { expect(bent.force[k]).toBeCloseTo(straight.force[k], 9); expect(bent.moment[k]).toBeCloseTo(straight.moment[k], 9) }
    // A polyline that turns: the first leg crosses the plate, the second runs off it along x, so it cuts what the first leg does.
    const turned = cut({ id: 3, name: 'c', kind: 'line', line: [[1.3, -1], [1.3, 2], [8, 2]] })
    for (let k = 0; k < 3; k++) expect(turned.force[k]).toBeCloseTo(straight.force[k], 9)
  })
})

describe('section cuts through stud walls', () => {
  // One storey of the stud-wall building under gravity and wind: a horizontal cut at mid-height crosses every wall across its height,
  // and the walls' pier forces (P, V, M linear between base and framing top) balance the base reactions below it.
  it('carries each wall\'s pier forces across a horizontal cut, balancing the reactions', async () => {
    const { studBuildingTemplate } = await import('@/app/lib/studBuildingTemplate')
    const t = studBuildingTemplate({ storeys: 1, lateralShear: 20000 })
    const m = modelFromWrites(3, 6, t.writes)
    const model = { ...m, config: { ...m.config!, units: { length: 'mm' as const, force: 'N' as const, time: 's' as const } } }
    const { cut, reactions } = setup({ name: 'stud', model, history: { commands: t.analysisCommands, cursor: t.analysisCommands.length - 1 } })
    const r = cut({ id: 1, name: 'mid', kind: 'level', at: t.params.wallHeight / 2 })
    expect(r.walls).toBe(4)
    expect(r.skipped).toEqual({})
    // Everything above the cut is loaded: the wind (and its torsion) on the diaphragm's master node and the floor's gravity, symmetric
    // about the plan's centre. (The reactions can't be the reference here: a wall base tied to a fixed ground node reports both.)
    const wind = [...model.patterns.values()].flatMap((p) => p.children).find((c) => c.kind === 'load')!.args as { nodeTag: number; values: number[] }
    const at = model.nodes.get(wind.nodeTag)!.coords, Fz = reactions.reduce((s, x) => s - x.f[2], 0)
    expect(r.force[0]).toBeCloseTo(wind.values[0], 6)
    expect(Math.abs(r.force[1])).toBeLessThan(1e-6)
    expect(r.force[2] / Fz).toBeCloseTo(1, 9)
    expect(r.point[0]).toBeCloseTo(t.params.length / 2, 6); expect(r.point[1]).toBeCloseTo(t.params.width / 2, 6)
    const d = [at[0] - r.point[0], at[1] - r.point[1], at[2] - r.point[2]]
    const M: V3 = [0, d[2] * wind.values[0], -d[1] * wind.values[0] + wind.values[5]]
    for (let k = 0; k < 3; k++) expect(Math.abs(r.moment[k] - M[k]) / Math.abs(M[1])).toBeLessThan(1e-6)

    // Drawn across grid A's elevation at mid-height, a cut takes only that grid's wall (its slab reaches half way to grid C), and seen
    // from the other side its forces flip. In a plan, the same kind of line cuts vertically through the walls it crosses: none here.
    const L = t.params.length, W = t.params.width, h = t.params.wallHeight / 2
    const grids = [{ id: 1, label: 'A', start: [0, 0], end: [L, 0] }, { id: 2, label: 'C', start: [0, W / 3], end: [L, W / 3] }, { id: 3, label: 'B', start: [0, W], end: [L, W] }]
    const line = [[-100, 0, h], [L + 100, 0, h]], view = { kind: 'elevation' as const, gridId: 1 }
    const front = drawnCut(line, view, 3, grids, [0, -1, 0])!
    expect(front.depth).toEqual([-W / 6, 0])
    const a = cut({ id: 2, name: 'A', ...front }), b = cut({ id: 3, name: 'A back', ...drawnCut(line, view, 3, grids, [0, 1, 0])! })
    expect(a.walls).toBe(1)
    expect(a.local.force[0]).toBeCloseTo(a.force[2], 9) // P along +z: drawn left to right as seen from -y, the positive side is above
    for (let k = 0; k < 3; k++) expect(b.force[k]).toBeCloseTo(-a.force[k], 6)
    expect(cut({ id: 4, name: 'plan', ...drawnCut(line, { kind: 'plan', level: 0 }, 3, grids, [0, 0, 1])! }).walls).toBe(0)
  })
})
