import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { LoadAssignment } from '@/app/types/model'
import type { AreaArgs } from '@/app/lib/areas'
import type { SoilSpring } from '@/app/lib/soilSprings'

/**
 * Isolated spread footings under a one-storey 3D frame (N, m): a 2 × 2-bay moment frame (7 m bays, 4 m tall) whose nine columns stand
 * on square pad footings, each an area object on compression-only soil springs (ks = 30 MN/m³), larger under the interior column.
 * Sliding springs (node springs in X and Y) at each column base hold the frame in plan. Gravity is held, then a lateral load in X
 * rocks the footings: the windward edges of some lift off, which the bearing pressure contour shows.
 */
export function spreadFootingsTemplate() {
  const E = 30e9, bay = 7, height = 4, KS = 3e7, kN = 1e3
  const writes: ModelWrite[] = []
  let node = 0, ele = 0
  const n = (x: number, y: number, z: number) => { writes.push({ kind: 'node', entity: { id: ++node, coords: [x, y, z] } }); return node }
  writes.push(
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 1, eMod: E, nu: 0.2, h: 0.6, rho: 2400 }, children: [] } },
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [1, 0, 0] } } },
    { kind: 'geomTransf', entity: { id: 2, transfType: 'Linear', args: { type: 'Linear', transfTag: 2, vecxz: [0, 0, 1] } } },
    { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { matTag: 1, matType: 'Elastic', e: 5e7 }, usage: 'force-deformation' } },
  )
  const soil: SoilSpring = { k: KS, behavior: 'compression', dir: 'normal' }
  const column = { A: 0.25, E, G: E / 2.4, J: 0.0088, Iy: 0.0052, Iz: 0.0052, transfTag: 1 }, beam = { A: 0.24, E, G: E / 2.4, J: 0.0050, Iy: 0.0072, Iz: 0.0032, transfTag: 2 }
  const footings: number[] = [], tops = new Map<string, number>()
  for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) {
    const x = i * bay, y = j * bay, half = i === 1 && j === 1 ? 1.5 : 1.1
    // The footing (corners first, counter-clockwise from above, so the soil is below), then the column base at its centre.
    const corners = [n(x - half, y - half, 0), n(x + half, y - half, 0), n(x + half, y + half, 0), n(x - half, y + half, 0)]
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'area', nodes: corners, args: { secTag: 1, meshSize: 0.4, shellType: 'quad', label: `Footing ${'ABC'[j]}${i + 1}`, soil } as AreaArgs as unknown as Record<string, unknown> } })
    footings.push(ele)
    const base = n(x, y, 0), top = n(x, y, height), ground = n(x, y, 0)
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [base, top], args: column } })
    // Sliding: a zero-length from a fixed node at the base, X and Y.
    writes.push({ kind: 'fix', entity: { nodeId: ground, dofs: [1, 2, 3, 4, 5, 6] } })
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'zeroLength', nodes: [ground, base], args: { mat: [1, 1], dir: [1, 2] } } })
    tops.set(`${i},${j}`, top)
  }
  const beams: number[] = []
  for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) {
    for (const [di, dj] of [[1, 0], [0, 1]]) {
      const b = tops.get(`${i + di},${j + dj}`)
      if (b === undefined) continue
      writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [tops.get(`${i},${j}`)!, b], args: beam } })
      beams.push(ele)
    }
  }
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite => ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  const interior = (k: string) => k === '1,1'
  writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    // Footings' own weight; the roof and floors above as column loads (edge 400 kN, interior 900 kN) and 25 kN/m on the beams.
    pattern(1, 'Dead', [
      { kind: 'eleLoad', args: { eleTags: footings, loadType: 'Shell self-weight', bx: 0, by: 0, bz: -9.81 } },
      ...[...tops].map(([k, t]): LoadAssignment => ({ kind: 'load', args: { nodeTag: t, values: [0, 0, -(interior(k) ? 900 : 400) * kN, 0, 0, 0] } })),
      { kind: 'eleLoad', args: { eleTags: beams, wy: 0, wz: -25 * kN, wx: 0 } },
    ]),
    pattern(2, 'Live', [...tops].map(([k, t]): LoadAssignment => ({ kind: 'load', args: { nodeTag: t, values: [0, 0, -(interior(k) ? 300 : 120) * kN, 0, 0, 0] } }))),
    pattern(3, 'Lateral', [...tops.values()].map((t): LoadAssignment => ({ kind: 'load', args: { nodeTag: t, values: [180 * kN, 0, 0, 0, 0, 0] } }))),
  )
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1, 2], steps: 2, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-6, maxIter: 100 } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [3], steps: 6, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-6, maxIter: 100 } },
  ]
  const grid = (id: number, label: string, start: number[], end: number[]): GridlineEntity => ({ id, label, start, end })
  const gridlines = [0, 1, 2].flatMap((k) => [grid(k + 1, String(k + 1), [k * bay, -3], [k * bay, 2 * bay + 3]), grid(k + 4, 'ABC'[k], [-3, k * bay], [2 * bay + 3, k * bay])])
  const levels: LevelEntity[] = [{ id: 1, label: 'Footings', height: 0 }, { id: 2, label: 'Roof', height }]
  return { ndm: 3 as const, ndf: 6, writes, analysisCommands, gridlines, levels }
}

const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite => ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
const nodeLoad = (nodeTag: number, fx: number, fz: number): LoadAssignment => ({ kind: 'load', args: { nodeTag, values: [fx, 0, fz, 0, 0, 0] } })
const plate = (id: number, h: number): ModelWrite => ({ kind: 'section', entity: { id, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: id, eMod: 30e9, nu: 0.2, h, rho: 2400 }, children: [] } })
const statics = (gravity: number[], lateral: number[]): AnalysisCommand[] => [
  { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
  { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: gravity, steps: 2, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-6, maxIter: 100 } },
  { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: lateral, steps: 6, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-6, maxIter: 100 } },
]

/** A small model writer: numbered nodes and elements, area objects, and sliding springs (a zero-length in X and Y to a fixed node). */
function writer() {
  const writes: ModelWrite[] = []
  let node = 0, ele = 0
  const api = {
    writes,
    node: (x: number, y: number, z: number) => { writes.push({ kind: 'node', entity: { id: ++node, coords: [x, y, z] } }); return node },
    element: (eleType: string, nodes: number[], args: Record<string, unknown>) => { writes.push({ kind: 'element', entity: { id: ++ele, eleType, nodes, args } }); return ele },
    area: (nodes: number[], args: AreaArgs & { soil?: SoilSpring }) => api.element('area', nodes, args as unknown as Record<string, unknown>),
    slide: (at: number, mat: number) => {
      const c = (writes.find((w) => w.kind === 'node' && w.entity.id === at) as { entity: { coords: number[] } }).entity.coords
      const ground = api.node(c[0], c[1], c[2])
      writes.push({ kind: 'fix', entity: { nodeId: ground, dofs: [1, 2, 3, 4, 5, 6] } })
      return api.element('zeroLength', [ground, at], { mat: [mat, mat], dir: [1, 2] })
    },
  }
  return api
}
const SOIL: SoilSpring = { k: 3e7, behavior: 'compression', dir: 'normal' }

/**
 * A shear-wall core on its own footing (N, m): two C-shaped 0.3 m walls, 12 m tall (one area per leg), facing each other across a 2 m
 * opening, on a 12 × 10 × 1.5 m footing (an area on compression-only springs, ks = 30 MN/m³) meshed at 0.5 m. Top beams carry the
 * floors' load, coupling beams cross the opening. Gravity is held, then wind at the top overturns the core: the windward part of the
 * footing lifts off, and the bearing pressure piles up under the leeward edge.
 */
export function coreFootingTemplate() {
  const w = writer(), E = 30e9, kN = 1e3, H = 12
  w.writes.push(plate(1, 1.5), plate(2, 0.3),
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [0, 0, 1] } } },
    { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { matTag: 1, matType: 'Elastic', e: 2e8 }, usage: 'force-deformation' } })
  const fc = [w.node(-6, -5, 0), w.node(6, -5, 0), w.node(6, 5, 0), w.node(-6, 5, 0)]
  const footing = w.area(fc, { secTag: 1, meshSize: 0.5, shellType: 'quad', label: 'Core footing', soil: SOIL })
  const pts = new Map<string, number>()
  const at = (x: number, y: number, z: number) => { const k = `${x},${y},${z}`; let id = pts.get(k); if (id === undefined) { id = w.node(x, y, z); pts.set(k, id) } return id }
  const walls: number[] = [], beams: number[] = [], webTops: number[] = []
  const topBeam = { A: 0.18, E, G: E / 2.4, J: 0.0037, Iy: 0.0054, Iz: 0.00135, transfTag: 1 }, coupling = { A: 0.24, E, G: E / 2.4, J: 0.0050, Iy: 0.0128, Iz: 0.0018, transfTag: 1 }
  for (const [web, tip] of [[-2, -1], [2, 1]] as const) {
    for (const [[x0, y0], [x1, y1]] of [[[tip, -2], [web, -2]], [[web, -2], [web, 2]], [[web, 2], [tip, 2]]] as const) {
      walls.push(w.area([at(x0, y0, 0), at(x1, y1, 0), at(x1, y1, H), at(x0, y0, H)], { secTag: 2, meshSize: 1, shellType: 'quad', label: `Core ${web < 0 ? 'west' : 'east'}` }))
      beams.push(w.element('ElasticBeamColumn', [at(x0, y0, H), at(x1, y1, H)], topBeam))
    }
    webTops.push(at(web, -2, H), at(web, 2, H))
  }
  for (const y of [-2, 2]) w.element('ElasticBeamColumn', [at(-1, y, H), at(1, y, H)], coupling)
  for (const c of fc) w.slide(c, 1)
  // Floors on the core: 6 MN dead, 1.5 MN live along its 12 m of top beams; wind 2.4 MN at the top.
  const onBeams = (total: number): LoadAssignment => ({ kind: 'eleLoad', args: { eleTags: beams, wy: 0, wz: -(total * kN) / 12, wx: 0 } })
  w.writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead', [{ kind: 'eleLoad', args: { eleTags: [footing, ...walls], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -9.81 } }, onBeams(6000)]),
    pattern(2, 'Live', [onBeams(1500)]),
    pattern(3, 'Wind', webTops.map((t) => nodeLoad(t, 600 * kN, 0))),
  )
  const levels: LevelEntity[] = [{ id: 1, label: 'Footing', height: 0 }, { id: 2, label: 'L1', height: 4 }, { id: 3, label: 'L2', height: 4 }, { id: 4, label: 'Roof', height: 4 }]
  const grid = (id: number, label: string, start: number[], end: number[]): GridlineEntity => ({ id, label, start, end })
  const gridlines = [grid(1, '1', [-2, -7], [-2, 7]), grid(2, '2', [2, -7], [2, 7]), grid(3, 'A', [-8, -2], [8, -2]), grid(4, 'B', [-8, 2], [8, 2])]
  return { ndm: 3 as const, ndf: 6, writes: w.writes, analysisCommands: statics([1, 2], [3]), gridlines, levels }
}

/**
 * A strap footing (N, m): an exterior column on the property line stands at the edge of its pad (2.5 × 3 m, so the load is eccentric),
 * tied by a 0.6 × 1.2 m strap beam to the interior column's 3 × 3 m pad 7 m away. The strap resists the exterior pad's tendency to tip
 * toward the property line and evens out its bearing. Both pads are 0.7 m area objects on compression-only springs (ks = 30 MN/m³)
 * meshed at 0.25 m; the strap lies on them and is split at their mesh nodes, and bears on nothing between them (as designed).
 */
export function strapFootingTemplate() {
  const w = writer(), E = 30e9, kN = 1e3
  w.writes.push(plate(1, 0.7),
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [1, 0, 0] } } },
    { kind: 'geomTransf', entity: { id: 2, transfType: 'Linear', args: { type: 'Linear', transfTag: 2, vecxz: [0, 0, 1] } } },
    { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { matTag: 1, matType: 'Elastic', e: 5e7 }, usage: 'force-deformation' } })
  const exterior = w.area([w.node(-0.3, -1.5, 0), w.node(2.2, -1.5, 0), w.node(2.2, 1.5, 0), w.node(-0.3, 1.5, 0)], { secTag: 1, meshSize: 0.25, shellType: 'quad', label: 'Exterior pad', soil: SOIL })
  const interior = w.area([w.node(5.5, -1.5, 0), w.node(8.5, -1.5, 0), w.node(8.5, 1.5, 0), w.node(5.5, 1.5, 0)], { secTag: 1, meshSize: 0.25, shellType: 'quad', label: 'Interior pad', soil: SOIL })
  const column = { A: 0.25, E, G: E / 2.4, J: 0.0088, Iy: 0.0052, Iz: 0.0052, transfTag: 1 }
  const baseA = w.node(0, 0, 0), topA = w.node(0, 0, 4), baseB = w.node(7, 0, 0), topB = w.node(7, 0, 4)
  w.element('ElasticBeamColumn', [baseA, topA], column)
  w.element('ElasticBeamColumn', [baseB, topB], column)
  w.element('ElasticBeamColumn', [baseA, baseB], { A: 0.72, E, G: E / 2.4, J: 0.0493, Iy: 0.0864, Iz: 0.0216, transfTag: 2, label: 'Strap' })
  w.slide(baseA, 1); w.slide(baseB, 1)
  w.writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead', [{ kind: 'eleLoad', args: { eleTags: [exterior, interior], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -9.81 } }, nodeLoad(topA, 0, -1500 * kN), nodeLoad(topB, 0, -2500 * kN)]),
    pattern(2, 'Live', [nodeLoad(topA, 0, -500 * kN), nodeLoad(topB, 0, -800 * kN)]),
    pattern(3, 'Wind', [nodeLoad(topA, 80 * kN, 0), nodeLoad(topB, 80 * kN, 0)]),
  )
  const grid = (id: number, label: string, start: number[], end: number[]): GridlineEntity => ({ id, label, start, end })
  const gridlines = [grid(1, '1', [0, -3], [0, 3]), grid(2, '2', [7, -3], [7, 3]), grid(3, 'A', [-2, 0], [10, 0])]
  const levels: LevelEntity[] = [{ id: 1, label: 'Footings', height: 0 }, { id: 2, label: 'Level 1', height: 4 }]
  return { ndm: 3 as const, ndf: 6, writes: w.writes, analysisCommands: statics([1, 2], [3]), gridlines, levels }
}

/** A planar wall on a pad footing: lengths in m, loads in kN/m and kN, ks in MN/m³. */
export interface WallFootingParams {
  wallLength: number; wallHeight: number; wallThickness: number
  footingLength: number; footingWidth: number; footingThickness: number
  meshSize: number; ks: number; compressionOnly: boolean
  dead: number; live: number; lateral: number
}
export const WALL_FOOTING_DEFAULTS: WallFootingParams = { wallLength: 6, wallHeight: 4, wallThickness: 0.25, footingLength: 8, footingWidth: 2.5, footingThickness: 0.6, meshSize: 0.25, ks: 30, compressionOnly: true, dead: 100, live: 40, lateral: 300 }

/**
 * An isolated planar wall on a pad footing (N, m): the wall (an area in the X–Z plane, centred on the footing) and the footing (an area
 * on soil springs) meshed at the same size, so the wall's base nodes are the footing's. A beam along the wall top spreads the dead and
 * live line loads and the in-plane lateral load at its end; sliding springs at the footing's corners hold it in plan. Gravity is held,
 * then the lateral load rocks the wall on its footing.
 */
export function wallFootingTemplate(p: WallFootingParams) {
  const w = writer(), E = 30e9, kN = 1e3
  w.writes.push(plate(1, p.footingThickness), plate(2, p.wallThickness),
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [0, 0, 1] } } },
    { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { matTag: 1, matType: 'Elastic', e: 5e7 }, usage: 'force-deformation' } })
  const L = p.footingLength / 2, B = p.footingWidth / 2, l = p.wallLength / 2
  const fc = [w.node(-L, -B, 0), w.node(L, -B, 0), w.node(L, B, 0), w.node(-L, B, 0)]
  const soil: SoilSpring = { k: p.ks * 1e6, behavior: p.compressionOnly ? 'compression' : 'linear', dir: 'normal' }
  const footing = w.area(fc, { secTag: 1, meshSize: p.meshSize, shellType: 'quad', label: 'Footing', soil })
  const top = [w.node(-l, 0, p.wallHeight), w.node(l, 0, p.wallHeight)]
  const wall = w.area([w.node(-l, 0, 0), w.node(l, 0, 0), top[1], top[0]], { secTag: 2, meshSize: p.meshSize, shellType: 'quad', label: 'Wall' })
  const t = p.wallThickness
  const beam = w.element('ElasticBeamColumn', top, { A: t * 0.5, E, G: E / 2.4, J: 0.3 * t ** 3 * 0.5, Iy: (t * 0.5 ** 3) / 12, Iz: (0.5 * t ** 3) / 12, transfTag: 1 })
  for (const c of fc) w.slide(c, 1)
  const line = (v: number): LoadAssignment => ({ kind: 'eleLoad', args: { eleTags: [beam], wy: 0, wz: -v * kN, wx: 0 } })
  w.writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead', [{ kind: 'eleLoad', args: { eleTags: [footing, wall], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -9.81 } }, ...(p.dead ? [line(p.dead)] : [])]),
    pattern(2, 'Live', p.live ? [line(p.live)] : []),
    pattern(3, 'Lateral', [nodeLoad(top[0], p.lateral * kN, 0)]),
  )
  const levels: LevelEntity[] = [{ id: 1, label: 'Footing', height: 0 }, { id: 2, label: 'Top', height: p.wallHeight }]
  return { ndm: 3 as const, ndf: 6, writes: w.writes, analysisCommands: statics([1, 2], [3]), levels }
}
