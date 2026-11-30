import type { ModelWrite } from '@/app/lib/modelWrite'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { LevelEntity } from '@/app/types/levels'
import type { LoadAssignment } from '@/app/types/model'
import { alphaLabel, evenlySpacedGridlines } from '@/app/lib/gridlines'

/**
 * Steel braced frames in 2D (N, m): concentric (`cbf`) or eccentric (`ebf`).
 * - CBF `configuration`: `x` (both diagonals in each storey, not joined where they cross), `chevron` (inverted V to the beam's
 *   midspan), `v` (V from the top corners to the midspan of the beam below; on the first storey to a pinned support at midspan),
 *   `diagonal` (one per storey, alternating).
 * - EBF `configuration`: `splitK` (a chevron whose braces stop `linkLength` apart, leaving a link at midspan) or `dBraced` (one brace
 *   per storey into the beam `linkLength` from the far column, the link against that column).
 * `bracedBays`: which bays get bracing (`middle`, `ends` or `all`). Columns and beams are elastic, the beams continuous through the
 * braced bay's work points; braces are trusses of area `braceArea`, `yielding` ones on Steel02 (350 MPa, 1 % hardening) so a
 * pushover shows them yield, else elastic. A link is an elastic beam segment (its shear yielding is not modelled).
 * Gravity (dead and live on the beams) is held, then a pushover to `drift` of the height with an inverted-triangle load.
 */
export type BracedFrameKind = 'cbf' | 'ebf'
export type BraceConfiguration = 'x' | 'chevron' | 'v' | 'diagonal' | 'splitK' | 'dBraced'
export interface BracedFrameParams {
  kind: BracedFrameKind
  stories: number; storyH: number; bays: number; bayW: number
  bracedBays: 'middle' | 'ends' | 'all'
  configuration: BraceConfiguration
  /** EBF link length (m). */
  linkLength: number
  /** Brace area (mm²). */
  braceArea: number
  yielding: boolean
  /** Pushover target roof drift (% of the height). */
  drift: number
}
export const CBF_DEFAULTS: BracedFrameParams = { kind: 'cbf', stories: 4, storyH: 3.8, bays: 3, bayW: 8, bracedBays: 'middle', configuration: 'chevron', linkLength: 1, braceArea: 4000, yielding: true, drift: 1.5 }
export const EBF_DEFAULTS: BracedFrameParams = { kind: 'ebf', stories: 4, storyH: 3.8, bays: 3, bayW: 8, bracedBays: 'middle', configuration: 'splitK', linkLength: 1, braceArea: 6000, yielding: false, drift: 1 }
export const CONFIGURATIONS: Record<BracedFrameKind, { value: BraceConfiguration; label: string }[]> = {
  cbf: [{ value: 'chevron', label: 'Chevron (inverted V)' }, { value: 'v', label: 'V' }, { value: 'x', label: 'X' }, { value: 'diagonal', label: 'Single diagonal, alternating' }],
  ebf: [{ value: 'splitK', label: 'Split K (link at midspan)' }, { value: 'dBraced', label: 'D-braced (link at a column)' }],
}

/** Problems with the parameters (empty when they make a frame). */
export function bracedFrameProblems(p: BracedFrameParams): string[] {
  const out: string[] = []
  if (!(p.stories >= 1 && p.bays >= 1 && p.storyH > 0 && p.bayW > 0)) out.push('Give at least one storey and one bay, with positive sizes.')
  if (!CONFIGURATIONS[p.kind].some((c) => c.value === p.configuration)) out.push('Choose a configuration for this frame.')
  if (p.kind === 'ebf' && !(p.linkLength > 0 && p.linkLength < 0.6 * p.bayW)) out.push('The link must be shorter than 60 % of the bay.')
  if (!(p.braceArea > 0)) out.push('Give the braces an area.')
  return out
}

export function bracedFrameTemplate(p: BracedFrameParams) {
  const E = 200e9, writes: ModelWrite[] = []
  let node = 0, ele = 0
  const nodes = new Map<string, number>()
  const at = (x: number, y: number) => {
    const key = `${x.toFixed(6)},${y.toFixed(6)}`
    let id = nodes.get(key)
    if (id === undefined) { id = ++node; nodes.set(key, id); writes.push({ kind: 'node', entity: { id, coords: [Number(x.toPrecision(12)), Number(y.toPrecision(12))] } }) }
    return id
  }
  writes.push({ kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } })
  writes.push(p.yielding
    ? { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Steel02', args: { matTag: 1, matType: 'Steel02', fy: 350e6, e0: E, b: 0.01, r0: 18, cr1: 0.925, cr2: 0.15 } } }
    : { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { matTag: 1, matType: 'Elastic', e: E } } })
  // W360×110 columns, W460×74 beams (elastic); braces of `braceArea`.
  const column = { A: 0.0141, E, Iz: 3.31e-4, transfTag: 1 }, beam = { A: 0.0095, E, Iz: 3.33e-4, transfTag: 1 }
  const A = p.braceArea * 1e-6
  const braced = new Set(Array.from({ length: p.bays }, (_, i) => i).filter((i) =>
    p.bracedBays === 'all' || (p.bracedBays === 'ends' ? i === 0 || i === p.bays - 1 : i === Math.floor((p.bays - 1) / 2) || (p.bays % 2 === 0 && i === p.bays / 2))))

  // Work points on each floor beam where braces land, so the beam is split there.
  const marks = (i: number, j: number): number[] => {
    if (!braced.has(i)) return []
    const x0 = i * p.bayW, mid = x0 + p.bayW / 2, e = p.linkLength
    // Braces land on the beam at level j from the storey below (chevron, split K, D) and, for a V, leave it for the storey above.
    const out: number[] = []
    if (j >= 1 && (p.configuration === 'chevron')) out.push(mid)
    if (j >= 1 && p.configuration === 'splitK') out.push(mid - e / 2, mid + e / 2)
    if (j >= 1 && p.configuration === 'dBraced') out.push(x0 + p.bayW - e)
    if (j >= 1 && j < p.stories && p.configuration === 'v') out.push(mid)
    return out
  }
  const fixAt = (id: number, dofs: number[]) => writes.push({ kind: 'fix', entity: { nodeId: id, dofs } })
  for (let i = 0; i <= p.bays; i++) {
    fixAt(at(i * p.bayW, 0), [1, 2, 3])
    for (let j = 0; j < p.stories; j++) writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [at(i * p.bayW, j * p.storyH), at(i * p.bayW, (j + 1) * p.storyH)], args: column } })
  }
  const beams: number[] = [], links: number[] = []
  for (let j = 1; j <= p.stories; j++) for (let i = 0; i < p.bays; i++) {
    const y = j * p.storyH, xs = [i * p.bayW, ...marks(i, j).sort((a, b) => a - b), (i + 1) * p.bayW]
    for (let k = 0; k + 1 < xs.length; k++) {
      writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'ElasticBeamColumn', nodes: [at(xs[k], y), at(xs[k + 1], y)], args: beam } })
      beams.push(ele)
      const link = braced.has(i) && ((p.configuration === 'splitK' && k === 1) || (p.configuration === 'dBraced' && k === 1))
      if (link) links.push(ele)
    }
  }
  const brace = (a: [number, number], b: [number, number]) => writes.push({ kind: 'element', entity: { id: ++ele, eleType: 'Truss', nodes: [at(...a), at(...b)], args: { A, matTag: 1 } } })
  for (const i of braced) for (let j = 0; j < p.stories; j++) {
    const x0 = i * p.bayW, x1 = x0 + p.bayW, mid = (x0 + x1) / 2, y0 = j * p.storyH, y1 = y0 + p.storyH, e = p.linkLength
    switch (p.configuration) {
      case 'x': brace([x0, y0], [x1, y1]); brace([x1, y0], [x0, y1]); break
      case 'chevron': brace([x0, y0], [mid, y1]); brace([x1, y0], [mid, y1]); break
      case 'v':
        // From the top corners down to the midspan of the beam below, or of the base (a pinned support there).
        if (j === 0) fixAt(at(mid, 0), [1, 2])
        brace([x0, y1], [mid, y0]); brace([x1, y1], [mid, y0]); break
      case 'diagonal': if (j % 2 === 0) brace([x0, y0], [x1, y1]); else brace([x1, y0], [x0, y1]); break
      case 'splitK': brace([x0, y0], [mid - e / 2, y1]); brace([x1, y0], [mid + e / 2, y1]); break
      case 'dBraced': brace([x0, y0], [x1 - e, y1]); break
    }
  }

  const kN = 1e3, roof = at(p.bays * p.bayW, p.stories * p.storyH)
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite => ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  const push: LoadAssignment[] = []
  for (let j = 1; j <= p.stories; j++) for (let i = 0; i <= p.bays; i++) push.push({ kind: 'load', args: { nodeTag: at(i * p.bayW, j * p.storyH), values: [j * kN, 0, 0] } })
  writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    // 6 m tributary: dead 4.5 kPa (27 kN/m), live 2.4 kPa (14.4 kN/m).
    pattern(1, 'Dead', [{ kind: 'eleLoad', args: { eleTags: beams, wx: 0, wy: -27 * kN, wz: 0 } }]),
    pattern(2, 'Live', [{ kind: 'eleLoad', args: { eleTags: beams, wx: 0, wy: -14.4 * kN, wz: 0 } }]),
    pattern(3, 'Push', push),
  )
  const steps = 60
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1, 2], steps: 4, holdLoads: 'Yes' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-pushover-analysis', params: { patterns: [3], nodeTag: roof, dof: 1, increment: (p.drift / 100) * p.stories * p.storyH / steps, steps } },
  ]
  const gridlines = evenlySpacedGridlines({ axis: 0, offset: 0, spacing: p.bayW, count: p.bays + 1, spanStart: [0], spanEnd: [0], labelStyle: 'numeric', labelPrefix: '', startIndex: 1 }, 1)
  const levels: LevelEntity[] = [{ id: 1, label: 'A', height: 0 }]
  for (let j = 1; j <= p.stories; j++) levels.push({ id: j + 1, label: alphaLabel(j), height: p.storyH })
  return { ndm: 2 as const, ndf: 3, writes, analysisCommands, gridlines, levels, links }
}
