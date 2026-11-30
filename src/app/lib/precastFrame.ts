import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { LevelEntity } from '@/app/types/levels'
import type { LoadAssignment } from '@/app/types/model'
import { evenlySpacedGridlines } from '@/app/lib/gridlines'

/**
 * A single-storey precast portal frame in 2D (N, m): columns cantilevered from socket foundations (fixed bases), and precast beams that
 * sit on corbels, pinned at both ends. Each beam end has its own node at the column top, tied to the column's in X and Y (`equalDOF`
 * 1 2) and free to rotate, so the beams carry no moment into the columns and the frame resists sway by column bending alone.
 * Roof (double tees on the beams) and snow as beam loads; then a lateral load held on top of them.
 */
export function precastFrameTemplate() {
  const bays = 3, span = 12, height = 7
  const E = 35e9
  const writes: ModelWrite[] = []
  let node = 0, ele = 0, mp = 0
  const n = (x: number, y: number) => { writes.push({ kind: 'node', entity: { id: ++node, coords: [x, y] } }); return node }
  writes.push({ kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } })
  // Columns 0.6 × 0.6; beams 0.5 × 1.0 (inverted-T, as a rectangle).
  const column = { A: 0.36, E, Iz: 0.0108, transfTag: 1 }, beam = { A: 0.5, E, Iz: 0.0417, transfTag: 1 }
  const tops: number[] = []
  for (let i = 0; i <= bays; i++) {
    const base = n(i * span, 0), top = n(i * span, height)
    writes.push({ kind: 'fix', entity: { nodeId: base, dofs: [1, 2, 3] } })
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [base, top], args: column } })
    tops.push(top)
  }
  const beams: number[] = []
  for (let i = 0; i < bays; i++) {
    // The beam's own end nodes at the column tops, pinned to them.
    const a = n(i * span, height), b = n((i + 1) * span, height)
    for (const [end, top] of [[a, tops[i]], [b, tops[i + 1]]]) writes.push({ kind: 'mpConstraint', entity: { id: ++mp, kind: 'equalDOF', args: { rNodeTag: top, cNodeTag: end, dofs: [1, 2] } } })
    writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [a, b], args: beam } })
    beams.push(ele)
  }
  const kN = 1e3, bay = 8 // m of roof each frame carries
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite => ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  const onBeams = (kPa: number): LoadAssignment => ({ kind: 'eleLoad', args: { eleTags: beams, wx: 0, wy: -kPa * kN * bay, wz: 0 } })
  writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    // Double tees and topping 4 kPa, the beams' own weight 12 kN/m; snow 1.6 kPa; wind 60 kN at each column top.
    pattern(1, 'Dead', [onBeams(4), { kind: 'eleLoad', args: { eleTags: beams, wx: 0, wy: -12 * kN, wz: 0 } }]),
    pattern(2, 'Snow', [onBeams(1.6)]),
    pattern(3, 'Wind', tops.map((t): LoadAssignment => ({ kind: 'load', args: { nodeTag: t, values: [60 * kN, 0, 0] } }))),
  )
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1, 2], steps: 1, holdLoads: 'Yes' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [3], steps: 1, holdLoads: 'Yes' } },
  ]
  const gridlines = evenlySpacedGridlines({ axis: 0, offset: 0, spacing: span, count: bays + 1, spanStart: [0], spanEnd: [0], labelStyle: 'numeric', labelPrefix: '', startIndex: 1 }, 1)
  const levels: LevelEntity[] = [{ id: 1, label: 'Ground', height: 0 }, { id: 2, label: 'Roof', height }]
  return { ndm: 2 as const, ndf: 3, writes, analysisCommands, gridlines, levels }
}
