import type { Model } from '@/app/types/model'
import type { AnalysisHistory } from '@/app/types/analysisCommands'
import type { RunExtents } from '@/app/types/resultsStorage'
import type { ComboSet, LoadCombo, LoadType } from '@/app/types/combos'
import { compileAnalysisSequence } from '@/app/lib/compileAnalysisSequence'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'

/** A case a combination can use: its stage id, a readable name (its patterns' names) and a guessed load type. A response spectrum case
 * (`spectrum`) has no sign: a combination adds and subtracts it. */
export interface ComboCase { stageId: string; name: string; guess: LoadType; spectrum?: boolean }

const TYPE_WORDS: [LoadType, RegExp][] = [
  ['D', /^(dead|d|dl|sw|self|selfweight|gravity|sdl|superimposed)$/], ['L', /^(live|l|ll|occupancy)$/], ['S', /^(snow|s|sl|rain)$/],
  ['W', /^(wind|w|wl)[xy]?$/], ['E', /^(eq|e|earthquake|seismic|quake)[xy]?$/],
]
/** Load type from a name like "Dead", "Wind N–S", "W2" or "EQx": the first word that names one. */
export function guessLoadType(name: string): LoadType {
  for (const word of name.toLowerCase().replace(/([a-z])(\d)/g, '$1 $2').split(/[^a-z]+/)) {
    const t = TYPE_WORDS.find(([, re]) => re.test(word))
    if (t) return t[0]
  }
  return '-'
}

/** The analysis history's static stages, named after their load patterns, and its response spectrum stages (earthquake, by direction): the
 * stages that produce combinable results. */
export function comboCases(model: Model, history: AnalysisHistory): ComboCase[] {
  const { sequence } = compileAnalysisSequence(history, model)
  return sequence.stages.flatMap((s) => {
    if (s.kind === 'responseSpectrum') return [{ stageId: s.id, name: s.name ?? `RS ${'XYZ'[s.direction] ?? ''}${s.id === 'response-spectrum' ? '' : ` (${s.id})`}`, guess: 'E' as LoadType, spectrum: true }]
    if (s.kind !== 'static') return []
    const names = (s.patterns ?? []).map((t) => model.patterns.get(t)?.name ?? `Pattern ${t}`)
    const byPatterns = names.length ? names.join(' + ') : s.id
    return [{ stageId: s.id, name: s.name ?? byPatterns, guess: guessLoadType(byPatterns) }]
  })
}

export const caseType = (set: ComboSet, c: ComboCase): LoadType => set.caseTypes[c.stageId] ?? c.guess

const round = (v: number) => Math.round(v * 1000) / 1000
function termText(factors: Record<string, number>, cases: ComboCase[]): string {
  return cases.filter((c) => factors[c.stageId]).map((c) => `${c.spectrum ? '±' : ''}${round(factors[c.stageId])}${/\s|^\d/.test(c.name) ? ' × ' : ''}${c.name}`).join(' + ').replace(/\+ -/g, '- ')
}

/**
 * NBC 2020 Table 4.1.3.2.-A (load combinations without crane loads, ultimate limit states), with Sentence 4.1.3.2.(3)'s principal loads alone
 * (companions zero). Dead, live and snow cases of one type act together; each wind and each earthquake case is its own alternative, in both
 * signs. Both 1.25D and 0.9D are generated for cases 2–4 (Sentence (5): 0.9D where dead load resists); an envelope of them all picks the
 * governing one. Tank liquids (Sentence (6)) and storage areas (Sentence (7)) are left to the user to edit.
 */
export function nbc2020Combos(cases: ComboCase[], set: ComboSet): Omit<LoadCombo, 'id'>[] {
  const of = (t: LoadType) => cases.filter((c) => caseType(set, c) === t)
  const D = of('D'), L = of('L'), S = of('S')
  type Group = { cases: ComboCase[]; sign: number; weights?: number[] }
  // Each lateral alternative: one case, in both signs. Response spectrum cases are signless; with more than one (two directions), each in
  // turn at 100% with the others at 30% (NBC 4.1.8.8.(1)(c)).
  const alt = (t: LoadType): Group[] => of(t).filter((c) => !c.spectrum).flatMap((c) => [{ cases: [c], sign: 1 }, { cases: [c], sign: -1 }])
  const rs = of('E').filter((c) => c.spectrum)
  const directional: Group[] = rs.length < 2 ? rs.map((c) => ({ cases: [c], sign: 1 })) : rs.map((c) => ({ cases: rs, sign: 1, weights: rs.map((x) => (x === c ? 1 : 0.3)) }))
  const W = alt('W'), E = [...alt('E'), ...directional]
  const group = (cs: ComboCase[]): Group[] => (cs.length ? [{ cases: cs, sign: 1 }] : [])
  const out: Omit<LoadCombo, 'id'>[] = []
  // A term marked optional (case 5's companions) drops out when there is no case of its type; any other empty term skips the combination.
  const add = (n: number, all: [number, Group[], optional?: boolean][]) => {
    if (all.some(([, g, opt]) => !g.length && !opt)) return
    const terms = all.filter(([, g]) => g.length)
    // One alternative per group list: the product of the lists.
    let picks: [number, Group][][] = [[]]
    for (const [f, gs] of terms) picks = picks.flatMap((p) => gs.map((g) => [...p, [f, g] as [number, Group]]))
    for (const p of picks) {
      const factors: Record<string, number> = {}
      for (const [f, g] of p) g.cases.forEach((c, k) => { factors[c.stageId] = round((factors[c.stageId] ?? 0) + f * g.sign * (g.weights?.[k] ?? 1)) })
      const name = `NBC ${n}: ${termText(factors, cases)}`
      if (!out.some((o) => o.name === name)) out.push({ name, factors })
    }
  }
  const dl = group(D), ll = group(L), sl = group(S)
  add(1, [[1.4, dl]])
  for (const d of [1.25, 0.9]) {
    add(2, [[d, dl], [1.5, ll]]); add(2, [[d, dl], [1.5, ll], [1.0, sl]]); add(2, [[d, dl], [1.5, ll], [0.4, W]])
    add(3, [[d, dl], [1.5, sl]]); add(3, [[d, dl], [1.5, sl], [1.0, ll]]); add(3, [[d, dl], [1.5, sl], [0.4, W]])
    add(4, [[d, dl], [1.4, W]]); add(4, [[d, dl], [1.4, W], [0.5, ll]]); add(4, [[d, dl], [1.4, W], [0.5, sl]])
  }
  add(5, [[1.0, dl], [1.0, E]]); add(5, [[1.0, dl], [1.0, E], [0.5, ll, true], [0.25, sl, true]])
  // Live or snow alone when there is no dead case at all.
  if (!D.length) { add(2, [[1.5, ll]]); add(3, [[1.5, sl]]); add(4, [[1.4, W]]) }
  return out
}

/** `out = Σ factor × row`, with the descriptive columns (a wall's member counts and positions) taken from the first row. */
export function combineRows(terms: { factor: number; row: Float64Array }[], descriptive: number[]): Float64Array | null {
  if (!terms.length) return null
  const out = new Float64Array(terms[0].row.length)
  for (const { factor, row } of terms) for (let i = 1; i < out.length; i++) out[i] += factor * row[i]
  for (const i of descriptive) out[i] = terms[0].row[i]
  out[0] = 0
  return out
}

/** Value-by-value max or min of several rows (descriptive columns from the first). */
export function envelopeRow(rows: Float64Array[], side: 'max' | 'min', descriptive: number[]): Float64Array | null {
  if (!rows.length) return null
  const out = rows[0].slice()
  const pick = side === 'max' ? Math.max : Math.min
  for (const r of rows.slice(1)) for (let i = 1; i < out.length; i++) out[i] = pick(out[i], r[i])
  for (const i of descriptive) out[i] = rows[0][i]
  out[0] = 0
  return out
}

/** Max |value| per kind and label over rows: the extents autoscale reads, for a combination instead of a case's steps. */
export function rowExtents(layout: RunLayout, rows: Float64Array[]): RunExtents {
  const out: RunExtents = { disp: {}, vel: {}, accel: {}, reaction: {}, force: {}, shell: {}, studWall: {}, joistFloor: {} }
  for (const kind of Object.keys(layout.columns) as (keyof RunLayout['columns'])[]) {
    const bucket = out[kind]
    for (const { offset, labels } of layout.columns[kind].values()) labels.forEach((l, k) => {
      let m = bucket[l] ?? 0
      for (const r of rows) { const v = Math.abs(r[offset + k]); if (v > m) m = v }
      bucket[l] = m
    })
  }
  return out
}
