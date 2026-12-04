import { useMemo } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import type { RecorderKind, RunExtents } from '@/app/types/resultsStorage'
import { resolveComboPick, type ComboPick, type LoadCombo } from '@/app/types/combos'
import { combineRows, envelopeRow, rowExtents } from '@/app/lib/combos'
import type { StepFrame, StepFrameSource } from './stepFrames'
import { useCaseBase } from './useCases'

/** What combining needs from a run's results (a `StepFrameSource`, or a test's stand-in). */
export type ComboSource = Pick<StepFrameSource, 'cases' | 'getSince' | 'descriptive'>

// Each case's change over its stage, and each combination's row, computed once per source.
const caches = new WeakMap<ComboSource, Map<string, Promise<Float64Array | null>>>()
function cached(source: ComboSource, key: string, make: () => Promise<Float64Array | null>): Promise<Float64Array | null> {
  let m = caches.get(source)
  if (!m) caches.set(source, (m = new Map()))
  let p = m.get(key)
  if (!p) { p = make(); m.set(key, p); p.catch(() => m!.delete(key)) }
  return p
}

/** A static case's change over its stage: its last step since its first, the stage's initial state (the previous stage's end, or zero after
 * a reset). What "Case only" shows at the case's end. */
export function caseChange(source: ComboSource, stageId: string): Promise<Float64Array | null> {
  return cached(source, `case:${stageId}`, async () => {
    const c = (await source.cases()).find((x) => x.stageId === stageId && x.kind === 'static')
    if (!c) return null
    const f = await source.getSince(c.first + c.count - 1, c.first)
    return f ? f.row.slice() : null
  })
}

/** Σ factor × case change. Factors on cases the run doesn't have (or that aren't static) contribute nothing. */
export function comboRow(source: ComboSource, combo: LoadCombo): Promise<Float64Array | null> {
  return cached(source, `combo:${JSON.stringify(combo.factors)}`, async () => {
    const terms = await Promise.all(Object.entries(combo.factors).filter(([, f]) => f).map(async ([id, factor]) => ({ factor, row: await caseChange(source, id) })))
    return combineRows(terms.filter((t): t is { factor: number; row: Float64Array } => !!t.row), source.descriptive())
  })
}

/** The rows a pick is drawn from: one for a combination, every member for an envelope (for its extents). */
async function pickRows(source: ComboSource, pick: ComboPick): Promise<Float64Array[]> {
  const rows = await Promise.all((pick.kind === 'combo' ? [pick.combo] : pick.combos).map((c) => comboRow(source, c)))
  return rows.filter((r): r is Float64Array => !!r)
}

export async function pickRow(source: ComboSource, pick: ComboPick): Promise<Float64Array | null> {
  const rows = await pickRows(source, pick)
  return pick.kind === 'combo' ? rows[0] ?? null : envelopeRow(rows, pick.side, source.descriptive())
}

export interface ResultFrameQuery {
  /** Changes whenever what `frame` returns may change. */
  key: string
  /** The combination or envelope side shown in place of a step, if any. */
  pick: ComboPick | null
  /** The shown step's row (or its change over the case), or the combination's. May be a view into the block cache: slice it to hold it. */
  frame: (source: StepFrameSource, step: number) => Promise<StepFrame | null>
  /** Autoscale extents: the case's steps, or the combination's rows (both sides of an envelope); a case's only for `kinds` when given. */
  extents: (source: StepFrameSource, range?: { first: number; last: number }, kinds?: RecorderKind[]) => Promise<RunExtents>
}

/** What every results view reads a row through: a step of the shown case (with "Case only"), or a load combination / envelope. */
export function useResultFrame(): ResultFrameQuery {
  const runId = useAppStore((s) => s.resultsView.runId)
  const comboKey = useAppStore((s) => s.resultsView.combo)
  const comboSet = useAppStore((s) => s.comboSet)
  const base = useCaseBase()
  return useMemo(() => {
    const pick = resolveComboPick(comboKey, comboSet)
    if (pick) {
      const def = JSON.stringify(pick.kind === 'combo' ? pick.combo.factors : [pick.side, pick.combos.map((c) => c.factors)])
      return {
        key: `${runId}|combo|${def}`, pick,
        frame: async (source) => { const row = await pickRow(source, pick); return row ? { step: -1, pseudoTime: 0, row } : null },
        extents: async (source) => rowExtents(source.layout, await pickRows(source, pick)),
      }
    }
    return {
      key: `${runId}|${base}`, pick: null,
      frame: (source, step) => source.getSince(step, base),
      extents: (source, range, kinds) => source.extents(range, kinds),
    }
  }, [runId, comboKey, comboSet, base])
}
