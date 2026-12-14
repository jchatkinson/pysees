import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as wasm from '@/app/carapace/wasm/carapace_wasm.js'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { loadPathTemplate, LOADPATH, LOADPATH_STOREY, LOADPATH_UNITS, LOADPATH_WALL } from '@/app/lib/studWallTestTemplate'
import { readWallMembers, type WallMemberForce } from '@/app/lib/studBuilding'
import { joistBearings, joistFloorBearing, readJoists, segmentMoment, withJoistFloors } from '@/app/lib/joistFloors'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { fillDiagram, joistDiagramBars, JOIST_SEGMENT_STEPS } from '@/app/components/r3f/diagrams'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import { memberName, wallLineTakedown } from '@/app/lib/studWallTakedown'
import { wallPierForces } from '@/app/lib/studWallPierForces'
import { drawStudWall, studWallArgs } from '@/app/lib/studWalls'
import { DrawBatch } from '@/app/lib/editor/draw'
import { emptyModel } from '@/app/types/model'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import type { Model } from '@/app/types/model'

wasm.initSync({ module: readFileSync(join(process.cwd(), 'src/app/carapace/wasm/carapace_wasm_bg.wasm')) })

const t = loadPathTemplate(), m = modelFromWrites(3, 6, t.writes)
const model: Model = { ...m, config: { ...m.config!, units: t.units } }
const run = runCarapace(model, { commands: t.analysisCommands, cursor: t.analysisCommands.length - 1 })
const stages = [...new Set(run.stageOfStep)]
/** The last step of each stage with steps: Dead, Live, Wind. */
const ends = stages.map((s) => run.stageOfStep.lastIndexOf(s))
/** Member forces at `step`, or their change since `base` (positions kept), as the results panel's "this case only" shows them. */
const membersAt = (step: number, base?: number) => (id: number): WallMemberForce[] => {
  const p = run.compile.recorderPlans.find((q) => q.kind === 'studWall' && q.targetTag === id)
  if (!p) return []
  const at = (s: number) => readWallMembers(p.componentLayout, (k) => run.columns[p.columnOffset + k][s])
  const now = at(step)
  if (base === undefined) return now
  const was = at(base)
  return now.map((x, i) => ({ ...x, bottom: x.bottom - was[i].bottom, top: x.top - was[i].top }))
}
const wall = (label: string) => [...model.elements.values()].find((e) => e.args.label === label)!
const line = (td: ReturnType<typeof wallLineTakedown>, x: number) => td.lines.find((l) => Math.abs(l.x - x) < 1)!.cells.map((c) => c && c.force / 1000)

describe('stud-wall takedown along a wall line', () => {
  it('runs the load-path template', () => {
    expect(run.error).toBeFalsy()
    expect(ends).toHaveLength(3)
  })

  it('stacks a wall line by storey, top first, and follows the T3 post down to the base (hand takedown within 0.5%)', () => {
    const td = wallLineTakedown(model, wall('T3 S1 post'), membersAt(ends[0]))
    expect(td.storeys.map((s) => s.label)).toEqual(['T3 S3 post', 'T3 S2 post', 'T3 S1 post'])
    const s = LOADPATH.post, tributary = s.dead * 400 / 1000
    const hand = [1, 2, 3].map((k) => s.P / 2 / 1000 + k * tributary)
    line(td, s.x).forEach((v, k) => expect(v! / hand[k] - 1).toBeLessThan(5e-3))
    expect(memberName(wall('T3 S1 post'), { kind: 'stud', x: s.x, bottom: 0, top: 0 })).toBe('Post (3-ply)')
    expect(memberName(wall('T3 S1 post'), { kind: 'stud', x: 0, bottom: 0, top: 0 })).toBe('End post (3-ply)')
  })

  it('shows one case alone as the change over its stage: Live on T1 is 2 N/mm per storey above', () => {
    const live = wallLineTakedown(model, wall('T1 S2 multi-storey'), membersAt(ends[1], ends[0]))
    const w = LOADPATH.multi.live * 400 / 1000
    expect(line(live, 2000).map((v) => Number(v!.toFixed(3)))).toEqual([w, 2 * w, 3 * w].map((v) => Number(v.toFixed(3))))
  })

  it('sums a king stud and its jack, and marks the jack and cripples (T4 post on a header)', () => {
    const td = wallLineTakedown(model, wall('T4 S2 post on header'), membersAt(ends[0]))
    const s2 = td.storeys.findIndex((s) => s.label === 'T4 S2 post on header')
    const at = (x: number) => td.lines.find((l) => Math.abs(l.x - x) < 1)!.cells[s2]!
    expect(at(1200).kinds).toBe('J')
    expect(at(1500).kinds).toBe('C')
  })
})

describe('stud-wall pier forces at the centroid', () => {
  const piers = (label: string, step: number, mode: 'wall' | 'piers', base?: number) => {
    const e = wall(label), p = run.compile.recorderPlans.find((q) => q.kind === 'studWall' && q.targetTag === e.id)!
    const at = (s: number) => (k: number) => run.columns[p.columnOffset + k][s]
    const now = wallPierForces(studWallArgs(e.args).layout, p.componentLayout, at(step), mode)
    if (base === undefined) return now
    const was = wallPierForces(studWallArgs(e.args).layout, p.componentLayout, at(base), mode)
    return now.map((x, i) => ({ ...x, p: x.p.map((v, k) => v - was[i].p[k]), v: x.v - was[i].v, m: x.m.map((v, k) => v - was[i].m[k]) }))
  }
  it('T11 wind alone: V is the wind on the wall, P stays zero, and the whole wall equals its one segment', () => {
    const [w] = piers('T11 S1 gravity + wind', ends[2], 'wall', ends[1]), [s] = piers('T11 S1 gravity + wind', ends[2], 'piers', ends[1])
    const V = LOADPATH.lateral.wind * LOADPATH.lateral.L
    expect(w.v / V).toBeCloseTo(1, 4)
    expect(Math.abs(w.p[0]) / V).toBeLessThan(1e-6)
    expect(s.v / V).toBeCloseTo(1, 4)
    expect(s.m[0] / w.m[0]).toBeCloseTo(1, 3)
    // The overturning at the base is V·H (the wind at the top of the framing), opposing a +x load: negative.
    expect(w.m[0]).toBeLessThan(0)
  })
  it('T2 gravity: the whole wall carries the line load, and its segments carry less (jacks take the rest)', () => {
    const [w] = piers('T2 S1 openings', ends[0], 'wall'), segs = piers('T2 S1 openings', ends[0], 'piers')
    expect(-w.p[0] / (LOADPATH.openings.dead * LOADPATH.openings.L)).toBeCloseTo(1, 4)
    expect(segs.length).toBe(3)
    expect(-segs.reduce((t, p) => t + p.p[0], 0)).toBeLessThan(-w.p[0])
  })
})

/**
 * Hand takedown of a waterfall: on each storey's Direct top plate a load at a stud goes into it, one between studs splits by the lever
 * rule; cripples load the opening's header, simply supported on its jacks; a full-height (king) stud passes its load straight down. What
 * leaves the bottom (jacks and studs) lands on the top plate of the storey below. Returns each storey's [left, right] jack forces, top first.
 */
function waterfallJacks(L: number, openings: readonly (readonly [number, number])[], loads: readonly (readonly [number, number])[], spacing = 400): [number, number][] {
  let onTop = loads.map(([x, f]) => [x, f] as [number, number])
  return openings.map(([o0, o1]) => {
    const studs = Array.from({ length: L / spacing + 1 }, (_, i) => i * spacing), member = new Map<number, number>()
    for (const [x, f] of onTop) {
      const right = studs.find((s) => s >= x - 1e-9)!, left = [...studs].reverse().find((s) => s <= x + 1e-9)!
      if (left === right) { member.set(x, (member.get(x) ?? 0) + f); continue }
      member.set(left, (member.get(left) ?? 0) + (f * (right - x)) / (right - left))
      member.set(right, (member.get(right) ?? 0) + (f * (x - left)) / (right - left))
    }
    let rl = 0, rr = 0
    const down = new Map<number, number>()
    for (const [x, f] of member) {
      if (x > o0 && x < o1) { rl += (f * (o1 - x)) / (o1 - o0); rr += (f * (x - o0)) / (o1 - o0) } else down.set(x, (down.get(x) ?? 0) + f)
    }
    down.set(o0, (down.get(o0) ?? 0) + rl); down.set(o1, (down.get(o1) ?? 0) + rr)
    onTop = [...down].filter(([, f]) => f !== 0)
    return [rl, rr]
  })
}

describe('stud-wall waterfalls: point loads down a stack of headers', () => {
  it.each([['waterfallEven', 12, 'waterfall even'], ['waterfallUneven', 13, 'waterfall uneven'], ['waterfallBetween', 14, 'waterfall between studs']] as const)('%s: every storey\'s jacks match the hand takedown (0.5%%)', (key, n, name) => {
    const sc = LOADPATH[key], hand = waterfallJacks(sc.L, sc.openings, sc.loads), storeys = sc.openings.length
    if (key === 'waterfallUneven') expect(hand.map(([a, b]) => [a, b].map((v) => Number((v / 1000).toFixed(3))))).toEqual([[10.5, 7.5], [8.571, 9.429], [8.667, 9.333]])
    if (key === 'waterfallBetween') expect(hand.map(([a, b]) => [a, b].map((v) => Number((v / 1000).toFixed(3))))).toEqual([[6, 6], [6.667, 9.333]])
    hand.forEach(([left, right], i) => {
      const label = `T${n} S${storeys - i} ${name}`, [o0, o1] = sc.openings[i]
      const jacks = membersAt(ends[0])(wall(label).id).filter((m) => m.kind === 'jack')
      const at = (x: number) => -jacks.find((m) => Math.abs(m.x - x) < 1)!.bottom
      expect(Math.abs(at(o0) / left - 1), `${label} left jack`).toBeLessThan(5e-3)
      expect(Math.abs(at(o1) / right - 1), `${label} right jack`).toBeLessThan(5e-3)
    })
  })
})

describe('stud-wall skewed bearing (T15 trapezoid room)', () => {
  // Joists along Y, simple: the strip at x spans depth(x) = d0 + (d1 − d0)·x/L and puts w·depth/2 per unit x on each wall, so each wall
  // carries w·L·(d0 + d1)/4. On the skewed wall the same force spreads over its longer length.
  it('splits each strip between the square wall and the skewed wall it crosses', () => {
    const s = LOADPATH.skewed, each = (s.dead * s.L * (s.depth[0] + s.depth[1])) / 4
    expect(run.compile.diagnostics.filter((d) => /T15/.test(d.message) && d.severity !== 'info')).toEqual([])
    for (const label of ['T15 S1 skewed room A', 'T15 S1 skewed room B']) {
      const base = membersAt(ends[0])(wall(label).id).filter((m) => m.kind !== 'cripple').reduce((sum, m) => sum - m.bottom, 0)
      expect(Math.abs(base / each - 1), label).toBeLessThan(5e-3)
    }
    // An interior stud of wall A at x carries w·depth(x)/2 × 400.
    const x = 2400, stud = -membersAt(ends[0])(wall('T15 S1 skewed room A').id).find((m) => Math.abs(m.x - x) < 1)!.bottom
    expect(Math.abs(stud / ((s.dead * (s.depth[0] + (s.depth[1] - s.depth[0]) * x / s.L)) / 2 * 400) - 1)).toBeLessThan(5e-3)
  })
})

describe('joist elements: a wall on cantilevered joists (T16)', () => {
  // Joists along Y, simple, span L to wall B and cantilever a to wall C's base. Per unit length along the walls: wall C's line load q at
  // the tips and the floor w over L + a. Moments about wall A: R_B·L = q(L + a) + w(L + a)²/2; R_A = q + w(L + a) − R_B.
  it('carries the upper wall by the cantilever: wall B takes q(1 + a/L) and wall A loses q·a/L', () => {
    const s = LOADPATH.cantilever, span = s.span + s.overhang
    const perLength = { B: (s.wall * span + s.floor * span ** 2 / 2) / s.span }
    const A = (s.wall + s.floor * span - perLength.B) * s.L, B = perLength.B * s.L
    const msgs = run.compile.diagnostics.filter((d) => /T16/.test(d.message)).map((d) => d.message)
    expect(msgs.filter((m) => !/stand on .* joists away from their supports/.test(m))).toEqual([])
    const base = (label: string) => membersAt(ends[0])(wall(label).id).filter((m) => m.kind !== 'cripple').reduce((sum, m) => sum - m.bottom, 0)
    expect(Math.abs(base('T16 S1 cantilever back span A') / A - 1)).toBeLessThan(5e-3)
    expect(Math.abs(base('T16 S1 cantilever support B') / B - 1)).toBeLessThan(5e-3)
    expect(Math.abs(base('T16 S2 on cantilever C') / (s.wall * s.L) - 1)).toBeLessThan(5e-3)
  })
})

/** A wall's base total (compression positive) and the force down its members at x (cripples left out), at `step` or since `base`. */
const baseOf = (label: string, step = ends[0], base?: number) => membersAt(step, base)(wall(label).id).filter((m) => m.kind !== 'cripple').reduce((sum, m) => sum - m.bottom, 0)
const downAt = (label: string, x: number, step = ends[0], base?: number) => membersAt(step, base)(wall(label).id).filter((m) => m.kind !== 'cripple' && Math.abs(m.x - x) < 1).reduce((sum, m) => sum - m.bottom, 0)
/** Direct top plate: a line load q on a wall from x0 to x0 + L with studs every 400 puts q·400 on each stud (half at the ends). */
const studLoads = (x0: number, L: number, q: number) => Array.from({ length: L / 400 + 1 }, (_, i) => [x0 + i * 400, q * (i === 0 || i === L / 400 ? 200 : 400)] as [number, number])
const near = (v: number, hand: number, what: string, tol = 5e-3) => expect(Math.abs(v / hand - 1), `${what}: ${v} vs ${hand}`).toBeLessThan(tol)
const noDiagnostics = (n: number) => expect(run.compile.diagnostics.filter((d) => new RegExp(`T${n}\\b`).test(d.message) && d.severity !== 'info').map((d) => d.message)).toEqual([])

describe('stud-wall load paths T17–T21', () => {
  it('T17 wall partly on a beam: the lower wall takes its own studs and the beam\'s near reaction (lever rule)', () => {
    const s = LOADPATH.partBeam, loads = studLoads(0, s.L, s.dead), span = s.L - s.lower
    const share = (x: number) => (x <= s.lower ? 1 : (s.L - x) / span)
    noDiagnostics(17)
    near(baseOf('T17 S1 part on beam (lower)'), loads.reduce((t, [x, f]) => t + f * share(x), 0), 'lower wall')
    near(downAt('T17 S1 part on beam (lower)', s.lower), loads.filter(([x]) => x >= s.lower).reduce((t, [x, f]) => t + f * share(x), 0), 'end post under the beam')
  })

  it('T18 second transfer beam with a point load: each lower wall takes its studs and its beam reaction', () => {
    const s = LOADPATH.pointBeam, [[, a1], [b0]] = s.walls, loads = [...studLoads(0, s.L, s.dead), [s.x, s.P] as [number, number]]
    const left = (x: number) => (x <= a1 ? 1 : x >= b0 ? 0 : (b0 - x) / (b0 - a1))
    noDiagnostics(18)
    near(baseOf('T18 S1 point on beam (lower A)'), loads.reduce((t, [x, f]) => t + f * left(x), 0), 'lower A')
    near(baseOf('T18 S1 point on beam (lower B)'), loads.reduce((t, [x, f]) => t + f * (1 - left(x)), 0), 'lower B')
  })

  it('T19 shorter wall in the stack: gravity lands on the header, and wind uplift at the pier end pulls the header up onto its jacks', () => {
    const s = LOADPATH.shortStack, [o0, o1] = s.window
    noDiagnostics(19)
    near(baseOf('T19 S1 short stack (lower)'), s.dead * (s.L + s.L - s.x0), 'lower wall, gravity')
    const wind = membersAt(ends[2], ends[1])(wall('T19 S1 short stack (lower)').id)
    const cripples = wind.filter((m) => m.kind === 'cripple'), jack = (x: number) => wind.find((m) => m.kind === 'jack' && Math.abs(m.x - x) < 1)!.bottom
    // The header is simply supported on its jacks: their change is the lever rule on the cripples' (tension positive here).
    const left = cripples.reduce((t, m) => t + m.bottom * (o1 - m.x) / (o1 - o0), 0), right = cripples.reduce((t, m) => t + m.bottom * (m.x - o0) / (o1 - o0), 0)
    near(jack(o0), left, 'left jack'); near(jack(o1), right, 'right jack')
    // The cripple under the pier end carries the upper wall's end post uplift.
    const uplift = membersAt(ends[2], ends[1])(wall('T19 S2 short stack').id).find((m) => m.x < 1)!.bottom
    expect(uplift).toBeGreaterThan(0)
    near(cripples.find((m) => Math.abs(m.x - s.x0) < 1)!.bottom, uplift, 'cripple under the pier end', 2e-2)
  })

  it('T20 opening mid-stack: the studs under the jambs carry the cripples\' share, the ones under the opening only their own storey', () => {
    const s = LOADPATH.midOpening, [o0, o1] = s.window, q = s.dead * 400
    const cripples = Array.from({ length: (o1 - o0) / 400 - 1 }, (_, i) => o0 + (i + 1) * 400)
    noDiagnostics(20)
    near(baseOf('T20 S1 mid-stack opening'), s.storeys * s.dead * s.L, 'base total')
    near(downAt('T20 S1 mid-stack opening', o0), 3 * q + cripples.reduce((t, x) => t + 2 * q * (o1 - x) / (o1 - o0), 0), 'stud under the left jamb')
    near(downAt('T20 S1 mid-stack opening', cripples[0]), q, 'stud under the opening')
  })

  it('T21 four walls at a common post: the junction load is shared equally by the four end posts', () => {
    const s = LOADPATH.junction
    noDiagnostics(21)
    for (const arm of 'NESW') {
      near(baseOf(`T21 S1 junction ${arm}`), s.dead * s.arm + s.P / 4, `arm ${arm}`)
      near(downAt(`T21 S1 junction ${arm}`, 0), s.dead * 200 + s.P / 4, `end post ${arm}`)
    }
  })

  it('a wall drawn past the end of the wall below stands on nothing there (compile error)', () => {
    const b = new DrawBatch({ ...emptyModel(), config: { ndm: 3, ndf: 6, units: LOADPATH_UNITS } })
    drawStudWall(b, [0, 0], [3600, 0], 0, LOADPATH_STOREY, LOADPATH_WALL, 'lower')
    drawStudWall(b, [0, 0], [4800, 0], LOADPATH_STOREY, 2 * LOADPATH_STOREY, LOADPATH_WALL, 'off the edge')
    const d = compileInputV1(b.model, { commands: [], cursor: -1 }).diagnostics
    expect(d.some((x) => x.severity === 'error' && /stands on nothing.*off the edge/.test(x.message)), d.map((x) => x.message).join('; ')).toBe(true)
  })
})

describe('joists bearing between studs (T22)', () => {
  // Joists at 300 from x = 0 on studs at 400: Carapace's joist floor spreads each joist over its own width on the wall (line-averaged
  // bearing), so the joists together put the uniform line load q = w·span/2 on each wall wherever they fall, and each stud takes q × 400
  // (q × 200 at the ends): the result does not depend on how the joists line up with the studs.
  it('loads each wall uniformly, so every stud takes its tributary share', () => {
    const s = LOADPATH.attach, q = s.dead * s.span / 2
    noDiagnostics(22)
    for (const label of ['T22 S1 attach A', 'T22 S1 attach B']) {
      near(baseOf(label), s.dead * s.L * s.span / 2, `${label} total`)
      for (const x of [400, 2000, 2400]) near(downAt(label, x), q * 400, `${label} stud at ${x}`)
    }
  })
  // The floor card's takedown, from Carapace before a run: each wall half the floor per unit pressure.
  it('takes the floor down to its walls before a run', () => {
    const s = LOADPATH.attach, floor = [...model.elements.values()].find((e) => e.args.label === 'T22 floor')!
    const b = joistFloorBearing(model, floor.id)
    expect(b.problems).toEqual([])
    expect(b.joists).toBe(17)
    expect([...b.takedown.keys()].sort()).toEqual(['T22 S1 attach A', 'T22 S1 attach B'].map((l) => wall(l).id).sort())
    for (const v of b.takedown.values()) near(v, (s.L * s.span) / 2, 'wall share')
  })
  // Carapace records every joist: 17 at 300 across 4800, simple spans of 4000 under the dead load.
  it('records each joist: wL²/8 and wL/2 on its own width', () => {
    const s = LOADPATH.attach, floor = [...model.elements.values()].find((e) => e.args.label === 'T22 floor')!
    const p = run.compile.recorderPlans.find((q) => q.kind === 'joistFloor' && q.targetTag === floor.id)!
    const pieces = withJoistFloors(withAnalysisModel(model).model).floors.find((f) => f.floor === floor.id)!.joists
    const js = readJoists(pieces, p.componentLayout, (k) => run.columns[p.columnOffset + k][ends[0]])
    expect(js.length).toBe(17)
    for (const [j, b] of [[js[8], s.spacing], [js[0], s.spacing / 2]] as const) {
      const w = s.dead * b
      near(j.maxMoment, (w * s.span ** 2) / 8, `M at t=${j.t}`)
      near(j.maxShear, (w * s.span) / 2, `V at t=${j.t}`)
      expect(Math.abs(j.minMoment)).toBeLessThan(1e-6 * j.maxMoment)
      expect(j.maxDeflection).toBeGreaterThan(0)
      // Along the joist: zero moment at the supports, wL²/8 at midspan, shear ±wL/2 at the ends (one segment, the whole span).
      expect(j.segs).toHaveLength(1)
      const g = j.segs[0]
      expect(g.len).toBeCloseTo(s.span, 6)
      expect(Math.abs(segmentMoment(g, 0))).toBeLessThan(1e-6 * j.maxMoment)
      expect(Math.abs(segmentMoment(g, g.len))).toBeLessThan(1e-6 * j.maxMoment)
      near(segmentMoment(g, g.len / 2), (w * s.span ** 2) / 8, `M at midspan, t=${j.t}`)
      near(g.v, (w * s.span) / 2, 'V at the start')
      near(g.v - g.q * g.len, -(w * s.span) / 2, 'V at the end')
    }
    // The My view draws one sagging band per joist below the floor, labelled once with the floor's largest moment.
    const derived = withJoistFloors(withAnalysisModel(model).model), m = derived.model
    const index = buildSceneIndex(new Map([...m.nodes]), new Map([[floor.id, m.elements.get(floor.id)!]]), m.geomTransfs, 3)
    const row = Float64Array.from(run.columns.map((col) => col[ends[0]]))
    const layout = { columns: { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map(), joistFloor: new Map([[floor.id, { offset: p.columnOffset, labels: p.componentLayout }]]) } } as unknown as RunLayout
    const fl = [{ id: floor.id, z: derived.floors.find((f) => f.floor === floor.id)!.spec.level, spacing: s.spacing, joists: pieces }]
    const n = (index.segmentCount + 3 * joistDiagramBars(fl)) * 18, out = { fill: new Float32Array(n), fillColor: new Float32Array(n), lines: new Float32Array(n) }
    const d = fillDiagram(index, layout, row, 'momentY', 1e-6, out, 'members', fl)
    expect(d.fillVertices).toBe(6 * (JOIST_SEGMENT_STEPS + 1) * 17) // a parabola in steps per joist, plus its peak
    expect(d.labels.map((l) => l.value)).toEqual([expect.closeTo(js[8].maxMoment, 6)])
    // The curve: zero at the support, deepest (sagging, below the floor) at midspan.
    const zAt = (k: number) => out.fill[3 * k + 2]
    expect(zAt(0)).toBeCloseTo(fl[0].z, 6); expect(zAt(1)).toBeCloseTo(fl[0].z, 6)
    expect(zAt(6 * JOIST_SEGMENT_STEPS + 4)).toBeCloseTo(fl[0].z, 6) // the first joist's last tip: back to zero at the far support
    const deepest = Math.min(...Array.from({ length: d.fillVertices }, (_, k) => zAt(k)))
    expect((fl[0].z - deepest) / (js[8].maxMoment * 1e-6)).toBeCloseTo(1, 3) // float32 vertices at z ≈ 2700
    expect(fillDiagram(index, layout, row, 'momentY', 1e-6, out, 'members', []).fillVertices).toBe(0)
    // Bearings: each joist delivers wL/2 to each wall, and each wall takes half the floor; the axial view draws it (compression).
    const bearings = joistBearings(pieces, js), frow = derived.floors.find((f) => f.floor === floor.id)!
    expect(bearings).toHaveLength(34)
    const lines = [...new Set(bearings.map((b) => b.line))]
    expect(lines.map((l) => frow.bearers[l]).sort()).toEqual(['T22 S1 attach A', 'T22 S1 attach B'].map((l) => wall(l).id).sort())
    for (const b of bearings) near(b.r, (s.dead * b.w * s.span) / 2, 'joist reaction')
    for (const line of lines) near(bearings.filter((b) => b.line === line).reduce((a, b) => a + b.r, 0), (s.dead * s.L * s.span) / 2, `line ${line} (${frow.bearers[line]})`)
    const members = fillDiagram(index, layout, row, 'axial', 1e-3, out, 'members', fl)
    expect(members.fillVertices).toBe(6 * 34)
    expect(members.labels.map((l) => l.value)).toEqual([expect.closeTo(-(s.dead * s.spacing * s.span) / 2, 6)])
    for (const mode of ['piers', 'wall'] as const) {
      const a = fillDiagram(index, layout, row, 'axial', 1e-3, out, mode, fl)
      expect(a.fillVertices).toBe(6 * 2 * 16) // a band along each wall, between its 17 bearings
      expect(a.labels).toEqual([0, 1].map(() => expect.objectContaining({ value: expect.closeTo(-(s.dead * s.span) / 2, 6), perLength: true })))
    }
    // Segments and Overall: one diagram (every joist frames alike), per unit width: the pressure's wL²/8 and wL/2, the edge joists'
    // half widths included, drawn spacing times as deep.
    for (const mode of ['piers', 'wall'] as const) {
      const m = fillDiagram(index, layout, row, 'momentY', 1e-6, out, mode, fl)
      expect(m.fillVertices).toBe(6 * (JOIST_SEGMENT_STEPS + 1))
      expect(m.labels).toEqual([expect.objectContaining({ value: expect.closeTo((s.dead * s.span ** 2) / 8, 6), perLength: true })])
      expect((fl[0].z - Math.min(...Array.from({ length: m.fillVertices }, (_, k) => zAt(k)))) / ((s.dead * s.span ** 2) / 8 * s.spacing * 1e-6)).toBeCloseTo(1, 3)
      const v = fillDiagram(index, layout, row, 'shearZ', 1, out, mode, fl)
      expect(v.labels.map((l) => l.value).sort((a, b) => a - b)).toEqual([expect.closeTo(-(s.dead * s.span) / 2, 6), expect.closeTo((s.dead * s.span) / 2, 6)])
    }
  })
})
