import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import { emptyModel, type Model, type StudBuildingParams } from '@/app/types/model'
import { DrawBatch } from '@/app/lib/editor/draw'
import { assignDiaphragms } from '@/app/lib/editor/edit'
import { assignFlexibleDiaphragms } from '@/app/lib/diaphragms'
import { drawStudWall, studWallArgs, type StudWallTemplate } from '@/app/lib/studWalls'
import { STUD_BUILDING_DEFAULTS } from '@/app/lib/studBuilding'
import type { FloorAreaLoadArgs, JoistFloorArgs } from '@/app/lib/floors'
import type { WallFraming } from '@/app/lib/lumber'

const PATTERNS = [{ slot: 0, name: 'Dead' }, { slot: 1, name: 'Live' }, { slot: 2, name: 'Snow' }, { slot: 3, name: 'Wind' }, { slot: 4, name: 'Earthquake' }]

/** Every entity of `m` as writes, in an order `applyModelWrites` accepts. */
export function modelWrites(m: Model): ModelWrite[] {
  return [
    ...[...m.nodes.values()].map((entity): ModelWrite => ({ kind: 'node', entity })),
    ...[...m.materials.values()].map((entity): ModelWrite => ({ kind: 'material', entity })),
    ...[...m.geomTransfs.values()].map((entity): ModelWrite => ({ kind: 'geomTransf', entity })),
    ...[...m.elements.values()].map((entity): ModelWrite => ({ kind: 'element', entity })),
    ...[...m.fixes.values()].map((entity): ModelWrite => ({ kind: 'fix', entity })),
    ...[...m.mpConstraints.values()].map((entity): ModelWrite => ({ kind: 'mpConstraint', entity })),
    ...[...m.timeSeries.values()].map((entity): ModelWrite => ({ kind: 'timeSeries', entity })),
    ...[...m.patterns.values()].map((entity): ModelWrite => ({ kind: 'pattern', entity })),
  ]
}

/** Top nodes of a stud wall: its top corners and top stations. */
const wallTops = (m: Model) => [...m.elements.values()].filter((e) => e.eleType === 'studWall').flatMap((e) => [e.nodes[2], e.nodes[3], ...studWallArgs(e.args).stations.flatMap((s, i) => (s.chord === 'top' ? [e.nodes[4 + i]] : []))])

/**
 * The stud-wall building template (N, mm, s; Z up): a rectangular box of `storeys` storeys, four walls each drawn with `drawStudWall`
 * (2x6 S-P-F lumber, the front and back walls with a centred window), each standing on the wall below through its own bearing and pier-end
 * hold-downs (`layout.bearing`, no links), on supports at the ground. Each level has a joist floor spanning front to back and a rigid
 * diaphragm (or a flexible one) with the storey force on it, F_i ∝ h_i, at the given eccentricity. One pattern per load case, scaled by
 * the combination's factor.
 */
export function studBuildingTemplate(params: Partial<StudBuildingParams> = {}): { writes: ModelWrite[]; analysisCommands: AnalysisCommand[]; levels: LevelEntity[]; gridlines: GridlineEntity[]; params: StudBuildingParams } {
  const p = { ...STUD_BUILDING_DEFAULTS, ...params }
  const { length: Lx, width: Ly, floorDepth: depth } = p
  const storey = p.wallHeight + depth
  const framing: WallFraming = { grade: 'o86-spf', stud: '2x6', endPlies: 3, topPlies: 2, bottomPlies: 1, headerGrade: 'o86-spf', openings: [] }
  const wall: StudWallTemplate = {
    spacing: p.studSpacing, studEa: 0, endEa: 0, topEa: 0, topDistribution: 'beam', bottomEa: 0, bottomEi: 0,
    law: p.sheathing === 'o86' ? { kind: 'o86', bv: 11000, nailSpacing: 150, nailDiameter: 3.25 } : { kind: 'linear', ga: 11000 },
    floor: depth > 0 ? { depth, ga: p.bandGa, rimEa: 9000 * 32 * depth } : undefined,
    holdDown: { tension: p.holdDownStiffness, k: p.bearingStiffness, slack: p.anchorageSlack, qr: p.crushCapacity }, framing,
  }
  const ww = p.noWindows ? 0 : Math.min(p.windowWidth, Lx - 2 * p.studSpacing)
  const window = ww > 0 ? [{ x0: (Lx - ww) / 2, x1: (Lx + ww) / 2, head: Math.min(p.windowHead, p.wallHeight), door: false, header: '2x10', headerPlies: 2, jackPlies: 1 }] : []
  const plan: { name: string; a: [number, number]; b: [number, number]; window: boolean }[] = [
    { name: 'front', a: [0, 0], b: [Lx, 0], window: true }, { name: 'back', a: [0, Ly], b: [Lx, Ly], window: true },
    { name: 'left', a: [0, 0], b: [0, Ly], window: false }, { name: 'right', a: [Lx, 0], b: [Lx, Ly], window: false },
  ]
  const b = new DrawBatch({ ...emptyModel(), config: { ndm: 3, ndf: 6, units: { length: 'mm', force: 'N', time: 's' } } })
  for (let i = 0; i < p.storeys; i++) for (const w of plan) drawStudWall(b, w.a, w.b, i * storey, (i + 1) * storey, wall, `S${i + 1} ${w.name}`, { openings: w.window ? window : [] })

  // Rigid diaphragms over every level's wall tops, then the storey forces on their masters (force at the load point, moment about the master).
  const { model: rigid } = assignDiaphragms(b.model, wallTops(b.model))
  const d = new DrawBatch(rigid)
  const used = PATTERNS.filter((t) => t.slot !== (p.lateralType === 'wind' ? 4 : 3) && (t.slot !== 1 || p.storeys > 1))
  for (const { slot, name } of used) {
    const id = slot + 1
    d.writeRaw({ kind: 'timeSeries', entity: { id, tsType: 'Linear', args: { type: 'Linear', tag: id, factor: 1 } } })
    d.writeRaw({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: id, fact: p.factors[slot] ?? 0 }, children: [] } })
  }
  const lateral = (p.lateralType === 'wind' ? 3 : 4) + 1
  const masters = [...d.model.mpConstraints.values()].filter((c) => c.kind === 'rigidDiaphragm').map((c) => d.model.nodes.get(Number(c.args.rNodeTag))!)
  const heights = Array.from({ length: p.storeys }, (_, i) => (i + 1) * storey), sum = heights.reduce((s, h) => s + h, 0)
  const e = (p.eccentricity / 100) * (p.lateralDirection === 'x' ? Ly : Lx)
  const at = p.lateralDirection === 'x' ? [Lx / 2, Ly / 2 + e] : [Lx / 2 + e, Ly / 2]
  heights.forEach((h) => {
    const master = masters.find((n) => Math.abs(n.coords[2] - h) <= 1e-6 * h)!
    const F = (p.lateralShear * h) / sum, fx = p.lateralDirection === 'x' ? F : 0, fy = p.lateralDirection === 'x' ? 0 : F
    const mz = (at[0] - master.coords[0]) * fy - (at[1] - master.coords[1]) * fx
    if (F) d.writeRaw({ kind: 'patternChild', patternId: lateral, child: { kind: 'load', args: { nodeTag: master.id, values: [fx, fy, 0, 0, 0, mz] } } })
  })
  // A flexible diaphragm in place of each rigid one (it takes over the master's loads): the floor zone's Ga, rim EA chords.
  const m = p.diaphragm === 'flexible' ? assignFlexibleDiaphragms(d.model, wallTops(d.model), { law: { kind: 'linear', ga: p.bandGa }, chordEa: 9000 * 32 * Math.max(depth, 1), interiorEa: 9000 * 32 * Math.max(depth, 1) }).model : d.model

  // Joist floors spanning front to back (simple spans, 2x10 at the stud spacing), each level's area loads on them.
  const f = new DrawBatch(m)
  heights.forEach((z, i) => {
    const roof = i === p.storeys - 1
    const nodes = ([[0, 0], [Lx, 0], [Lx, Ly], [0, Ly]] as const).map(([x, y]) => f.node([x, y, z]))
    const id = f.model.nextIds.element
    const args: JoistFloorArgs = { label: roof ? 'Roof' : `Floor ${i + 2}`, angle: 90, spacing: p.studSpacing, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple', subfloor: Math.max(0, depth - 235) }
    f.writeRaw({ kind: 'element', entity: { id, eleType: 'joistFloor', nodes, args: args as unknown as Record<string, unknown> } })
    for (const [slot, w] of roof ? [[0, p.deadRoof], [2, p.snow]] : [[0, p.deadFloor], [1, p.liveFloor]]) {
      if (!w) continue
      const load: FloorAreaLoadArgs = { floor: id, loads: [{ kind: 'area', w }] }
      f.writeRaw({ kind: 'patternChild', patternId: slot + 1, child: { kind: 'floorLoad', args: load as unknown as Record<string, unknown> } })
    }
  })

  // Gravity first with the sheathing uninstalled (the stick takedown), then the sheathing, then the lateral pattern on it.
  const gravity = used.filter((t) => t.slot + 1 !== lateral).map((t) => t.slot + 1)
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: gravity, steps: p.steps, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-7, maxIter: 100 } },
    { type: 'ANALYSIS_BLOCK', blockId: 'install-sheathing', params: {} },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [lateral], steps: p.steps, holdLoads: 'Yes', algorithm: 'Newton', tol: 1e-7, maxIter: 100 } },
  ]
  const levels: LevelEntity[] = heights.map((_, i) => ({ id: i + 1, label: i === p.storeys - 1 ? 'Roof' : `Floor ${i + 2}`, height: storey }))
  const gridlines: GridlineEntity[] = [
    { id: 1, label: 'A', start: [0, 0], end: [Lx, 0] }, { id: 2, label: 'B', start: [0, Ly], end: [Lx, Ly] },
    { id: 3, label: '1', start: [0, 0], end: [0, Ly] }, { id: 4, label: '2', start: [Lx, 0], end: [Lx, Ly] },
  ]
  return { writes: modelWrites(f.model), analysisCommands, levels, gridlines, params: p }
}
