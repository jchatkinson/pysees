import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { LoadAssignment } from '@/app/types/model'
import type { GridlineEntity } from '@/app/types/gridlines'

/**
 * A continuous beam in 2D (N, m): `spans` between supports (pinned at the first, rollers at the rest, or `fixed` ends), with optional
 * overhangs, `elementsPerSpan` elastic elements per span (E in GPa, I in 10⁶ mm⁴, A in mm²). Loads: dead and live uniform loads (kN/m),
 * live on alternate spans as two more cases when `patternLive` (for the worst span moments), and a point load `point` (kN) at `pointAt`
 * (m from the left end). Each case runs as its own held static stage, so "Case only" shows it alone and combinations add them up.
 */
export interface BeamParams {
  spans: number[]; leftOverhang: number; rightOverhang: number; ends: 'pinned' | 'fixed'
  E: number; I: number; A: number; elementsPerSpan: number
  dead: number; live: number; patternLive: boolean; point: number; pointAt: number
}
export const BEAM_DEFAULTS: BeamParams = { spans: [6, 8, 6], leftOverhang: 0, rightOverhang: 1.5, ends: 'pinned', E: 200, I: 300, A: 9500, elementsPerSpan: 10, dead: 15, live: 10, patternLive: true, point: 40, pointAt: 10 }

export function beamProblems(p: BeamParams): string[] {
  const out: string[] = []
  if (!p.spans.length || p.spans.some((s) => !(s > 0))) out.push('Give one or more positive spans.')
  if (p.leftOverhang < 0 || p.rightOverhang < 0) out.push('Overhangs cannot be negative.')
  if (!(p.E > 0 && p.I > 0 && p.A > 0)) out.push('E, I and A must be positive.')
  if (!(p.elementsPerSpan >= 1)) out.push('Use at least one element per span.')
  const L = p.leftOverhang + p.spans.reduce((s, x) => s + x, 0) + p.rightOverhang
  if (p.point && !(p.pointAt >= 0 && p.pointAt <= L)) out.push(`The point load must be on the beam (0 to ${L} m).`)
  return out
}

export function beamTemplate(p: BeamParams) {
  const writes: ModelWrite[] = []
  // Stations: the supports, the overhang ends, the point load, and each span (and overhang) divided evenly.
  const supports: number[] = [p.leftOverhang]
  for (const s of p.spans) supports.push(supports[supports.length - 1] + s)
  const L = supports[supports.length - 1] + p.rightOverhang
  const pieces: [number, number, number][] = [] // [from, to, span index (-1 for an overhang)]
  if (p.leftOverhang > 0) pieces.push([0, p.leftOverhang, -1])
  supports.slice(1).forEach((x, k) => pieces.push([supports[k], x, k]))
  if (p.rightOverhang > 0) pieces.push([supports[supports.length - 1], L, -1])
  const xs = new Set<number>()
  for (const [a, b] of pieces) {
    const n = Math.max(1, Math.round(p.elementsPerSpan * ((b - a) / Math.max(...p.spans))))
    for (let k = 0; k <= n; k++) xs.add(Number((a + ((b - a) * k) / n).toPrecision(12)))
  }
  if (p.point) xs.add(Number(p.pointAt.toPrecision(12)))
  const stations = [...xs].sort((a, b) => a - b)
  const id = (x: number) => stations.findIndex((s) => Math.abs(s - x) < 1e-9) + 1
  stations.forEach((x, k) => writes.push({ kind: 'node', entity: { id: k + 1, coords: [x, 0] } }))
  supports.forEach((x, k) => {
    const end = k === 0 || k === supports.length - 1
    writes.push({ kind: 'fix', entity: { nodeId: id(x), dofs: end && p.ends === 'fixed' ? [1, 2, 3] : k === 0 ? [1, 2] : [2] } })
  })
  writes.push({ kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } })
  const span = (x: number) => pieces.find(([a, b]) => x >= a - 1e-9 && x <= b + 1e-9)![2]
  const bySpan = new Map<number, number[]>()
  for (let k = 0; k + 1 < stations.length; k++) {
    writes.push({ kind: 'element', entity: { id: k + 1, eleType: 'ElasticBeamColumn', nodes: [k + 1, k + 2], args: { A: p.A * 1e-6, E: p.E * 1e9, Iz: p.I * 1e-6, transfTag: 1 } } })
    const s = span((stations[k] + stations[k + 1]) / 2)
    bySpan.set(s, [...(bySpan.get(s) ?? []), k + 1])
  }
  const all = [...bySpan.values()].flat().sort((a, b) => a - b)
  const kN = 1e3
  const udl = (tags: number[], w: number): LoadAssignment[] => (w && tags.length ? [{ kind: 'eleLoad', args: { eleTags: tags, wx: 0, wy: -w * kN, wz: 0 } }] : [])
  const pattern = (pid: number, name: string, children: LoadAssignment[]): ModelWrite => ({ kind: 'pattern', entity: { id: pid, name, patternType: 'Plain', args: { type: 'Plain', patternTag: pid, tsTag: 1, fact: 1 }, children } })
  // Alternate spans, the overhangs with the spans next to them.
  const alternate = (odd: boolean) => [...bySpan].filter(([s]) => (s < 0 ? false : (s % 2 === 0) === odd)).flatMap(([, t]) => t)
  const cases: [string, LoadAssignment[]][] = [['Dead', udl(all, p.dead)], ['Live', udl(all, p.live)]]
  if (p.patternLive && p.spans.length > 1) cases.push(['Live, spans 1, 3, …', udl(alternate(true), p.live)], ['Live, spans 2, 4, …', udl(alternate(false), p.live)])
  if (p.point) cases.push(['Point load', [{ kind: 'load', args: { nodeTag: id(p.pointAt), values: [0, -p.point * kN, 0] } }]])
  writes.push({ kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } })
  cases.forEach(([name, children], k) => writes.push(pattern(k + 1, name, children)))
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    ...cases.map((_, k): AnalysisCommand => ({ type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [k + 1], steps: 1, holdLoads: 'Yes' } })),
  ]
  // A gridline at each support.
  const gridlines: GridlineEntity[] = supports.map((x, k) => ({ id: k + 1, label: String(k + 1), start: [x], end: [x] }))
  return { ndm: 2 as const, ndf: 3, writes, analysisCommands, gridlines }
}
