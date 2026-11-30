import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { LoadAssignment } from '@/app/types/model'
import type { AreaArgs } from '@/app/lib/areas'
import type { SoilSpring } from '@/app/lib/soilSprings'

/**
 * A combined mat foundation on Winkler soil, to show the soil springs (N, m, s):
 * - a 30 × 20 × 1.2 m mat (one area object) with a 2.0 m thick pad under the core (a second area filling the mat's opening, so the two
 *   sections conform along their edge), both on compression-only springs of ks = 20 MN/m³ and meshed at 1 m when the model runs;
 * - fourteen 4 m columns on a 6 × 7 m grid standing on it, and a core of two C-shaped 0.3 m shell walls (one area object per leg) on
 *   the pad, facing each other across a 2 m opening, with beams along their tops and coupling beams across the opening carrying the
 *   core's floor load;
 * - an exterior column 6 m beyond the east edge on a 4 × 4 × 0.8 m pad footing (a third area, on the same springs), tied back to the
 *   mat by a strap beam 1.2 m deep that bears on the soil between them (line springs, 0.6 m wide, meshed at compile into 0.5 m pieces)
 *   and runs on over the footing to the column;
 * - sliding springs at the mat's corners (node springs along X and Y) to hold it in plan.
 * Dead (self-weight and column loads) and live are held, then an overturning case pulls the west columns up and pushes the east ones down
 * with a push in X: the west edge lifts off the soil, which only the compression-only springs can show.
 */
const GRAVITY = 9.81
const KS = 2e7 // N/m³
const E = 25e9, NU = 0.2, RHO = 2400

export function matFoundationTemplate() {
  const writes: ModelWrite[] = []
  let node = 0, ele = 0, mat = 0
  const n = (x: number, y: number, z: number) => { writes.push({ kind: 'node', entity: { id: ++node, coords: [x, y, z] } }); return node }
  const xs = [3, 9, 15, 21, 27], ys = [3, 10, 17]

  writes.push(
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 1, eMod: E, nu: NU, h: 1.2, rho: RHO }, children: [] } },
    { kind: 'section', entity: { id: 2, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 2, eMod: E, nu: NU, h: 2.0, rho: RHO }, children: [] } },
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [1, 0, 0] } } },
    { kind: 'geomTransf', entity: { id: 2, transfType: 'Linear', args: { type: 'Linear', transfTag: 2, vecxz: [0, 0, 1] } } },
  )
  const soil: SoilSpring = { k: KS, behavior: 'compression', dir: 'normal' }
  // The mat's outline (counter-clockwise from above, so the soil is below its back face), with the east edge's strap node, and the
  // core pad's outline as its opening; the pad is the second area, through the same four nodes.
  const outline = [n(0, 0, 0), n(30, 0, 0), n(30, 10, 0), n(30, 20, 0), n(0, 20, 0)]
  const pad = [n(12, 7, 0), n(18, 7, 0), n(18, 13, 0), n(12, 13, 0)]
  const area = (nodes: number[], args: AreaArgs & { soil?: SoilSpring }) => { writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'area', nodes, args: args as unknown as Record<string, unknown> } }); return ele }
  const matId = area([...outline, ...pad], { secTag: 1, meshSize: 1, shellType: 'quad', openings: [4], label: 'Mat', soil })
  const padId = area(pad, { secTag: 2, meshSize: 1, shellType: 'quad', label: 'Core pad', soil })

  // Columns: 0.6 × 0.6, 4 m, from the mat up; their tops carry the loads. None at the core.
  const column = { A: 0.36, E, G: E / 2.4, J: 0.0183, Iy: 0.0108, Iz: 0.0108 }
  const tops = new Map<string, number>()
  for (const x of xs) for (const y of ys) {
    if (x === 15 && y === 10) continue
    const base = n(x, y, 0), top = n(x, y, 4)
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [base, top], args: { ...column, transfTag: 1 } } })
    tops.set(`${x},${y}`, top)
  }
  // The core: two Cs (web 4 m along Y at x = 13 and x = 17, flanges 1 m toward the centre) standing on the pad, 4 m tall, one area per
  // leg; top beams along the Cs (0.3 × 0.6) and coupling beams (0.3 × 0.8) across the opening at y = 8 and y = 12.
  writes.push({ kind: 'section', entity: { id: 3, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 3, eMod: E, nu: NU, h: 0.3, rho: RHO }, children: [] } })
  const corner = new Map<string, number>()
  const at = (x: number, y: number, z: number) => { const k = `${x},${y},${z}`; let id = corner.get(k); if (id === undefined) { id = n(x, y, z); corner.set(k, id) } return id }
  const walls: number[] = [], topBeams: number[] = [], webTops: number[] = []
  const topBeam = { A: 0.18, E, G: E / 2.4, J: 0.0037, Iy: 0.0054, Iz: 0.00135 }, coupling = { A: 0.24, E, G: E / 2.4, J: 0.0050, Iy: 0.0128, Iz: 0.0018 }
  for (const [web, tip] of [[13, 14], [17, 16]] as const) {
    const legs: [number, number][][] = [[[tip, 8], [web, 8]], [[web, 8], [web, 12]], [[web, 12], [tip, 12]]]
    for (const [[x0, y0], [x1, y1]] of legs) {
      walls.push(area([at(x0, y0, 0), at(x1, y1, 0), at(x1, y1, 4), at(x0, y0, 4)], { secTag: 3, meshSize: 1, shellType: 'quad', label: `Core ${web < 15 ? 'west' : 'east'}`, }))
      topBeams.push(++ele)
      writes.push({ kind: 'element', entity: { id: ele, eleType: 'ElasticBeamColumn', nodes: [at(x0, y0, 4), at(x1, y1, 4)], args: { ...topBeam, transfTag: 2 } } })
    }
    webTops.push(at(web, 8, 4), at(web, 12, 4))
  }
  for (const y of [8, 12]) writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [at(14, y, 4), at(16, y, 4)], args: { ...coupling, transfTag: 2 } } })

  // The exterior column on its pad footing (34–38 × 8–12, on the mat's 1 m lines so it adds none), and the strap beam (0.6 × 1.2) from
  // the mat's east edge: on line springs up to the footing's edge, then over the footing (which bears there) to the column.
  writes.push({ kind: 'section', entity: { id: 4, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 4, eMod: E, nu: NU, h: 0.8, rho: RHO }, children: [] } })
  const footingId = area([n(34, 8, 0), n(38, 8, 0), n(38, 12, 0), n(34, 12, 0)], { secTag: 4, meshSize: 1, shellType: 'quad', label: 'Footing', soil })
  const colBase = n(36, 10, 0), extTop = n(36, 10, 4), footEdge = n(34, 10, 0)
  writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [colBase, extTop], args: { ...column, transfTag: 1 } } })
  const strap = { A: 0.72, E, G: E / 2.4, J: 0.0493, Iy: 0.0864, Iz: 0.0216, transfTag: 2 }
  writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [outline[2], footEdge], args: { ...strap, autoMesh: { atIntersections: false, maxLength: 0.5 }, soil: { k: KS * 0.6, behavior: 'compression', dir: 'z' } } } })
  writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [footEdge, colBase], args: { ...strap } } })

  // Node springs: the mat's corners sliding (X and Y, 100 MN/m each), each a zero-length
  // to a new fixed node at its place, as Edit › Node springs makes them.
  const material = (type: 'Elastic' | 'ENT', e: number) => { writes.push({ kind: 'material', entity: { id: ++mat, kind: 'uniaxial', matType: type, args: { matTag: mat, matType: type, e }, usage: 'force-deformation' } }); return mat }
  const spring = (at: number, coords: [number, number, number], m: number) => {
    const ground = n(...coords)
    writes.push({ kind: 'fix', entity: { nodeId: ground, dofs: [1, 2, 3, 4, 5, 6] } })
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'zeroLength', nodes: [ground, at], args: { mat: [m, m], dir: [1, 2] } } })
  }
  const slide = material('Elastic', 1e8)
  for (const [i, c] of [[0, [0, 0, 0]], [1, [30, 0, 0]], [3, [30, 20, 0]], [4, [0, 20, 0]]] as const) spring(outline[i], [...c] as [number, number, number], slide)

  // Loads (N): dead and live at the column tops by position (corner, edge, interior, core), the mat's self-weight; overturning.
  const kN = 1e3
  const load = (top: number, fx: number, fz: number): LoadAssignment => ({ kind: 'load', args: { nodeTag: top, values: [fx, 0, fz, 0, 0, 0] } })
  const where = (x: number, y: number) => ((x === 3 || x === 27) && (y === 3 || y === 17) ? 'corner' : x === 3 || x === 27 || y === 3 || y === 17 ? 'edge' : 'interior')
  const DEAD = { corner: 1200, edge: 2000, interior: 3200 }, LIVE = { corner: 400, edge: 700, interior: 1200 }
  // The core's floor load (9 MN dead, 2.5 MN live) spread along its 12 m of top beams, downward.
  const coreLoad = (total: number): LoadAssignment => ({ kind: 'eleLoad', args: { eleTags: topBeams, wy: 0, wz: -(total * kN) / 12, wx: 0 } })
  const cols = [...tops].map(([k, top]) => { const [x, y] = k.split(',').map(Number); return { x, y, top, at: where(x, y) as keyof typeof DEAD } })
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite => ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead', [
      { kind: 'eleLoad', args: { eleTags: [matId, padId, footingId, ...walls], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -GRAVITY } },
      ...cols.map((c) => load(c.top, 0, -DEAD[c.at] * kN)), load(extTop, 0, -2500 * kN), coreLoad(9000),
    ]),
    pattern(2, 'Live', [...cols.map((c) => load(c.top, 0, -LIVE[c.at] * kN)), load(extTop, 0, -800 * kN), coreLoad(2500)]),
    // Overturning from a tall frame above: the west line pulled up, the east line pushed down, 300 kN per column in X.
    // The core takes 2 MN of it at its web tops.
    pattern(3, 'Overturning', [...cols.map((c) => load(c.top, 300 * kN, (c.x === 3 ? 6000 : c.x === 27 ? -6000 : 0) * kN)), ...webTops.map((t) => load(t, 500 * kN, 0))]),
  )

  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1, 2], steps: 4, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-6, maxIter: 100 } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [3], steps: 8, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-6, maxIter: 100 } },
  ]
  const grid = (label: string, start: number[], end: number[], id: number): GridlineEntity => ({ id, label, start, end })
  const gridlines = [...xs.map((x, i) => grid(String(i + 1), [x, -2], [x, 22], i + 1)), grid('6', [36, -2], [36, 22], 6), ...ys.map((y, i) => grid('ABC'[i], [-2, y], [38, y], 7 + i))]
  const levels: LevelEntity[] = [{ id: 1, label: 'Mat', height: 0 }, { id: 2, label: 'Level 1', height: 4 }]
  return { ndm: 3 as const, ndf: 6, writes, analysisCommands, gridlines, levels }
}
