import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { AreaArgs } from '@/app/lib/areas'

/**
 * An irregular two-way slab (kip, ft, s), traced from a typical floor's reinforcing plan of a concrete residential building
 * (about 112 × 93 ft out to out, gridlines 1–10 and E–Q; rebar, text and non-load-bearing columns left out):
 * - an 8 in. slab: one area object with stepped and skewed edges, meshed at 2 ft when the model runs; it runs on through the core's
 *   lobby, with openings only for the stair and the elevator shafts (a 1 ft strip between them);
 * - 23 concrete columns below it (mostly 12 in. blade columns, 48–90 in. long, a few 16–20 in. rectangles and one 20 in. round),
 *   10 ft tall with fixed bases, each standing at its centre;
 * - the stair core, 28 × 25 ft: four 12 in. walls and a 12 in. middle wall between the stair and the elevators (area objects) from the base up to the slab, the side walls cut by the stair doors
 *   (7 ft 2 in. clear, a header area over each), fixed along their bases.
 * Dead (self-weight and 25 psf superimposed) is held, then live (40 psf).
 */
const G = 32.174 // ft/s²
const E = 3600 * 144 // 3600 ksi (f'c ≈ 30 MPa) in ksf
const NU = 0.2
const RHO = 0.15 / G // 150 pcf, kip·s²/ft⁴
const H = 10 // storey height below the slab
const DOOR = 7 + 2 / 12
const SLAB_T = 8 / 12, WALL_T = 1
const MESH = 2
const SDL = -0.025, LIVE = -0.040 // ksf, on the slab's top (its outline runs counter-clockwise from above)

/** The slab's outline, counter-clockwise from above (ft). */
export const SLAB_OUTLINE: [number, number][] = [
  [0, 0], [94, 0], [94, 3], [112, 5], [112, 49], [105, 51], [105, 80], [102, 80], [102, 87], [88, 90], [88, 93],
  [17, 93], [13, 81], [10, 80], [10, 68], [7, 68], [7, 59], [0, 59],
]
/** The core's wall centre lines: x0–x1 by y0–y1 (ft). */
export const CORE = { x0: 42, x1: 70, y0: 32, y1: 57 }
/** Slab openings inside the core (inner wall faces, ft): the stair, and the three elevator shafts as one opening south of it. */
export const OPENINGS: { label: string; x0: number; x1: number; y0: number; y1: number }[] = [
  { label: 'Stair', x0: 42.5, x1: 69.5, y0: 47.5, y1: 56.5 },
  { label: 'Elevators', x0: 42.5, x1: 69.5, y0: 40, y1: 46.5 },
]
/** Stair doors in the core's side walls, [from, to] along y. */
const DOORS = { west: [[34, 39], [49, 52]], east: [[34, 39], [48, 52]] }
/** The middle wall's centre line (y, ft): under the 1 ft strip between the stair and elevator openings. */
const MIDDLE_Y = 47

/** Columns: centre (ft) and size along X × along Y (in.); `round` is a diameter. */
export const COLUMNS: { x: number; y: number; bx: number; by: number; round?: boolean }[] = [
  { x: 17, y: 80, bx: 48, by: 12 }, { x: 9, y: 67, bx: 48, by: 12 }, { x: 35, y: 84, bx: 12, by: 72 }, { x: 46, y: 85, bx: 16, by: 36 },
  { x: 67, y: 87, bx: 12, by: 72 }, { x: 88, y: 82, bx: 14, by: 48 }, { x: 100, y: 81, bx: 30, by: 20 }, { x: 35, y: 66, bx: 12, by: 48 },
  { x: 91, y: 56, bx: 52, by: 12 }, { x: 103, y: 56, bx: 48, by: 12 }, { x: 14, y: 46, bx: 90, by: 12 }, { x: 103, y: 33, bx: 48, by: 12 },
  { x: 86, y: 31, bx: 16, by: 32 }, { x: 30, y: 26, bx: 54, by: 12 }, { x: 6, y: 23, bx: 42, by: 14 }, { x: 60, y: 16, bx: 16, by: 36 },
  { x: 103, y: 14, bx: 20, by: 30 }, { x: 94, y: 7, bx: 20, by: 30 }, { x: 28, y: 6, bx: 12, by: 60 }, { x: 50, y: 4, bx: 16, by: 24 },
  { x: 80, y: 3, bx: 12, by: 48 }, { x: 60, y: 2, bx: 16, by: 24 }, { x: 6, y: 4, bx: 20, by: 20, round: true },
]

/** Elastic section properties (ft) of a column. With vecxz = X, local z is global X and local y is −Y: Iz bends about X (depth along Y). */
function columnSection(c: (typeof COLUMNS)[number]) {
  const Gs = E / (2 * (1 + NU))
  if (c.round) { const d = c.bx / 12, I = (Math.PI * d ** 4) / 64; return { A: (Math.PI * d * d) / 4, E, G: Gs, J: 2 * I, Iy: I, Iz: I } }
  const bx = c.bx / 12, by = c.by / 12, a = Math.max(bx, by), b = Math.min(bx, by)
  const J = a * b ** 3 * (1 / 3 - 0.21 * (b / a) * (1 - b ** 4 / (12 * a ** 4)))
  return { A: bx * by, E, G: Gs, J, Iy: (by * bx ** 3) / 12, Iz: (bx * by ** 3) / 12 }
}

export function irregularSlabTemplate() {
  const writes: ModelWrite[] = []
  let ele = 0
  const nodes = new Map<string, number>()
  const node = (x: number, y: number, z: number) => {
    const k = `${x},${y},${z}`
    let id = nodes.get(k)
    if (id === undefined) { id = nodes.size + 1; nodes.set(k, id); writes.push({ kind: 'node', entity: { id, coords: [x, y, z] } }) }
    return id
  }
  const fix = (id: number) => writes.push({ kind: 'fix', entity: { nodeId: id, dofs: [1, 2, 3, 4, 5, 6] } })
  const area = (ids: number[], args: AreaArgs) => { writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'area', nodes: ids, args: args as unknown as Record<string, unknown> } }); return ele }
  const plate = (id: number, h: number): ModelWrite => ({ kind: 'section', entity: { id, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: id, eMod: E, nu: NU, h, rho: RHO }, children: [] } })
  writes.push(plate(1, SLAB_T), plate(2, WALL_T), { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [1, 0, 0] } } })

  // The slab, with the stair and elevator openings (the core walls stand under it and conform where they meet it).
  const holes = OPENINGS.flatMap((o) => [node(o.x0, o.y0, H), node(o.x1, o.y0, H), node(o.x1, o.y1, H), node(o.x0, o.y1, H)])
  const slab = area([...SLAB_OUTLINE.map(([x, y]) => node(x, y, H)), ...holes], { secTag: 1, meshSize: MESH, shellType: 'quad', openings: OPENINGS.map(() => 4), label: 'Slab' })
  const { x0, x1, y0, y1 } = CORE

  // Core walls: an area per full-height pier and per door header; the piers' bases fixed at least every mesh size.
  const walls: number[] = []
  const wall = (a: [number, number], b: [number, number], label: string, from = 0) => {
    const ids = [node(a[0], a[1], from), node(b[0], b[1], from), node(b[0], b[1], H), node(a[0], a[1], H)]
    walls.push(area(ids, { secTag: 2, meshSize: MESH, shellType: 'quad', label }))
    if (from > 0) return
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(len / MESH)
    for (let i = 0; i <= n; i++) fix(node(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, 0))
  }
  wall([x0, y0], [x1, y0], 'Core south')
  wall([x1, y1], [x0, y1], 'Core north')
  wall([x0, MIDDLE_Y], [x1, MIDDLE_Y], 'Core middle')
  for (const [side, x] of [['west', x0], ['east', x1]] as const) {
    let y = y0
    for (const [d0, d1] of DOORS[side]) { wall([x, y], [x, d0], `Core ${side}`); wall([x, d0], [x, d1], `Core ${side} header`, DOOR); y = d1 }
    wall([x, y], [x, y1], `Core ${side}`)
  }

  // Columns from fixed bases up to the slab.
  for (const c of COLUMNS) {
    const base = node(c.x, c.y, 0)
    fix(base)
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [base, node(c.x, c.y, H)], args: { ...columnSection(c), transfTag: 1 } } })
  }

  const pattern = (id: number, name: string, children: Extract<ModelWrite, { kind: 'pattern' }>['entity']['children']): ModelWrite =>
    ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead', [
      { kind: 'eleLoad', args: { eleTags: [slab, ...walls], loadType: 'Shell self-weight', bx: 0, by: 0, bz: -G } },
      { kind: 'eleLoad', args: { eleTags: [slab], loadType: 'Shell pressure', pressure: SDL } },
    ]),
    pattern(2, 'Live', [{ kind: 'eleLoad', args: { eleTags: [slab], loadType: 'Shell pressure', pressure: LIVE } }]),
  )
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 1, holdLoads: 'Yes' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [2], steps: 1, holdLoads: 'Yes' } },
  ]

  // The drawing's gridlines (approximate, ft).
  const xs: [string, number][] = [['1', -3], ['2', 1.5], ['3', 12], ['4', 19], ['5', 33.5], ['6', 43], ['7', 68.5], ['8', 87], ['9', 101], ['10', 113]]
  const ys: [string, number][] = [['E', 93], ['F', 84], ['G', 80], ['H', 65.5], ['J', 56.5], ['K', 47], ['L', 32.5], ['M', 21], ['N', 3], ['P', 0], ['Q', -5]]
  const gridlines: GridlineEntity[] = [
    ...xs.map(([label, x], i) => ({ id: i + 1, label, start: [x, -8], end: [x, 96] })),
    ...ys.map(([label, y], i) => ({ id: xs.length + i + 1, label, start: [-6, y], end: [116, y] })),
  ]
  const levels: LevelEntity[] = [{ id: 1, label: 'Base', height: 0 }, { id: 2, label: 'Slab', height: H }]
  return { ndm: 3 as const, ndf: 6, writes, analysisCommands, gridlines, levels }
}
