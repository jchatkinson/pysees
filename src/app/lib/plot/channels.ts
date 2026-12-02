import type { RunLayout, StepFrameSource } from '@/app/lib/resultsStorage/stepFrames'
import type { Channel, CutComponent, ResponseKind } from '@/app/types/plotView'
import type { CutPlan, CutResult } from '@/app/lib/sectionCuts'

/** What cut channels need beyond the run: each section cut's plan (on the results model) and name. */
export interface ChannelContext { cutPlan: (id: number) => CutPlan | null; key: string }

/** One component of a cut's result. */
export function cutValue(r: CutResult, c: CutComponent): number {
  const i = { P: 0, V2: 1, V: 1, V3: 2, T: 0, M2: 1, M3: 2, M: 2, Fx: 0, Fy: 1, Fz: 2, Mx: 0, My: 1, Mz: 2 }[c]
  const local = !c.startsWith('F') && !['Mx', 'My', 'Mz'].includes(c)
  const moment = ['T', 'M2', 'M3', 'M', 'Mx', 'My', 'Mz'].includes(c)
  return (local ? (moment ? r.local.moment : r.local.force) : moment ? r.moment : r.force)[i]
}

export interface KindTargets {
  /** Node tags (disp, reaction) or element tags (force) that have recorded data. */
  tags: number[]
  /** Component labels, e.g. dx/dy/rz or Ni/Vi/Mi/Nj/Vj/Mj. */
  components: string[]
}
export type AvailableTargets = Record<ResponseKind, KindTargets>

export const KIND_LABELS: Record<ResponseKind, string> = { disp: 'Node displacement', vel: 'Node velocity', accel: 'Node relative acceleration', reaction: 'Reaction', force: 'Element force', studWall: 'Stud wall' }
export const TARGET_LABELS: Record<ResponseKind, string> = { disp: 'Node', vel: 'Node', accel: 'Node', reaction: 'Node', force: 'Element', studWall: 'Wall' }

export const RESPONSE_KINDS = ['disp', 'vel', 'accel', 'reaction', 'force', 'studWall'] as const

export function availableTargets(layout: RunLayout | null): AvailableTargets {
  const out: AvailableTargets = { disp: { tags: [], components: [] }, vel: { tags: [], components: [] }, accel: { tags: [], components: [] }, reaction: { tags: [], components: [] }, force: { tags: [], components: [] }, studWall: { tags: [], components: [] } }
  if (!layout) return out
  for (const kind of RESPONSE_KINDS) {
    out[kind].tags = [...layout.columns[kind].keys()].sort((a, b) => a - b)
    // Walls differ in their piers, so their components are the union (a wall without one gives no data for it).
    out[kind].components = kind === 'studWall' ? [...new Set([...layout.columns[kind].values()].flatMap((e) => e.labels))] : [...(layout.columns[kind].values().next().value?.labels ?? [])]
  }
  return out
}

/** Row indices and coefficients to combine for a response channel, or null if any tag/component has no recorded data. */
export function channelTerms(ch: Channel, layout: RunLayout): { column: number; coef: number }[] | null {
  if (ch.type !== 'response') return []
  if (!ch.tags.length || (ch.mode === 'difference' && ch.tags.length !== 2)) return null
  const terms: { column: number; coef: number }[] = []
  for (let i = 0; i < ch.tags.length; i++) {
    const entry = layout.columns[ch.kind].get(ch.tags[i])
    const c = entry?.labels.indexOf(ch.component) ?? -1
    if (!entry || c < 0) return null
    terms.push({ column: entry.offset + c, coef: (ch.mode === 'difference' && i === 1 ? -1 : 1) * ch.scale })
  }
  return terms
}

const SHORT_KIND: Record<ResponseKind, string> = { disp: 'N', vel: 'N', accel: 'N', reaction: 'N', force: 'E', studWall: 'W' }

export function describeChannel(ch: Channel): string {
  if (ch.type === 'step') return 'Step'
  if (ch.type === 'time') return 'Pseudo-time'
  if (ch.type === 'cut') {
    const base = `${ch.component} ${ch.name ?? `cut ${ch.cut}`}`
    return ch.scale === 1 ? base : ch.scale === -1 ? `−${base}` : `${Number(ch.scale.toPrecision(3))}×${base}`
  }
  const tag = (t: number) => `${SHORT_KIND[ch.kind]}${t}`
  const base = ch.mode === 'single' ? `${ch.component} ${tag(ch.tags[0] ?? 0)}`
    : ch.mode === 'sum' ? `Σ ${ch.component} (${ch.tags.length > 4 ? `${ch.tags.length} ${ch.kind === 'force' ? 'elements' : ch.kind === 'studWall' ? 'walls' : 'nodes'}` : ch.tags.map(tag).join(',')})`
    : `${ch.component} ${tag(ch.tags[0] ?? 0)} − ${tag(ch.tags[1] ?? 0)}`
  return ch.scale === 1 ? base : ch.scale === -1 ? `−${base}` : `${Number(ch.scale.toPrecision(3))}×${ch.mode === 'single' ? base : `(${base})`}`
}

export function seriesLabel(label: string, x: Channel, y: Channel): string {
  return label.trim() || (x.type === 'step' ? describeChannel(y) : `${describeChannel(y)} vs ${describeChannel(x)}`)
}

/** A case's steps within the run's samples: `first`..`first + count - 1`. */
export interface SampleRange { first: number; count: number }

/** Values of a channel at every step (of the run, or only of one case's `range`; its step channel then counts from 0), or null when there is no data for it. */
export async function evaluateChannel(ch: Channel, source: StepFrameSource, range?: SampleRange | null, ctx?: ChannelContext | null): Promise<Float64Array | null> {
  const first = range?.first ?? 0
  const n = range?.count ?? source.sampleCount
  if (ch.type === 'step') return Float64Array.from({ length: n }, (_, i) => i)
  if (ch.type === 'time') return (await source.timeline()).pseudoTime.slice(first, first + n)
  if (ch.type === 'cut') {
    // The cut at every step: only its columns are read, into a sparse row the plan evaluates.
    const plan = ctx?.cutPlan(ch.cut)
    if (!plan) return null
    const columns = await source.columns(plan.columns)
    const row = new Float64Array((plan.columns.at(-1) ?? 0) + 1), out = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      plan.columns.forEach((c, k) => { row[c] = columns[k][first + i] })
      out[i] = ch.scale * cutValue(plan.evaluate(row), ch.component)
    }
    return out
  }
  const terms = channelTerms(ch, source.layout)
  if (!terms) return null
  const columns = await source.columns(terms.map((t) => t.column))
  const out = new Float64Array(n)
  columns.forEach((col, k) => { const coef = terms[k].coef; for (let i = 0; i < n; i++) out[i] += coef * col[first + i] })
  return out
}

/** Stable key for what a channel evaluates to, so unrelated series edits don't re-fetch. */
export const channelKey = (ch: Channel): string => JSON.stringify(ch)
