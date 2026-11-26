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
 * Stud-wall load paths: a test rig of common framing conditions, each a separate wall line (or three, for the interior bearing wall) laid
 * out along Y, with dead and live gravity and, on one wall, wind. Every wall is 2x6 S-P-F at 400 with `Direct` top plates (the top plate
 * as blocking: loads go to the studs by tributary width, as in a hand takedown), a 254 floor zone, O86 bearing and hold-downs, braced out
 * of plane at its top nodes. The analysis runs Dead, Live and Wind as three held stages, so each case's member forces are the change over
 * its stage. `studWallTestTemplate.test.ts` checks every scenario against its hand takedown. N, mm, s.
 */
export const LOADPATH_UNITS: BaseUnits = { length: 'mm', force: 'N', time: 's' }
const H = 2440, DEPTH = 254, STOREY = H + DEPTH, GAP = 6000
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
} as const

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
  /** A wall line along X at `y` from `x0`, storey `k` (0 = ground) — label "T<n> S<k+1> <name>". */
  const wall = (n: number, name: string, y: number, k: number, L: number, extra: Parameters<typeof drawStudWall>[7] = {}, t: StudWallTemplate = WALL, x0 = 0, z0 = k * STOREY) =>
    drawStudWall(b, [x0, y], [x0 + L, y], z0, z0 + STOREY, t, `T${n} S${k + 1} ${name}`, extra)!
  const topNode = (wallId: number, x: number) => {
    const e = b.model.elements.get(wallId)!, st = studWallArgs(e.args).stations
    if (x <= 0) return e.nodes[3]
    const i = st.findIndex((s) => s.chord === 'top' && Math.abs(s.x - x) < 1e-6)
    return i < 0 ? e.nodes[2] : e.nodes[4 + i]
  }
  let y = 0
  const next = (depth = 0) => { const at = y; y += GAP + depth; return at }

  // 1. A three-storey wall: each storey's floor as a line load on its top.
  { const s = S.multi, at = next(); for (let k = 0; k < s.storeys; k++) { const w = wall(1, 'multi-storey', at, k, s.L); line(P.dead, w, s.L, s.dead); line(P.live, w, s.L, s.live) } }
  // 2. A window and a door: header, jacks, cripples, kings.
  { const s = S.openings, at = next(); const w = wall(2, 'openings', at, 0, s.L, { openings: [win(s.window[0], s.window[1]), door(s.door[0], s.door[1])] }); line(P.dead, w, s.L, s.dead) }
  // 3. A three-ply post in every storey under a beam on the roof wall: the beam spans 3 m across the wall (pinned on the post's top node,
  // supported at the far end) with a point load at midspan, so the post takes P/2.
  {
    const s = S.post, at = next(s.beamSpan)
    let top = 0
    for (let k = 0; k < s.storeys; k++) { top = wall(3, 'post', at, k, s.L, { posts: [{ x: s.x, plies: s.plies }] }); line(P.dead, top, s.L, s.dead) }
    const z = s.storeys * STOREY, a = topNode(top, s.x), m = b.node([s.x, at + s.beamSpan / 2, z]), f = b.node([s.x, at + s.beamSpan, z])
    const sc = lumberScale(LOADPATH_UNITS, H), E = gradeE('lvl', undefined, sc), bw = 2 * 45, d = 302 // (2) 1¾×11⅞ LVL
    const transfTag = b.transform([0, 1, 0], 'Linear')
    const beam = { A: bw * d, E, G: E / 16, J: (d * bw ** 3 / 3) * (1 - 0.63 * bw / d), Iy: bw * d ** 3 / 12, Iz: d * bw ** 3 / 12, transfTag }
    for (const [i, j] of [[a, m], [m, f]]) b.writeRaw({ kind: 'element', entity: { id: b.model.nextIds.element, eleType: 'ElasticBeamColumn', nodes: [i, j], args: { ...beam } } })
    b.support(f, [1, 2, 3, 5])
    nodal(P.dead, m, -s.P)
  }
  // 4. A post in the top storey lands on the header of a window below (a cripple under it) and the jacks carry it to studs in the storey below.
  {
    const s = S.header, at = next()
    for (let k = 0; k < s.storeys; k++) {
      const w = k === 1 ? wall(4, 'post on header', at, k, s.L, { openings: [win(s.window[0], s.window[1])], studs: [s.x] }) : k === 2 ? wall(4, 'post on header', at, k, s.L, { posts: [{ x: s.x, plies: s.plies }] }) : wall(4, 'post on header', at, k, s.L)
      line(P.dead, w, s.L, s.dead)
      if (k === 2) nodal(P.dead, topNode(w, s.x), -s.P)
    }
  }
  // 5. Studs that don't line up: an upper wall at 300 on a lower wall at 400.
  { const s = S.misaligned, at = next(); line(P.dead, wall(5, 'misaligned', at, 0, s.L), s.L, s.dead); line(P.dead, wall(5, 'misaligned', at, 1, s.L, {}, { ...WALL, spacing: s.upper }), s.L, s.dead) }
  // 6. A point load on the top plate between two studs: Direct (lever rule) and, beside it, a continuous top plate (Beam).
  {
    const s = S.between, at = next()
    point(P.dead, wall(6, 'between studs (direct)', at, 0, s.L), s.x, s.P)
    point(P.dead, wall(6, 'between studs (beam)', at, 0, s.L, {}, { ...WALL, topDistribution: 'beam' }, s.L + 1200), s.x, s.P)
  }
  // 7. A girder on the end post of a two-storey wall.
  { const s = S.girder, at = next(); for (let k = 0; k < s.storeys; k++) { const w = wall(7, 'girder', at, k, s.L); line(P.dead, w, s.L, s.dead); if (k === s.storeys - 1) nodal(P.dead, topNode(w, 0), -s.P) } }
  // 8. Three parallel walls under a floor continuous over two 4 m spans: the middle wall takes 1.25 wL.
  {
    const s = S.interior, at = next(2 * s.span)
    for (let j = 0; j < 3; j++) wall(8, ['outer A', 'interior', 'outer B'][j], at + j * s.span, 0, s.L)
    const nodes = [[0, at], [s.L, at], [s.L, at + 2 * s.span], [0, at + 2 * s.span]].map(([px, py]) => b.node([px, py, STOREY]))
    const id = b.model.nextIds.element
    const args: JoistFloorArgs = { label: 'T8 floor', angle: 90, spacing: 400, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'continuous', subfloor: 16 }
    b.writeRaw({ kind: 'element', entity: { id, eleType: 'joistFloor', nodes, args: args as unknown as Record<string, unknown> } })
    const load: FloorAreaLoadArgs = { floor: id, loads: [{ kind: 'area', w: s.dead }] }
    child(P.dead, { kind: 'floorLoad', args: load as unknown as Record<string, unknown> })
  }
  // 9. A wall on a simply supported transfer beam (LVL, nodes at 400 under the wall) that overhangs both ends by 600.
  {
    const s = S.transfer, at = next()
    const sc = lumberScale(LOADPATH_UNITS, H), E = gradeE('lvl', undefined, sc), bw = 3 * 45, d = 356 // (3) 1¾×14 LVL
    const transfTag = b.transform([1, 0, 0], 'Linear')
    const beam = { A: bw * d, E, G: E / 16, J: (d * bw ** 3 / 3) * (1 - 0.63 * bw / d), Iy: bw * d ** 3 / 12, Iz: d * bw ** 3 / 12, transfTag }
    const xs = [s.beam[0], ...Array.from({ length: s.L / 400 + 1 }, (_, i) => i * 400), s.beam[1]]
    const ids = xs.map((x) => b.node([x, at, s.z]))
    for (let i = 0; i + 1 < ids.length; i++) b.writeRaw({ kind: 'element', entity: { id: b.model.nextIds.element, eleType: 'ElasticBeamColumn', nodes: [ids[i], ids[i + 1]], args: { ...beam } } })
    b.support(ids[0], [1, 2, 3, 4]); b.support(ids.at(-1)!, [2, 3])
    line(P.dead, wall(9, 'on transfer beam', at, 0, s.L, {}, WALL, 0, s.z), s.L, s.dead)
  }
  // 10. Openings that don't stack: an upper window beside the lower one, sharing the edge at 2400.
  {
    const s = S.offset, at = next()
    line(P.dead, wall(10, 'offset openings', at, 0, s.L, { openings: [win(s.lower[0], s.lower[1])] }), s.L, s.dead)
    line(P.dead, wall(10, 'offset openings', at, 1, s.L, { openings: [win(s.upper[0], s.upper[1])] }), s.L, s.dead)
  }
  // 11. Gravity and wind on one wall: the end posts' forces are the gravity tributary ± the overturning M/jd.
  { const s = S.lateral, at = next(); const w = wall(11, 'gravity + wind', at, 0, s.L); line(P.dead, w, s.L, s.dead); line(P.wind, w, s.L, 0, s.wind) }

  // Every wall braced out of plane (Y) at its top nodes, as the floor and roof would.
  for (const e of [...b.model.elements.values()]) {
    if (e.eleType !== 'studWall') continue
    const st = studWallArgs(e.args).stations
    for (const n of [e.nodes[2], e.nodes[3], ...st.flatMap((s, i) => (s.chord === 'top' ? [e.nodes[4 + i]] : []))]) if (!b.model.fixes.has(n)) b.support(n, [2])
  }

  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    ...([P.dead, P.live, P.wind] as number[]).map((p): AnalysisCommand => ({ type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [p], steps: 1, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-8, maxIter: 100 } })),
  ]
  const levels: LevelEntity[] = [1, 2, 3].map((i) => ({ id: i, label: `Level ${i + 1}`, height: STOREY }))
  return { ndm: 3, ndf: 6, units: LOADPATH_UNITS, writes: modelWrites(b.model), analysisCommands, gridlines: [], levels }
}
