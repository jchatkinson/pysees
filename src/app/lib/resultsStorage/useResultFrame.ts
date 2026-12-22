import { useMemo } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import type { RecorderKind, RunExtents } from '@/app/types/resultsStorage'
import { resolveComboPick, type ComboPick, type LoadCombo } from '@/app/types/combos'
import { combineRows, envelopeRow, rowExtents } from '@/app/lib/combos'
import { combineModes, type ModalRule } from '@/app/lib/spectrum'
import type { StepFrame, StepFrameSource } from './stepFrames'
import { useCaseBase } from './useCases'
import { useModalResults } from './useModalResults'
import { compileAnalysisSequence } from '@/app/lib/compileAnalysisSequence'

/** What combining needs from a run's results (a `StepFrameSource`, or a test's stand-in). */
export type ComboSource = Pick<StepFrameSource, 'cases' | 'getSince' | 'descriptive'> & Partial<Pick<StepFrameSource, 'stageEnds'>>

/** `source` with each row put through `g`, a linear function of its values (forces summed over a wall): cases, a spectrum's modes and
 * combinations of it then combine the results of `g`, where the combined rows are unsigned and can't be summed. Keep one per source: rows are cached on it. */
export const mapSource = (source: ComboSource, g: (row: Float64Array) => Float64Array): ComboSource => ({
  cases: () => source.cases(), descriptive: () => [],
  getSince: async (step, base) => { const f = await source.getSince(step, base); return f && { ...f, row: Float64Array.from([f.row[0], ...g(f.row)]) } },
})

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
    // From the stage's summary when the source has one: no frames read.
    const ends = await source.stageEnds?.(c.stageIndex)
    if (ends) {
      const row = new Float64Array(ends.last.length)
      for (let i = 1; i < row.length; i++) row[i] = ends.last[i] - ends.initial[i]
      for (const i of source.descriptive()) row[i] = ends.last[i]
      return row
    }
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

/** How a response spectrum case's modes combine: each mode's circular frequency (its row's pseudo-time is the 1-based mode number), the rule
 * and the damping ratio CQC uses. */
export interface SpectrumInfo { omegas: number[]; rule: ModalRule; damping: number }
export type Spectra = Map<string, SpectrumInfo>

/** A response spectrum case's modes combined value by value (unsigned). */
export function spectrumRow(source: ComboSource, stageId: string, info: SpectrumInfo): Promise<Float64Array | null> {
  return cached(source, `rsa:${stageId}:${info.rule}:${info.damping}:${info.omegas.join(',')}`, async () => {
    const c = (await source.cases()).find((x) => x.stageId === stageId && x.kind === 'responseSpectrum')
    if (!c) return null
    const frames = await Promise.all(Array.from({ length: c.count }, (_, k) => source.getSince(c.first + k, null)))
    const rows = frames.filter((f): f is NonNullable<typeof f> => !!f)
    return combineModes(rows.map((f) => f.row.slice()), rows.map((f) => info.omegas[Math.round(f.pseudoTime) - 1] ?? 0), info.rule, info.damping, source.descriptive())
  })
}

/** A combination's two sides: its static cases' sum ± Σ |factor| × each response spectrum case's combined row (equal sides without one). */
export async function comboSides(source: ComboSource, combo: LoadCombo, spectra: Spectra): Promise<{ max: Float64Array; min: Float64Array } | null> {
  const statics = Object.fromEntries(Object.entries(combo.factors).filter(([id]) => !spectra.has(id)))
  const spread = await Promise.all(Object.entries(combo.factors).filter(([id, f]) => f && spectra.has(id)).map(async ([id, factor]) => ({ factor: Math.abs(factor), row: await spectrumRow(source, id, spectra.get(id)!) })))
  const e = combineRows(spread.filter((t): t is { factor: number; row: Float64Array } => !!t.row), source.descriptive())
  const base = await comboRow(source, { ...combo, factors: statics })
  if (!base && !e) return null
  if (!e) return { max: base!, min: base! }
  const s = base ?? new Float64Array(e.length), max = s.slice(), min = s.slice(), keep = new Set(source.descriptive())
  for (let i = 1; i < max.length; i++) if (!keep.has(i)) { max[i] = s[i] + e[i]; min[i] = s[i] - e[i] }
  for (const i of keep) { max[i] = e[i]; min[i] = e[i] }
  return { max, min }
}

/** The rows a pick is drawn from: one for a combination or a spectrum case, every member's side for an envelope (for its extents; both sides of
 * a two-sided combination). */
async function pickRows(source: ComboSource, pick: ComboPick, spectra: Spectra): Promise<Float64Array[]> {
  if (pick.kind === 'spectrum') { const info = spectra.get(pick.stageId); const r = info ? await spectrumRow(source, pick.stageId, info) : null; return r ? [r] : [] }
  const sides = await Promise.all((pick.kind === 'combo' ? [pick.combo] : pick.combos).map((c) => comboSides(source, c, spectra)))
  const side = pick.side ?? 'max'
  return sides.filter((x): x is NonNullable<typeof x> => !!x).map((x) => x[side])
}

export async function pickRow(source: ComboSource, pick: ComboPick, spectra: Spectra = new Map()): Promise<Float64Array | null> {
  const rows = await pickRows(source, pick, spectra)
  return pick.kind !== 'envelope' ? rows[0] ?? null : envelopeRow(rows, pick.side, source.descriptive())
}

export interface ResultFrameQuery {
  /** Changes whenever what `frame` returns may change. */
  key: string
  /** The combination or envelope side shown in place of a step, if any. */
  pick: ComboPick | null
  /** The shown step's row (or its change over the case), or the combination's. May be a view into the block cache: slice it to hold it. */
  frame: (source: StepFrameSource, step: number) => Promise<StepFrame | null>
  /** The same row of a mapped source (`mapSource`). */
  rowOf: (source: ComboSource, step: number) => Promise<Float64Array | null>
  /** Autoscale extents: the case's steps, or the combination's rows (both sides of an envelope); a case's only for `kinds` when given. */
  extents: (source: StepFrameSource, range?: { first: number; last: number }, kinds?: RecorderKind[]) => Promise<RunExtents>
}

/** The run's response spectrum cases by stage id: their modes' frequencies (stored with the run) and the block's rule and damping (from the
 * analysis history the run was made from). Empty while the modes load. */
export function useSpectra(runId: string | null): Spectra {
  const modal = useModalResults(runId)
  const history = useAppStore((s) => s.analysisHistory)
  const model = useAppStore((s) => s.model)
  return useMemo(() => {
    const out: Spectra = new Map()
    if (!modal) return out
    const stages = compileAnalysisSequence(history, model).sequence.stages
    for (const st of stages) {
      if (st.kind !== 'responseSpectrum') continue
      const m = modal.stages.find((x) => x.stageId === st.id)
      if (m) out.set(st.id, { omegas: m.modes.map((x) => x.frequency), rule: st.rule, damping: st.damping })
    }
    return out
  }, [modal, history, model])
}

/** What every results view reads a row through: a step of the shown case (with "Case only"), a load combination / envelope, or a response
 * spectrum case's modes combined. */
export function useResultFrame(): ResultFrameQuery {
  const runId = useAppStore((s) => s.resultsView.runId)
  const comboKey = useAppStore((s) => s.resultsView.combo)
  const comboSet = useAppStore((s) => s.comboSet)
  const base = useCaseBase()
  const spectra = useSpectra(runId)
  return useMemo(() => {
    const pick = resolveComboPick(comboKey, comboSet)
    if (pick) {
      const def = JSON.stringify(pick.kind === 'spectrum' ? pick.stageId : pick.kind === 'combo' ? [pick.combo.factors, pick.side] : [pick.side, pick.combos.map((c) => c.factors)])
      const spec = JSON.stringify([...spectra])
      return {
        key: `${runId}|combo|${def}|${spec}`, pick,
        frame: async (source) => { const row = await pickRow(source, pick, spectra); return row ? { step: -1, pseudoTime: 0, row } : null },
        rowOf: (source) => pickRow(source, pick, spectra),
        // Both sides of a two-sided combination, so its scale holds when switching side.
        extents: async (source) => rowExtents(source.layout, pick.kind === 'spectrum' ? await pickRows(source, pick, spectra)
          : [...await pickRows(source, { ...pick, side: 'max' } as ComboPick, spectra), ...await pickRows(source, { ...pick, side: 'min' } as ComboPick, spectra)]),
      }
    }
    return {
      key: `${runId}|${base}`, pick: null,
      frame: (source, step) => source.getSince(step, base),
      rowOf: async (source, step) => (await source.getSince(step, base))?.row ?? null,
      extents: (source, range, kinds) => source.extents(range, kinds),
    }
  }, [runId, comboKey, comboSet, base, spectra])
}
