import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { BaseUnits } from '@/app/lib/units/units'
import { emptyModel } from '@/app/types/model'
import { DrawBatch } from '@/app/lib/editor/draw'
import { drawStudWall, studWallArgs, type DrawnOpening, type StudWallTemplate } from '@/app/lib/studWalls'
import { STUD_BEARING } from '@/app/lib/studBuilding'
import { wallLoadArgs } from '@/app/lib/shells'
import { gradeE, lumberScale, type WallFraming } from '@/app/lib/lumber'
import type { FloorAreaLoadArgs, JoistFloorArgs } from '@/app/lib/floors'
import { modelWrites } from '@/app/lib/studBuildingTemplate'

/**
 * Stud-wall load paths: a test rig of common framing conditions, each a separate wall line (or three, for the interior bearing wall) set
 * side by side along X in the plane Y = 0 (so grid A's elevation shows them all; grid lines T1–T22 mark each one), with dead and live gravity and, on one wall, wind. Every wall is 2x6 S-P-F at 400 with `Direct` top plates (the top plate
 * as blocking: loads go to the studs by tributary width, as in a hand takedown), a 254 floor zone, O86 bearing and hold-downs, braced out
 * of plane at its top nodes. The analysis runs Dead and Live as held stages with the sheathing uninstalled (gravity goes down the framing
 * alone, as in a hand takedown), installs the sheathing, then runs Wind; each case's member forces are the change over its stage. `studWallTakedown.test.ts` checks the scenarios against its hand takedown. N, mm, s.
 */
export const LOADPATH_UNITS: BaseUnits = { length: 'mm', force: 'N', time: 's' }
const H = 2440, DEPTH = 254, STOREY = H + DEPTH, GAP = 2400
/** Storey height (floor to floor). */
export const LOADPATH_STOREY = STOREY
const FRAMING: WallFraming = { grade: 'o86-spf', stud: '2x6', endPlies: 3, topPlies: 2, bottomPlies: 1, headerGrade: 'o86-spf', openings: [] }
const WALL: StudWallTemplate = {
  spacing: 400, studEa: 0, endEa: 0, topEa: 0, topDistribution: 'direct', bottomEa: 0, bottomEi: 0, law: { kind: 'linear', ga: 11000 },
  floor: { depth: DEPTH, ga: 10000, rimEa: 9500 * 38 * DEPTH }, holdDown: { tension: 15000, k: STUD_BEARING.stud, qr: STUD_BEARING.post }, framing: FRAMING,
}
const win = (x0: number, x1: number): DrawnOpening => ({ x0, x1, head: 2100, door: false, sill: 900, header: '2x10', headerPlies: 2, jackPlies: 1 })
const door = (x0: number, x1: number): DrawnOpening => ({ x0, x1, head: 2100, door: true, header: '2x10', headerPlies: 2, jackPlies: 1 })

/** Load patterns (ids) and stages: dead, then live, then wind, each held. */
export const LOADPATH_PATTERNS = { dead: 1, live: 2, wind: 3 } as const
/** The loads each scenario puts on (N/mm on wall tops, N/mm² on floors, N at points); the test computes the hand takedown from these. */
export const LOADPATH = {
  multi: { storeys: 3, L: 4800, dead: 3, live: 2 },
  openings: { L: 4800, window: [1200, 2400], door: [3200, 4100], dead: 4 },
  post: { storeys: 3, L: 4800, x: 2400, plies: 3, beamSpan: 3000, P: 16000, dead: 3 },
  header: { storeys: 3, L: 4800, x: 1500, plies: 3, window: [1200, 2400], P: 10000, dead: 3 },
  misaligned: { L: 4800, lower: 400, upper: 300, dead: 4 },
  between: { L: 4800, x: 1000, P: 10000 },
  girder: { storeys: 2, L: 4800, P: 12000, dead: 3 },
  interior: { L: 4800, span: 4000, dead: 2.4e-3 },
  transfer: { L: 3600, beam: [-600, 4200], z: 600, dead: 5 },
  offset: { L: 4800, lower: [1200, 2400], upper: [2400, 3600], dead: 4 },
  lateral: { L: 4800, dead: 3, wind: 2 },
  // Waterfalls: two point loads on the top storey land on a header; its jacks land on the header of the opening below, storey by storey.
  // Openings are listed top storey first; loads are [x, P] on the top wall (no line load, so the hand takedown is the loads alone).
  waterfallEven: { L: 4800, openings: [[1200, 2800], [800, 3200], [400, 3600]], loads: [[1600, 10000], [2400, 10000]] },
  waterfallUneven: { L: 4800, openings: [[2000, 3600], [1200, 4000], [800, 4400]], loads: [[2400, 12000], [3200, 6000]] },
  waterfallBetween: { L: 4800, openings: [[1200, 2800], [800, 3200]], loads: [[1800, 8000], [2600, 8000]] },
  // A trapezoid room: joists along Y from wall A (y = 0) to a skewed wall from (0, depth[0]) to (L, depth[1]); simple spans.
  skewed: { L: 4800, depth: [4000, 5600], dead: 2.4e-3 },
  // A wall on cantilevered joists (joist elements): joists along Y span `span` from wall A to wall B and cantilever `overhang` past it,
  // where an upper wall with a line load stands on their tips.
  cantilever: { L: 4800, span: 4000, overhang: 600, floor: 2.4e-3, wall: 3 },
  // A wall partly on a beam: the lower wall runs 0 to `lower`, the beam from there to L (on the lower wall's end post and a support),
  // and the upper wall with a line load runs 0 to L on both.
  partBeam: { L: 4800, lower: 2400, dead: 3 },
  // A second transfer beam: a beam over the gap between two lower walls (`walls`, [x0, x1] each) carries an upper wall's line load and
  // a post's point load P at x.
  pointBeam: { L: 6000, walls: [[0, 1200], [4800, 6000]], x: 2400, P: 12000, dead: 3 },
  // A shorter wall in the stack: the upper wall starts at x0, so its left pier end stands on the header of the lower wall's window;
  // dead on both, wind on the upper wall (its uplift goes into the header).
  shortStack: { L: 4800, x0: 2000, window: [1200, 3600], dead: 3, wind: 2 },
  // An opening mid-stack: three storeys, a window in the middle one only, the same line load on each.
  midOpening: { storeys: 3, L: 4800, window: [1200, 2400], dead: 3 },
  // Four walls radiating from one point, their top corners there tied vertically (a common post), a line load on each and a point
  // load P at the junction: each end post takes P/4.
  junction: { arm: 2400, P: 16000, dead: 3 },
  // Joists off the studs: a joist-elements floor at 300 spanning between two walls with studs at 400, so most joists bear between studs
  // (attach points on the top plate).
  attach: { L: 4800, span: 4000, spacing: 300, dead: 2.4e-3 },
} as const

/** The template every load-path wall is drawn from (tests draw extra walls with it). */
export const LOADPATH_WALL = WALL

export interface LoadPathTemplate { ndm: 3; ndf: 6; units: BaseUnits; writes: ModelWrite[]; analysisCommands: AnalysisCommand[]; gridlines: GridlineEntity[]; levels: LevelEntity[] }

export function loadPathTemplate(): LoadPathTemplate {
  const b = new DrawBatch({ ...emptyModel(), config: { ndm: 3, ndf: 6, units: LOADPATH_UNITS } })
  for (const [id, name] of [[1, 'Dead'], [2, 'Live'], [3, 'Wind']] as const) {
    b.writeRaw({ kind: 'timeSeries', entity: { id, tsType: 'Linear', args: { type: 'Linear', tag: id, factor: 1 } } })
    b.writeRaw({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: id, fact: 1 }, children: [] } })
  }
  const P = LOADPATH_PATTERNS, S = LOADPATH
  const child = (pattern: number, c: { kind: 'load' | 'eleLoad' | 'floorLoad'; args: Record<string, unknown> }) => b.writeRaw({ kind: 'patternChild', patternId: pattern, child: c })
  const line = (pattern: number, wall: number, L: number, wy: number, wx = 0) => child(pattern, { kind: 'eleLoad', args: wallLoadArgs([wall], { kind: 'topLine', x0: 0, x1: L, wx0: wx, wx1: wx, wy0: -wy, wy1: -wy }) })
  const point = (pattern: number, wall: number, x: number, P: number) => child(pattern, { kind: 'eleLoad', args: wallLoadArgs([wall], { kind: 'topPoint', x, fx: 0, fy: -P }) })
  const nodal = (pattern: number, node: number, fz: number) => child(pattern, { kind: 'load', args: { nodeTag: node, values: [0, 0, fz, 0, 0, 0] } })
  /** A wall line along X at `y` from the scenario's origin `ox` + `x0`, storey `k` (0 = ground) — label "T<n> S<k+1> <name>". */
  const wall = (n: number, name: string, y: number, k: number, L: number, extra: Parameters<typeof drawStudWall>[7] = {}, t: StudWallTemplate = WALL, x0 = 0, z0 = k * STOREY) =>
    drawStudWall(b, [ox + x0, y], [ox + x0 + L, y], z0, z0 + STOREY, t, `T${n} S${k + 1} ${name}`, extra)!
  const topNode = (wallId: number, x: number) => {
    const e = b.model.elements.get(wallId)!, st = studWallArgs(e.args).stations
    if (x <= 0) return e.nodes[3]
    const i = st.findIndex((s) => s.chord === 'top' && Math.abs(s.x - x) < 1e-6)
    return i < 0 ? e.nodes[2] : e.nodes[4 + i]
  }
  /** An LVL beam of `plies` × 45 by `d` through the given nodes, one element per span. */
  const lvlBeam = (ids: number[], plies: number, d: number) => {
    const [p, q] = [ids[0], ids[1]].map((n) => b.model.nodes.get(n)!.coords), E = gradeE('lvl', undefined, lumberScale(LOADPATH_UNITS, H)), bw = plies * 45
    const beam = { A: bw * d, E, G: E / 16, J: (d * bw ** 3 / 3) * (1 - 0.63 * bw / d), Iy: bw * d ** 3 / 12, Iz: d * bw ** 3 / 12, transfTag: b.transform([q[0] - p[0], q[1] - p[1], q[2] - p[2]], 'Linear') }
    for (let i = 0; i + 1 < ids.length; i++) b.writeRaw({ kind: 'element', entity: { id: b.model.nextIds.element, eleType: 'ElasticBeamColumn', nodes: [ids[i], ids[i + 1]], args: { ...beam } } })
  }
  /** Beam nodes at every 400 from x0 to x1 (at the studs of a wall above), the first optionally an existing node. */
  const beamNodes = (at: number, x0: number, x1: number, z: number, first?: number) =>
    Array.from({ length: Math.round((x1 - x0) / 400) + 1 }, (_, i) => (i === 0 && first !== undefined ? first : b.node([ox + x0 + i * 400, at, z])))
  // Each scenario starts at x = ox and spans `width` along X; a grid line across Y marks its start.
  let ox = 0, x = 0
  const gridlines: GridlineEntity[] = []
  const next = (n: number, width: number, depth = 0) => {
    ox = x; x += width + GAP
    gridlines.push({ id: n + 1, label: `T${n}`, start: [ox, -1200], end: [ox, depth + 1200] })
    return 0
  }

  // 1. A three-storey wall: each storey's floor as a line load on its top.
  { const s = S.multi, at = next(1, s.L); for (let k = 0; k < s.storeys; k++) { const w = wall(1, 'multi-storey', at, k, s.L); line(P.dead, w, s.L, s.dead); line(P.live, w, s.L, s.live) } }
  // 2. A window and a door: header, jacks, cripples, kings.
  { const s = S.openings, at = next(2, s.L); const w = wall(2, 'openings', at, 0, s.L, { openings: [win(s.window[0], s.window[1]), door(s.door[0], s.door[1])] }); line(P.dead, w, s.L, s.dead) }
  // 3. A three-ply post in every storey under a beam on the roof wall: the beam spans 3 m across the wall (pinned on the post's top node,
  // supported at the far end) with a point load at midspan, so the post takes P/2.
  {
    const s = S.post, at = next(3, s.L, s.beamSpan)
    let top = 0
    for (let k = 0; k < s.storeys; k++) { top = wall(3, 'post', at, k, s.L, { posts: [{ x: s.x, plies: s.plies }] }); line(P.dead, top, s.L, s.dead) }
    const z = s.storeys * STOREY, a = topNode(top, s.x), m = b.node([ox + s.x, at + s.beamSpan / 2, z]), f = b.node([ox + s.x, at + s.beamSpan, z])
    const sc = lumberScale(LOADPATH_UNITS, H), E = gradeE('lvl', undefined, sc), bw = 2 * 45, d = 302 // (2) 1¾×11⅞ LVL
    const transfTag = b.transform([0, 1, 0], 'Linear')
    const beam = { A: bw * d, E, G: E / 16, J: (d * bw ** 3 / 3) * (1 - 0.63 * bw / d), Iy: bw * d ** 3 / 12, Iz: d * bw ** 3 / 12, transfTag }
    for (const [i, j] of [[a, m], [m, f]]) b.writeRaw({ kind: 'element', entity: { id: b.model.nextIds.element, eleType: 'ElasticBeamColumn', nodes: [i, j], args: { ...beam } } })
    b.support(f, [1, 2, 3, 5])
    nodal(P.dead, m, -s.P)
  }
  // 4. A post in the top storey lands on the header of a window below (a cripple under it) and the jacks carry it to studs in the storey below.
  {
    const s = S.header, at = next(4, s.L)
    for (let k = 0; k < s.storeys; k++) {
      const w = k === 1 ? wall(4, 'post on header', at, k, s.L, { openings: [win(s.window[0], s.window[1])], studs: [s.x] }) : k === 2 ? wall(4, 'post on header', at, k, s.L, { posts: [{ x: s.x, plies: s.plies }] }) : wall(4, 'post on header', at, k, s.L)
      line(P.dead, w, s.L, s.dead)
      if (k === 2) nodal(P.dead, topNode(w, s.x), -s.P)
    }
  }
  // 5. Studs that don't line up: an upper wall at 300 on a lower wall at 400.
  { const s = S.misaligned, at = next(5, s.L); line(P.dead, wall(5, 'misaligned', at, 0, s.L), s.L, s.dead); line(P.dead, wall(5, 'misaligned', at, 1, s.L, {}, { ...WALL, spacing: s.upper }), s.L, s.dead) }
  // 6. A point load on the top plate between two studs: Direct (lever rule) and, beside it, a continuous top plate (Beam).
  {
    const s = S.between, at = next(6, 2 * s.L + 1200)
    point(P.dead, wall(6, 'between studs (direct)', at, 0, s.L), s.x, s.P)
    point(P.dead, wall(6, 'between studs (beam)', at, 0, s.L, {}, { ...WALL, topDistribution: 'beam' }, s.L + 1200), s.x, s.P)
  }
  // 7. A girder on the end post of a two-storey wall.
  { const s = S.girder, at = next(7, s.L); for (let k = 0; k < s.storeys; k++) { const w = wall(7, 'girder', at, k, s.L); line(P.dead, w, s.L, s.dead); if (k === s.storeys - 1) nodal(P.dead, topNode(w, 0), -s.P) } }
  // 8. Three parallel walls under a floor continuous over two 4 m spans: the middle wall takes 1.25 wL.
  {
    const s = S.interior, at = next(8, s.L, 2 * s.span)
    for (let j = 0; j < 3; j++) wall(8, ['outer A', 'interior', 'outer B'][j], at + j * s.span, 0, s.L)
    const nodes = [[0, at], [s.L, at], [s.L, at + 2 * s.span], [0, at + 2 * s.span]].map(([px, py]) => b.node([ox + px, py, STOREY]))
    const id = b.model.nextIds.element
    const args: JoistFloorArgs = { label: 'T8 floor', angle: 90, spacing: 400, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'continuous', subfloor: 16 }
    b.writeRaw({ kind: 'element', entity: { id, eleType: 'joistFloor', nodes, args: args as unknown as Record<string, unknown> } })
    const load: FloorAreaLoadArgs = { floor: id, loads: [{ kind: 'area', w: s.dead }] }
    child(P.dead, { kind: 'floorLoad', args: load as unknown as Record<string, unknown> })
  }
  // 9. A wall on a simply supported transfer beam (LVL, nodes at 400 under the wall) that overhangs both ends by 600.
  {
    const s = S.transfer, at = next(9, s.beam[1] - s.beam[0])
    const sc = lumberScale(LOADPATH_UNITS, H), E = gradeE('lvl', undefined, sc), bw = 3 * 45, d = 356 // (3) 1¾×14 LVL
    const transfTag = b.transform([1, 0, 0], 'Linear')
    const beam = { A: bw * d, E, G: E / 16, J: (d * bw ** 3 / 3) * (1 - 0.63 * bw / d), Iy: bw * d ** 3 / 12, Iz: d * bw ** 3 / 12, transfTag }
    const xs = [s.beam[0], ...Array.from({ length: s.L / 400 + 1 }, (_, i) => i * 400), s.beam[1]]
    const ids = xs.map((xi) => b.node([ox + xi, at, s.z]))
    for (let i = 0; i + 1 < ids.length; i++) b.writeRaw({ kind: 'element', entity: { id: b.model.nextIds.element, eleType: 'ElasticBeamColumn', nodes: [ids[i], ids[i + 1]], args: { ...beam } } })
    b.support(ids[0], [1, 2, 3, 4]); b.support(ids.at(-1)!, [2, 3])
    line(P.dead, wall(9, 'on transfer beam', at, 0, s.L, {}, WALL, 0, s.z), s.L, s.dead)
  }
  // 10. Openings that don't stack: an upper window beside the lower one, sharing the edge at 2400.
  {
    const s = S.offset, at = next(10, s.L)
    line(P.dead, wall(10, 'offset openings', at, 0, s.L, { openings: [win(s.lower[0], s.lower[1])] }), s.L, s.dead)
    line(P.dead, wall(10, 'offset openings', at, 1, s.L, { openings: [win(s.upper[0], s.upper[1])] }), s.L, s.dead)
  }
  // 11. Gravity and wind on one wall: the end posts' forces are the gravity tributary ± the overturning M/jd.
  { const s = S.lateral, at = next(11, s.L); const w = wall(11, 'gravity + wind', at, 0, s.L); line(P.dead, w, s.L, s.dead); line(P.wind, w, s.L, 0, s.wind) }

  // 12–14. Waterfalls: two point loads on the top wall's top plate, over its opening; the header's jacks land inside the opening of the
  // storey below (on its cripples), and so on down. Even: symmetric, every jack takes P. Uneven: unequal loads and offset openings, each
  // header's reactions by statics. Between: loads between studs, split by the lever rule onto cripples (and a king stud at the edge).
  for (const [n, name, sc] of [[12, 'waterfall even', S.waterfallEven], [13, 'waterfall uneven', S.waterfallUneven], [14, 'waterfall between studs', S.waterfallBetween]] as const) {
    const at = next(n, sc.L), storeys = sc.openings.length
    for (let k = 0; k < storeys; k++) {
      const [x0, x1] = sc.openings[storeys - 1 - k]
      const w = wall(n, name, at, k, sc.L, { openings: [win(x0, x1)] })
      if (k === storeys - 1) for (const [x, f] of sc.loads) point(P.dead, w, x, f)
    }
  }

  // 15. A trapezoid room: joists square to wall A span to a skewed wall, each strip bearing where it crosses it (half its load each end).
  {
    const s = S.skewed, at = next(15, s.L, s.depth[1])
    wall(15, 'skewed room A', at, 0, s.L)
    drawStudWall(b, [ox, at + s.depth[0]], [ox + s.L, at + s.depth[1]], 0, STOREY, WALL, 'T15 S1 skewed room B')
    const nodes = [[0, at], [s.L, at], [s.L, at + s.depth[1]], [0, at + s.depth[0]]].map(([px, py]) => b.node([ox + px, py, STOREY]))
    const id = b.model.nextIds.element
    const args: JoistFloorArgs = { label: 'T15 floor', angle: 90, spacing: 400, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple', subfloor: 16 }
    b.writeRaw({ kind: 'element', entity: { id, eleType: 'joistFloor', nodes, args: args as unknown as Record<string, unknown> } })
    child(P.dead, { kind: 'floorLoad', args: { floor: id, loads: [{ kind: 'area', w: s.dead }] } satisfies FloorAreaLoadArgs as unknown as Record<string, unknown> })
  }

  // 16. A wall on cantilevered joists: the floor's joists are elements, so the upper wall bears on their tips; wall B takes P(1 + a/L)
  // and wall A loses P·a/L to the back span's uplift (statically determinate, so exact whatever the stiffnesses).
  {
    const s = S.cantilever, at = next(16, s.L, s.span + s.overhang)
    wall(16, 'cantilever back span A', at, 0, s.L)
    wall(16, 'cantilever support B', at + s.span, 0, s.L)
    line(P.dead, wall(16, 'on cantilever C', at + s.span + s.overhang, 1, s.L), s.L, s.wall)
    const nodes = [[0, at], [s.L, at], [s.L, at + s.span + s.overhang], [0, at + s.span + s.overhang]].map(([px, py]) => b.node([ox + px, py, STOREY]))
    const id = b.model.nextIds.element
    const args: JoistFloorArgs = { label: 'T16 floor', angle: 90, spacing: 400, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple', subfloor: 16, joists: 'elements' }
    b.writeRaw({ kind: 'element', entity: { id, eleType: 'joistFloor', nodes, args: args as unknown as Record<string, unknown> } })
    child(P.dead, { kind: 'floorLoad', args: { floor: id, loads: [{ kind: 'area', w: s.floor }] } satisfies FloorAreaLoadArgs as unknown as Record<string, unknown> })
  }

  // 17. A wall partly on a beam: the upper wall stands on the lower wall to x = lower and on a beam from the lower wall's end post (pinned
  // on its top corner) to a support at L; the beam's reactions are the lever rule on the upper studs' loads.
  {
    const s = S.partBeam, at = next(17, s.L)
    const lower = wall(17, 'part on beam (lower)', at, 0, s.lower), ids = beamNodes(at, s.lower, s.L, STOREY, b.model.elements.get(lower)!.nodes[2])
    lvlBeam(ids, 2, 302); b.support(ids.at(-1)!, [1, 2, 3, 4])
    line(P.dead, wall(17, 'part on beam', at, 1, s.L), s.L, s.dead)
  }
  // 18. A second transfer beam: over the gap between two lower walls, on their top corners, carrying an upper wall's line load and a
  // post's point load; each lower wall takes its own studs' loads plus the beam's reaction.
  {
    const s = S.pointBeam, at = next(18, s.L)
    const [a, c] = s.walls.map(([x0, x1], i) => wall(18, `point on beam (lower ${'AB'[i]})`, at, 0, x1 - x0, {}, WALL, x0))
    lvlBeam([...beamNodes(at, s.walls[0][1], s.walls[1][0] - 400, STOREY, b.model.elements.get(a)!.nodes[2]), b.model.elements.get(c)!.nodes[3]], 3, 356)
    const up = wall(18, 'point on beam', at, 1, s.L); line(P.dead, up, s.L, s.dead); point(P.dead, up, s.x, s.P)
  }
  // 19. A shorter wall in the stack: the upper wall's left pier end stands on the lower wall's window header (on a cripple); under wind
  // its hold-down pulls up on the header, whose jacks share the uplift by the lever rule.
  {
    const s = S.shortStack, at = next(19, s.L)
    line(P.dead, wall(19, 'short stack (lower)', at, 0, s.L, { openings: [win(s.window[0], s.window[1])] }), s.L, s.dead)
    const up = wall(19, 'short stack', at, 1, s.L - s.x0, {}, WALL, s.x0); line(P.dead, up, s.L - s.x0, s.dead); line(P.wind, up, s.L - s.x0, 0, s.wind)
  }
  // 20. An opening mid-stack: the top storey's studs over the window land on cripples, the header puts them on the jacks, and the studs
  // below the jambs carry them on down.
  { const s = S.midOpening, at = next(20, s.L); for (let k = 0; k < s.storeys; k++) line(P.dead, wall(20, 'mid-stack opening', at, k, s.L, k === 1 ? { openings: [win(s.window[0], s.window[1])] } : {}), s.L, s.dead) }
  // 21. Four walls radiating from one point: each its own plane, their top corners at the junction tied vertically (a common post), so
  // the point load there is shared by the four end posts.
  {
    const s = S.junction, at = next(21, 2 * s.arm, 2 * s.arm), c = [ox + s.arm, at + s.arm]
    const arms = ([[0, 1, 'N'], [1, 0, 'E'], [0, -1, 'S'], [-1, 0, 'W']] as const).map(([dx, dy, name]) => {
      const w = drawStudWall(b, c, [c[0] + dx * s.arm, c[1] + dy * s.arm], 0, STOREY, WALL, `T21 S1 junction ${name}`)!
      line(P.dead, w, s.arm, s.dead)
      return b.model.elements.get(w)!.nodes[3]
    })
    for (const n of arms.slice(1)) { const id = b.model.nextIds.mpConstraint; b.writeRaw({ kind: 'mpConstraint', entity: { id, kind: 'equalDOF', args: { rNodeTag: arms[0], cNodeTag: n, dofs: [3] } } }) }
    nodal(P.dead, arms[1], -s.P)
  }

  // 22. Joists off the studs: joist elements at 300 on walls with studs at 400 bear on the top plates between studs (attach points), and
  // each joist's end reaction reaches the studs either side by the lever rule.
  {
    const s = S.attach, at = next(22, s.L, s.span)
    wall(22, 'attach A', at, 0, s.L)
    wall(22, 'attach B', at + s.span, 0, s.L)
    const nodes = [[0, at], [s.L, at], [s.L, at + s.span], [0, at + s.span]].map(([px, py]) => b.node([ox + px, py, STOREY]))
    const id = b.model.nextIds.element
    const args: JoistFloorArgs = { label: 'T22 floor', angle: 90, spacing: s.spacing, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple', subfloor: 16, joists: 'elements' }
    b.writeRaw({ kind: 'element', entity: { id, eleType: 'joistFloor', nodes, args: args as unknown as Record<string, unknown> } })
    child(P.dead, { kind: 'floorLoad', args: { floor: id, loads: [{ kind: 'area', w: s.dead }] } satisfies FloorAreaLoadArgs as unknown as Record<string, unknown> })
  }

  // Every wall braced out of plane at its top nodes (Y, or X for a wall along Y), as the floor and roof would.
  for (const e of [...b.model.elements.values()]) {
    if (e.eleType !== 'studWall') continue
    const st = studWallArgs(e.args).stations, [p, q] = [e.nodes[0], e.nodes[1]].map((n) => b.model.nodes.get(n)!.coords)
    const out = Math.abs(q[0] - p[0]) >= Math.abs(q[1] - p[1]) ? 2 : 1
    for (const n of [e.nodes[2], e.nodes[3], ...st.flatMap((s, i) => (s.chord === 'top' ? [e.nodes[4 + i]] : []))]) if (!b.model.fixes.has(n)) b.support(n, [out])
  }

  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    ...([P.dead, P.live, 0, P.wind] as number[]).map((p): AnalysisCommand => (p ? { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [p], steps: 1, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-6, maxIter: 100 } } : { type: 'ANALYSIS_BLOCK', blockId: 'install-sheathing', params: {} })),
  ]
  const levels: LevelEntity[] = [1, 2, 3].map((i) => ({ id: i, label: `Level ${i + 1}`, height: STOREY }))
  return { ndm: 3, ndf: 6, units: LOADPATH_UNITS, writes: modelWrites(b.model), analysisCommands, gridlines: [{ id: 1, label: 'A', start: [-1200, 0], end: [x, 0] }, ...gridlines], levels }
}
