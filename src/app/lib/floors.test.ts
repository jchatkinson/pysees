import { describe, expect, it } from 'vitest'
import type { ModelWrite } from '@/app/lib/modelWrite'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { floorFramingBoxes, floorJoists, type JoistFloorArgs } from './floors'
import { joistDiagrams, joistFloorBearing, segmentMoment, type JoistResult } from './joistFloors'
import type { Model } from '@/app/types/model'

// Three walls along Y under the floor (x = 0, 4000, 8000; 6000 long, top at z = 2440), and an L-shaped floor whose joists run along X.
function lFloor(angle = 0, spacing = 400) {
  const writes: ModelWrite[] = []
  let n = 0
  const node = (x: number, y: number, z: number) => { writes.push({ kind: 'node', entity: { id: ++n, coords: [x, y, z] } }); return n }
  const wall = (id: number, x: number) => {
    const ids = [node(x, 0, 0), node(x, 6000, 0), node(x, 6000, 2440), node(x, 0, 2440)]
    writes.push({ kind: 'element', entity: { id, eleType: 'studWall', nodes: ids, args: {} } })
  }
  wall(1, 0); wall(2, 4000); wall(3, 8000)
  const outline = [[0, 0], [8000, 0], [8000, 3000], [4000, 3000], [4000, 6000], [0, 6000]].map(([x, y]) => node(x, y, 2440))
  const args: JoistFloorArgs = { angle, spacing, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple' }
  writes.push({ kind: 'element', entity: { id: 10, eleType: 'joistFloor', nodes: outline, args: args as unknown as Record<string, unknown> } })
  const model = modelFromWrites(3, 6, writes)
  return { ...model, config: { ...model.config!, units: { length: 'mm' as const, force: 'N' as const, time: 's' as const } } }
}

// Each joist's load per unit pressure × its length, summed over a floor's exported joists: the floor's area.
async function exportedArea(m: Model, floor = 10) {
  const { withJoistElements, floorJoistLoads } = await import('./joistElements')
  const j = withJoistElements(m), len = (id: number) => { const [p, q] = j.model.elements.get(id)!.nodes.map((n) => j.model.nodes.get(n)!.coords); return Math.hypot(q[0] - p[0], q[1] - p[1]) }
  return (floorJoistLoads(j.model.elements.get(floor)) ?? []).reduce((sum, g) => sum + g.q * g.eleTags.reduce((l, id) => l + len(id), 0), 0)
}

describe('joist floors', () => {
  // Each joist spans edge to edge of the L and bears on the walls it crosses there (Carapace's takedown on rigid supports).
  it('takes an L-shaped floor down to the walls under it', () => {
    const { problems, joists, takedown } = joistFloorBearing(lFloor(0, 375), 10)
    expect(problems).toEqual([])
    expect(joists).toBe(17)
    expect([...takedown.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(8000 * 3000 + 4000 * 3000, 3)
    // Wall 3 (x = 8000) carries half the 4000-wide span over the 3000-deep wing only.
    expect(takedown.get(3)).toBeCloseTo(2000 * 3000, 3)
  })

  it('reports joists with fewer than two bearing walls', () => {
    const { problems } = joistFloorBearing(lFloor(90), 10)
    expect(problems[0]).toMatchObject({ severity: 'error', message: expect.stringMatching(/fewer than two support lines/) })
  })
})

describe('floor framing for drawing', () => {
  // L floor, joists along X every 375 mm from y = 0 to 6000: 17 joist lines, the one on the wing's edge (y = 3000) spanning the wider side,
  // as Carapace lays them out. Rims on the three edges no wall carries.
  it('lays joists across the outline and rims on edges without a wall', () => {
    const model = lFloor(0, 375)
    const e = model.elements.get(10)!
    expect(floorJoists(model, e)!.lines).toHaveLength(17)
    const fr = floorFramingBoxes(model, { ...e, args: { ...e.args, subfloor: 19 } })!
    const joists = fr.boxes.filter((b) => b.part === 'joist'), rims = fr.boxes.filter((b) => b.part === 'rim')
    expect(joists).toHaveLength(17)
    expect(joists.map((b) => b.s1 - b.s0)).toEqual([...Array(9).fill(8000), ...Array(8).fill(4000)])
    for (const b of joists) { expect(b.z1).toBeCloseTo(2440 - 19, 9); expect(b.z1 - b.z0).toBeCloseTo(235, 9); expect(b.t1 - b.t0).toBeCloseTo(38, 9) }
    expect(rims).toHaveLength(3)
    // Every rim lies inside the outline.
    for (const r of rims) expect([r.t0, r.t1].every((t) => t >= -1e-9 && t <= 6000 + 1e-9)).toBe(true)
    expect(fr.slab).toMatchObject({ z0: 2421, z1: 2440 })
  })

  // A joist floor between a wall (x = 0) and a beam (x = 4000) with a 1000 overhang past the beam: lever-rule shares, the beam split
  // where the joists cross it.
  it('bears on beams: lever-rule reactions', () => {
    const writes: ModelWrite[] = []
    let n = 0
    const node = (x: number, y: number, z: number) => { writes.push({ kind: 'node', entity: { id: ++n, coords: [x, y, z] } }); return n }
    const w = [node(0, 0, 0), node(0, 2000, 0), node(0, 2000, 2440), node(0, 0, 2440)]
    writes.push({ kind: 'element', entity: { id: 1, eleType: 'studWall', nodes: w, args: {} } })
    const b0 = node(4000, 0, 2440), b1 = node(4000, 2000, 2440)
    writes.push({ kind: 'element', entity: { id: 2, eleType: 'ElasticBeamColumn', nodes: [b0, b1], args: {} } })
    const outline = [[0, 0], [5000, 0], [5000, 2000], [0, 2000]].map(([x, y]) => node(x, y, 2440))
    const args: JoistFloorArgs = { angle: 0, spacing: 400, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple' }
    writes.push({ kind: 'element', entity: { id: 10, eleType: 'joistFloor', nodes: outline, args: args as unknown as Record<string, unknown> } })
    const { problems, takedown } = joistFloorBearing(modelFromWrites(3, 6, writes), 10)
    expect(problems).toEqual([])
    // Per unit width: span 4000, overhang 1000 → beam 5000·2500/4000, wall the rest.
    const beam = 5000 * 2500 / 4000 * 2000, wall = 5000 * 2000 - beam
    expect(takedown.get(1)).toBeCloseTo(wall, 3)
    expect(takedown.get(2)).toBeCloseTo(beam, 3)
  })
})

describe('skewed bearing walls', () => {
  // Joists along X from a wall at x = 0 to a wall skewed from (4000, 0) to (6000, 6000): each strip spans 4000 + y/3 and bears half on each.
  it('bears each joist where it crosses the skewed wall', () => {
    const writes: ModelWrite[] = []
    let n = 0
    const node = (x: number, y: number, z: number) => { writes.push({ kind: 'node', entity: { id: ++n, coords: [x, y, z] } }); return n }
    const wall = (id: number, a: [number, number], b: [number, number]) => writes.push({ kind: 'element', entity: { id, eleType: 'studWall', nodes: [node(...a, 0), node(...b, 0), node(...b, 2440), node(...a, 2440)], args: {} } })
    wall(1, [0, 0], [0, 6000]); wall(2, [4000, 0], [6000, 6000])
    const outline = [[0, 0], [4000, 0], [6000, 6000], [0, 6000]].map(([x, y]) => node(x, y, 2440))
    const args: JoistFloorArgs = { angle: 0, spacing: 400, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple' }
    writes.push({ kind: 'element', entity: { id: 10, eleType: 'joistFloor', nodes: outline, args: args as unknown as Record<string, unknown> } })
    const { problems, takedown } = joistFloorBearing(modelFromWrites(3, 6, writes), 10)
    expect(problems).toEqual([])
    const each = (4000 + 6000) / 2 * 6000 / 2
    // Half each to within a few parts in 10⁴: near the skewed edge a joist's band reaches past its own end, so its load is not quite
    // uniform along it (Carapace loads each joist with its band's chords); the total is exact.
    for (const id of [1, 2]) expect(takedown.get(id)! / each).toBeCloseTo(1, 3)
    expect((takedown.get(1)! + takedown.get(2)!) / (2 * each)).toBeCloseTo(1, 6)
  })
})

describe('joist elements', () => {
  // The L floor written out as joists (a Static floor too): beam-column chains tied vertically to the wall tops, loaded per unit pressure
  // by tributary width, so a floor load's total is the floor's area times the pressure.
  it('makes each joist a chain of beam-columns tied to its walls, carrying the floor load', async () => {
    const { withJoistElements, floorJoistLoads } = await import('./joistElements')
    const base = lFloor(0, 375)
    const j = withJoistElements(base)
    expect(j.problems.filter((p) => p.severity === 'error')).toEqual([])
    expect(floorJoistLoads(j.model.elements.get(10))!.length).toBeGreaterThan(0)
    expect(await exportedArea(base)).toBeCloseTo(8000 * 3000 + 4000 * 3000, 3)
    const ties = [...j.model.mpConstraints.values()].filter((m) => m.kind === 'equalDOF')
    expect(ties.length).toBeGreaterThan(0)
    expect(ties.every((m) => (m.args.dofs as number[]).join() === '1,2,3')).toBe(true)
    expect(withJoistElements(base)).toBe(j) // cached per model
  })
})

describe('joist elements at a skew, on beams crossed between their nodes', () => {
  // A 4000 square floor framed by four edge beams on fixed corners; joists at 30° (skewed to every beam) cross each beam between its
  // nodes. The beams split at the crossings, each joist chain gets a torsion arm, and the whole load reaches the corners.
  function skewed(angle: number) {
    const writes: ModelWrite[] = [{ kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { transfTag: 1, vecxz: [0, 0, 1] } } }]
    const corners = [[0, 0], [4000, 0], [4000, 4000], [0, 4000]]
    corners.forEach(([x, y], i) => { writes.push({ kind: 'node', entity: { id: i + 1, coords: [x, y, 3000] } }, { kind: 'fix', entity: { nodeId: i + 1, dofs: [1, 2, 3, 4, 5, 6] } }) })
    const sec = { A: 1e4, E: 2e5, G: 8e4, J: 1e8, Iy: 1e9, Iz: 1e9, transfTag: 1 }
    for (let i = 0; i < 4; i++) writes.push({ kind: 'element', entity: { id: i + 1, eleType: 'ElasticBeamColumn', nodes: [i + 1, ((i + 1) % 4) + 1], args: sec } })
    const args: JoistFloorArgs = { angle, spacing: 400, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple', joists: 'elements' }
    writes.push({ kind: 'element', entity: { id: 10, eleType: 'joistFloor', nodes: [1, 2, 3, 4], args: args as unknown as Record<string, unknown> } })
    writes.push({ kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1 } } })
    writes.push({ kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1 }, children: [{ kind: 'floorLoad', args: { floor: 10, loads: [{ kind: 'area', w: 0.002 }] } }] } })
    const model = modelFromWrites(3, 6, writes)
    return { ...model, config: { ...model.config!, units: { length: 'mm' as const, force: 'N' as const, time: 's' as const } } }
  }
  it('splits the beams, restrains each chain\'s twist and carries the whole load to the corners', async () => {
    const { withJoistElements } = await import('./joistElements')
    const { runCarapace } = await import('./commands/carapaceRunner')
    const model = skewed(30)
    const j = withJoistElements(model)
    expect(j.problems.filter((p) => p.severity === 'error')).toEqual([])
    const pieces = [...j.model.elements.values()].filter((e) => e.args.meshOf !== undefined)
    expect(pieces.length).toBeGreaterThan(8)
    expect(pieces.every((e) => [1, 2, 3, 4].includes(e.args.meshOf as number))).toBe(true)
    expect([...j.model.elements.values()].some((e) => e.args.joistArm)).toBe(true)
    expect(await exportedArea(model) / (4000 * 4000)).toBeCloseTo(1, 6)
    const history = { commands: [{ type: 'ANALYSIS_BLOCK' as const, blockId: 'whole-model-recorder', params: { directory: 'out' } }, { type: 'ANALYSIS_BLOCK' as const, blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 1 } }], cursor: 1 }
    const run = runCarapace(model, history)
    expect(run.error).toBeNull()
    expect(run.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    // Vertical reactions at the corners, and at joist nodes tied straight to a corner (the constrained node reports the tie's force).
    const tie = new Map([...j.model.mpConstraints.values()].map((m) => [Number(m.args.cNodeTag), Number(m.args.rNodeTag)]))
    const rz = run.compile.recorderPlans.filter((q) => q.kind === 'reaction' && (q.targetTag <= 4 || (tie.get(q.targetTag) ?? 99) <= 4)).reduce((s, p) => s + run.columns[p.columnOffset + 2].at(-1)!, 0)
    expect(rz / (0.002 * 4000 * 4000)).toBeCloseTo(1, 6)
    // The plain export writes the joists, arms and split beams; OpenSees runs it and the corners carry the floor.
    const { exportScript } = await import('./exportScript')
    const { opensesAvailable, runOpenSees } = await import('./commands/opensesRunner')
    const script = exportScript(model, history)
    expect(script).not.toMatch(/Carapace-only floor load/)
    if (!opensesAvailable) return
    const r = runOpenSees(`${script}\nops.reactions()\nprint('RZ', sum(ops.nodeReaction(n, 3) for n in [${[1, 2, 3, 4, ...[...tie].filter(([, r]) => r <= 4).map(([c]) => c)].join(', ')}]))`)
    expect(r.failures, r.stderr).toEqual([])
    expect(Number(/RZ (\S+)/.exec(r.stdout)![1]) / (0.002 * 4000 * 4000)).toBeCloseTo(1, 6)
  })
})

describe('custom joists', () => {
  // A custom section typed with a 2x10's values gives the same joist elements, depth and framing as the lumber one; plies multiply it.
  it('matches the lumber joist it copies, and two plies double EI and EA', async () => {
    const { withJoistElements } = await import('./joistElements')
    const { joistSection, floorDepth } = await import('./floors')
    const lumber = lFloor(0, 400), e = lumber.elements.get(10)!
    lumber.elements.set(10, { ...e, args: { ...e.args, joists: 'elements' } })
    const z = joistSection(lumber, lumber.elements.get(10)!.args as unknown as JoistFloorArgs)!
    const withJoist = (joist: Record<string, unknown>) => { const m = lFloor(0, 400); m.elements.set(10, { ...e, args: { ...e.args, joists: 'elements', joist } }); return m }
    const custom = withJoist({ grade: 'o86-spf', size: 'custom', plies: 1, custom: { depth: z.d, width: z.b, ei: z.ei, ea: z.ea } })
    const stiff = (m: typeof lumber) => [...withJoistElements(m).model.elements.values()].filter((x) => x.args.joistOf === 10).map((x) => [Number(x.args.E) * Number(x.args.Iy), Number(x.args.E) * Number(x.args.A)])
    const [a, b] = [stiff(lumber), stiff(custom)]
    expect(b.length).toBe(a.length)
    b.forEach(([ei, ea], i) => { expect(ei / a[i][0]).toBeCloseTo(1, 9); expect(ea / a[i][1]).toBeCloseTo(1, 9) })
    expect(floorDepth(custom, custom.elements.get(10)!.args as unknown as JoistFloorArgs)).toBeCloseTo(z.d, 9)
    expect(floorFramingBoxes(custom, custom.elements.get(10)!)!.boxes.find((x) => x.part === 'joist')!.z1 - floorFramingBoxes(custom, custom.elements.get(10)!)!.boxes.find((x) => x.part === 'joist')!.z0).toBeCloseTo(z.d, 9)
    const two = stiff(withJoist({ grade: 'o86-spf', size: 'custom', plies: 2, custom: { depth: z.d, width: z.b, ei: z.ei, ea: z.ea } }))
    expect(two[0][0] / a[0][0]).toBeCloseTo(2, 9)
    expect(two[0][1] / a[0][1]).toBeCloseTo(2, 9)
    // An incomplete custom section is an error, not a silent default.
    expect(withJoistElements(withJoist({ grade: 'o86-spf', size: 'custom', plies: 1, custom: { depth: z.d, width: z.b, ei: 0, ea: z.ea } })).problems.some((p) => p.severity === 'error')).toBe(true)
  })
})

describe('TJI joists', () => {
  // ESR-1153 Table 3: 11-7/8" TJI 230 EI 347 × 10⁶ lb·in², 16" TJI 360 EI 830; in N·mm² (1 lb·in² = 2869.88 N·mm²).
  it('takes EI from ESR-1153 and the depth and flange width from its tables', async () => {
    const { joistSection } = await import('./floors')
    const m = lFloor(0, 400), a = m.elements.get(10)!.args as unknown as JoistFloorArgs
    const tji = (size: string, plies = 1) => joistSection(m, { ...a, joist: { grade: 'o86-spf', size, plies } })!
    const lbin2 = 4.4482216152605 * 25.4 ** 2
    expect(tji('tji230-11.875').ei / (347e6 * lbin2)).toBeCloseTo(1, 9)
    expect(tji('tji230-11.875').d).toBeCloseTo(11.875 * 25.4, 9)
    expect(tji('tji230-11.875').b).toBeCloseTo(2.3 * 25.4, 9)
    expect(tji('tji360-16').ei / (830e6 * lbin2)).toBeCloseTo(1, 9)
    expect(tji('tji360-16', 2).ei / tji('tji360-16').ei).toBeCloseTo(2, 9)
    expect(tji('tji360-16').ea).toBeGreaterThan(0)
    // Drawn as an I: per ply two flanges (2.3" × 1.375") and a 3/8" web between them, filling the joist's depth.
    const e = m.elements.get(10)!, drawn = floorFramingBoxes(m, { ...e, args: { ...e.args, joist: { grade: 'o86-spf', size: 'tji360-16', plies: 2 } } })!
    const first = drawn.boxes.filter((b) => b.part !== 'rim').slice(0, 6)
    expect(first.map((b) => b.part)).toEqual(['joist', 'joist', 'web', 'joist', 'joist', 'web'])
    expect(first[0].t1 - first[0].t0).toBeCloseTo(2.3 * 25.4, 9)
    expect(first[0].z1 - first[0].z0).toBeCloseTo(1.375 * 25.4, 9)
    expect(first[2].t1 - first[2].t0).toBeCloseTo(0.375 * 25.4, 9)
    expect(first[0].z1 - first[1].z0).toBeCloseTo(16 * 25.4, 9)
    expect(first[3].t0 - first[0].t0).toBeCloseTo(2.3 * 25.4, 9)
  })
})

// The Segments and Overall diagrams: at an opening, a short joist (4 m, half width at the opening's edge) beside two long ones (8 m),
// all simple spans along X under pressure p.
describe('joist floor diagrams', () => {
  const p = 2, s = 0.4
  const joist = (t: number, len: number, w: number): JoistResult => {
    const q = p * w, seg = { a: [0, t] as [number, number], b: [len, t] as [number, number], len, w, m: 0, v: (q * len) / 2, q }
    return { a: seg.a, b: seg.b, t, segs: [seg], maxMoment: (q * len * len) / 8, minMoment: 0, maxShear: (q * len) / 2, maxDeflection: 0 }
  }
  const js = [joist(0, 8, s), joist(s, 8, s), joist(2 * s, 4, s / 2)]
  it('Members: every joist as recorded', () => expect(joistDiagrams(js, 'members')).toEqual(js.map((j) => j.segs)))
  it('Segments: one per distinct framing, per unit width', () => {
    const d = joistDiagrams(js, 'segments')
    expect(d.map((g) => g.map((x) => x.len))).toEqual([[8], [4]])
    for (const [g, len] of [[d[0][0], 8], [d[1][0], 4]] as const) expect(segmentMoment(g, len / 2)).toBeCloseTo((p * len * len) / 8, 9)
    expect(d[0][0].a).toEqual([0, s]) // drawn along the group's middle joist
  })
  it('Overall: the joists crossing each section, summed over their widths', () => {
    const [d] = joistDiagrams(js, 'overall')
    expect(d.map((g) => [g.a[0], g.b[0]])).toEqual([[0, 4], [4, 8]])
    expect(d.every((g) => g.a[1] === s)).toBe(true) // the floor's centreline
    // At x = 2 the three joists' moments over their 1.0 width; past the short joist the long ones' p·x(8 − x)/2.
    const long = (x: number) => (p * x * (8 - x)) / 2, short = (x: number) => (p * x * (4 - x)) / 2
    expect(segmentMoment(d[0], 2)).toBeCloseTo((2 * s * long(2) + (s / 2) * short(2)) / (2.5 * s), 9)
    expect(segmentMoment(d[1], 2)).toBeCloseTo(long(6), 9)
    expect(d[1].v - d[1].q * 4).toBeCloseTo(-(p * 8) / 2, 9)
  })
})
