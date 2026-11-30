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
 * - fifteen 4 m columns on a 6 × 7 m grid standing on it, the core column heavier;
 * - an exterior column 6 m beyond the east edge on a pile (a node spring, both ways), tied back to the mat by a strap beam 1.2 m deep
 *   that bears on the soil along its length (line springs, 0.6 m wide, meshed at compile into 0.5 m pieces);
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
  const area = (nodes: number[], args: AreaArgs & { soil: SoilSpring }) => { writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'area', nodes, args: args as unknown as Record<string, unknown> } }); return ele }
  const matId = area([...outline, ...pad], { secTag: 1, meshSize: 1, shellType: 'quad', openings: [4], label: 'Mat', soil })
  const padId = area(pad, { secTag: 2, meshSize: 1, shellType: 'quad', label: 'Core pad', soil })

  // Columns: 0.6 × 0.6, 4 m, from the mat up; their tops carry the loads.
  const column = { A: 0.36, E, G: E / 2.4, J: 0.0183, Iy: 0.0108, Iz: 0.0108 }
  const tops = new Map<string, number>()
  for (const x of xs) for (const y of ys) {
    const base = n(x, y, 0), top = n(x, y, 4)
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [base, top], args: { ...column, transfTag: 1 } } })
    tops.set(`${x},${y}`, top)
  }
  // The exterior column on its pile, and the strap beam (0.6 × 1.2) from the mat's east edge to it, bearing on the soil.
  const pileHead = n(36, 10, 0), extTop = n(36, 10, 4)
  writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [pileHead, extTop], args: { ...column, transfTag: 1 } } })
  const strapId = ++ele
  writes.push({ kind: 'element', entity: { id: strapId, eleType: 'ElasticBeamColumn', nodes: [outline[2], pileHead], args: { A: 0.72, E, G: E / 2.4, J: 0.0493, Iy: 0.0864, Iz: 0.0216, transfTag: 2, autoMesh: { atIntersections: false, maxLength: 0.5 }, soil: { k: KS * 0.6, behavior: 'compression', dir: 'z' } } } })

  // Node springs: the pile (vertical, both ways, 500 MN/m) and the mat's corners sliding (X and Y, 100 MN/m each), each a zero-length
  // to a new fixed node at its place, as Edit › Node springs makes them.
  const material = (type: 'Elastic' | 'ENT', e: number) => { writes.push({ kind: 'material', entity: { id: ++mat, kind: 'uniaxial', matType: type, args: { matTag: mat, matType: type, e }, usage: 'force-deformation' } }); return mat }
  const spring = (at: number, coords: [number, number, number], m: number, dir: number) => {
    const ground = n(...coords)
    writes.push({ kind: 'fix', entity: { nodeId: ground, dofs: [1, 2, 3, 4, 5, 6] } })
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'zeroLength', nodes: [ground, at], args: { mat: [m, m].slice(0, dir === 3 ? 1 : 2), dir: dir === 3 ? [3] : [1, 2] } } })
  }
  spring(pileHead, [36, 10, 0], material('Elastic', 5e8), 3)
  const slide = material('Elastic', 1e8)
  for (const [i, c] of [[0, [0, 0, 0]], [1, [30, 0, 0]], [3, [30, 20, 0]], [4, [0, 20, 0]]] as const) spring(outline[i], [...c] as [number, number, number], slide, 0)

  // Loads (N): dead and live at the column tops by position (corner, edge, interior, core), the mat's self-weight; overturning.
  const kN = 1e3
  const load = (top: number, fx: number, fz: number): LoadAssignment => ({ kind: 'load', args: { nodeTag: top, values: [fx, 0, fz, 0, 0, 0] } })
  const where = (x: number, y: number) => (x === 15 && y === 10 ? 'core' : (x === 3 || x === 27) && (y === 3 || y === 17) ? 'corner' : x === 3 || x === 27 || y === 3 || y === 17 ? 'edge' : 'interior')
  const DEAD = { corner: 1200, edge: 2000, interior: 3200, core: 9000 }, LIVE = { corner: 400, edge: 700, interior: 1200, core: 2500 }
  const cols = [...tops].map(([k, top]) => { const [x, y] = k.split(',').map(Number); return { x, y, top, at: where(x, y) as keyof typeof DEAD } })
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite => ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead', [
      { kind: 'eleLoad', args: { eleTags: [matId, padId], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -GRAVITY } },
      ...cols.map((c) => load(c.top, 0, -DEAD[c.at] * kN)), load(extTop, 0, -2500 * kN),
    ]),
    pattern(2, 'Live', [...cols.map((c) => load(c.top, 0, -LIVE[c.at] * kN)), load(extTop, 0, -800 * kN)]),
    // Overturning from a tall frame above: the west line pulled up, the east line pushed down, 300 kN per column in X.
    pattern(3, 'Overturning', cols.map((c) => load(c.top, 300 * kN, (c.x === 3 ? 6000 : c.x === 27 ? -6000 : 0) * kN))),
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
