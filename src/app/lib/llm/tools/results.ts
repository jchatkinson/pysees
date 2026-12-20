import type { CaseInfo } from '@/app/lib/resultsStorage/stepFrames'
import type { RecorderKind } from '@/app/types/resultsStorage'
import { S, TARGET_SCHEMA, fail, page, r6, resolveTarget, targetNodes, unitsOf } from '../args'
import type { Host, RunResults, AnyTool } from '../types'
import type { ComboSet } from '@/app/types/combos'
import { resolveComboPick } from '@/app/types/combos'
import { comboCases } from '@/app/lib/combos'
import { comboRow, pickRow, type Spectra } from '@/app/lib/resultsStorage/useResultFrame'
import { combineModes } from '@/app/lib/spectrum'
import { compileAnalysisSequence } from '@/app/lib/compileAnalysisSequence'
import type { ProjectState } from '@/app/lib/ops/types'

const CASE_ARGS = {
  case: S.str('Case (stage id from analysis or results_summary); default the last case with steps'),
  step: S.int('Step within the case, 0-based; negative counts from the end (default -1, the last). A response spectrum case without step gives its modes combined (CQC or SRSS, unsigned); step k gives mode k + 1 alone'),
  caseOnly: S.bool('A static case\'s change over its stage instead of the running total'),
  combo: S.str('A load combination by name (combos lists them), or an envelope as "name:max" / "name:min", instead of case and step'),
}

/** A combination or envelope side by name, as the results views key it. */
export function comboKey(set: ComboSet, name: string): string {
  const [n, side] = name.split(/:(?=max$|min$)/)
  const c = set.combos.find((x) => x.name.toLowerCase() === n.toLowerCase())
  if (c) return `c${c.id}${side ? `:${side}` : ''}`
  const e = set.envelopes.find((x) => x.name.toLowerCase() === n.toLowerCase())
  if (e) return `e${e.id}:${side ?? 'max'}`
  return fail(`No combination or envelope "${n}"; combos lists them.`)
}

export async function resultsOf(h: Host): Promise<{ res: RunResults; stale: boolean }> {
  const res = await h.results()
  if (!res) fail('No results: run the analysis first (run).')
  return { res: res!, stale: h.resultsStale() }
}

/** The run's response spectrum cases: each one's mode frequencies and its block's rule and damping (as the results views combine them). */
export async function spectraOf(res: RunResults, p: ProjectState): Promise<Spectra> {
  const out: Spectra = new Map(), modal = await res.modal()
  for (const st of compileAnalysisSequence(p.analysis, p.model).sequence.stages) {
    if (st.kind !== 'responseSpectrum') continue
    const m = modal.stages.find((x) => x.stageId === st.id)
    if (m) out.set(st.id, { omegas: m.modes.map((x) => x.frequency), rule: st.rule, damping: st.damping })
  }
  return out
}

type At = { case?: string; step?: number; caseOnly?: boolean; combo?: string }

/** The case and step a results call reads, and the row there: a step, a static case's change, a combination or envelope (response
 * spectrum cases in it as ±), or a response spectrum case's modes combined. */
export async function frameAt(res: RunResults, a: At, p: ProjectState) {
  const cases = await res.cases(), set = p.report.comboSet
  const spectrum = a.case && a.step === undefined && !a.combo ? cases.find((x) => x.stageId === a.case && x.kind === 'responseSpectrum') : undefined
  if (a.combo || spectrum) {
    const spectra = await spectraOf(res, p)
    const pick = spectrum ? { kind: 'spectrum' as const, stageId: spectrum.stageId } : resolveComboPick(comboKey(set, a.combo!), set) ?? fail(`No combination ${a.combo}.`)
    const row = await pickRow(res, pick, spectra) ?? fail(spectrum ? `${spectrum.stageId}: its modes were not stored.` : `${a.combo} has no static or response spectrum cases in this run.`)
    const label = spectrum ? `${spectrum.stageId} (${spectra.get(spectrum.stageId)?.rule ?? 'CQC'} of ${spectrum.count} modes, unsigned)` : `combo ${a.combo}`
    const base = spectrum ?? cases[cases.length - 1]
    return { c: { ...base, stageId: label, kind: spectrum ? 'responseSpectrum' : 'combination' }, step: 0, steps: 1, row, pseudoTime: 1, caseOnly: false, combined: true }
  }
  if (!cases.length) fail('This run has no static or time-history steps (modal only: use modes).')
  // A case by its id, or by the load patterns it applies ("Dead", as results_summary lists them).
  const byName = a.case ? comboCases(p.model, p.analysis).find((x) => x.name.toLowerCase() === String(a.case).toLowerCase())?.stageId : undefined
  const c: CaseInfo = a.case ? cases.find((x) => x.stageId === a.case || x.stageId === byName) ?? fail(`No case ${a.case} with steps; cases: ${cases.map((x) => x.stageId).join(', ')}.`) : defaultCase(cases)
  const k = a.step === undefined ? c.count - 1 : a.step < 0 ? c.count + a.step : a.step
  if (k < 0 || k >= c.count) fail(`step: the case has ${c.count} steps (0..${c.count - 1}).`)
  const base = a.caseOnly && c.first > 0 && c.kind !== 'responseSpectrum' ? c.first - 1 : null
  const f = await res.getSince(c.first + k, base) ?? fail('That step was not stored.')
  return { c, step: k, steps: c.count, row: f.row, pseudoTime: f.pseudoTime, caseOnly: base !== null, combined: false }
}

/** The case results tools read by default: the last that is not a response spectrum (its modes, one per step, are not a response). */
const defaultCase = (cases: CaseInfo[]) => [...cases].reverse().find((c) => c.kind !== 'responseSpectrum') ?? cases[cases.length - 1]

export const valuesAt = (res: RunResults, row: Float64Array, kind: RecorderKind, tag: number): Record<string, number> | null => {
  const col = res.layout.columns[kind].get(tag)
  return col ? Object.fromEntries(col.labels.map((l, k) => [l, r6(row[col.offset + k])])) : null
}

/** The largest |value| of each component over the recorded targets of a kind, and where. */
export function peaks(res: RunResults, row: Float64Array, kind: RecorderKind, only?: Set<number>) {
  const out: Record<string, { value: number; at: number }> = {}
  for (const [tag, col] of res.layout.columns[kind]) {
    if (only && !only.has(tag)) continue
    col.labels.forEach((l, k) => { const v = row[col.offset + k]; if (Number.isFinite(v) && (!out[l] || Math.abs(v) > Math.abs(out[l].value))) out[l] = { value: r6(v), at: tag } })
  }
  return out
}

/** The largest member end forces of beams, columns and trusses (shell corner forces left out: shells answer with resultants). */
export function memberPeaks(res: RunResults, row: Float64Array) {
  const shells = new Set([...res.layout.columns.force.keys()].filter((t) => /shell|asdshell/i.test(res.model.elements.get(t)?.eleType ?? '')))
  const only = new Set([...res.layout.columns.force.keys()].filter((t) => !shells.has(t)))
  return only.size ? Object.fromEntries(Object.entries(peaks(res, row, 'force', only)).filter(([k]) => !/^w[xyz]$/.test(k))) : undefined
}

/** The largest shell resultants per unit length over every corner (Nx, Ny, Nxy, Mx, My, Mxy, Qx, Qy), and the shell. */
export function shellPeaks(res: RunResults, row: Float64Array) {
  const out: Record<string, { value: number; at: number }> = {}
  for (const [tag, col] of res.layout.columns.shell) col.labels.forEach((l, k) => {
    const name = l.replace(/#\d+$/, ''), v = row[col.offset + k]
    if (Number.isFinite(v) && (!out[name] || Math.abs(v) > Math.abs(out[name].value))) out[name] = { value: r6(v), at: Number(res.model.elements.get(tag)?.args.meshOf ?? tag) }
  })
  return out
}

/** A time-history case's extremes over all its steps: each component's largest |value| (from the store's summaries) and the base shear. */
async function overCase(res: RunResults, c: CaseInfo) {
  const range = { first: c.first, last: c.first + c.count - 1 }
  const ext = res.extents ? await res.extents(range, ['disp', 'accel', 'reaction', 'force']) : null
  const round = (o: Record<string, number> = {}) => Object.fromEntries(Object.entries(o).filter(([k]) => !/^w[xyz]$/.test(k)).map(([k, v]) => [k, r6(v)]))
  const base: Record<string, { max: number; atTime: number; min: number; atTimeMin: number }> = {}
  const cols = res.layout.columns.reaction
  for (const label of ['Fx', 'Fy', 'Fz']) {
    const idx = [...cols.values()].filter((col) => col.labels.includes(label)).map((col) => col.offset + col.labels.indexOf(label))
    if (!idx.length) continue
    const hist = await res.history(idx)
    let max = -Infinity, min = Infinity, tMax = 0, tMin = 0
    for (let s = range.first; s <= range.last; s++) { const v = hist.data.reduce((sum, d) => sum + d[s], 0); if (v > max) { max = v; tMax = hist.pseudoTime[s] } if (v < min) { min = v; tMin = hist.pseudoTime[s] } }
    if (max !== 0 || min !== 0) base[label] = { max: r6(max), atTime: r6(tMax), min: r6(min), atTimeMin: r6(tMin) }
  }
  return { ...(ext ? { maxAbsDisplacement: round(ext.disp), maxAbsAcceleration: round(ext.accel), maxAbsMemberForce: round(ext.force) } : {}), baseShear: base }
}

/** Sum of each component over the recorded targets of a kind. */
function sums(res: RunResults, row: Float64Array, kind: RecorderKind) {
  const out: Record<string, number> = {}
  for (const col of res.layout.columns[kind].values()) col.labels.forEach((l, k) => { out[l] = (out[l] ?? 0) + (row[col.offset + k] || 0) })
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, r6(v)]))
}

/** The sum of reactions where the per-node values are unsigned (a response spectrum case, or a combination with one): each spectrum case's
 * modes are summed over the nodes first and then combined, so the sum is a net force (the base shear), not a sum of magnitudes. A
 * combination adds its static cases' sum and ± (its side) its spectrum cases'. null for an envelope. */
async function netReactionSum(res: RunResults, a: At, p: ProjectState): Promise<Record<string, number> | null> {
  const cols = [...res.layout.columns.reaction.values()], labels = [...new Set(cols.flatMap((c) => c.labels))]
  const total = (row: Float64Array) => labels.map((l) => cols.reduce((sum, c) => { const k = c.labels.indexOf(l); return k < 0 ? sum : sum + (row[c.offset + k] || 0) }, 0))
  const spectra = await spectraOf(res, p), cases = await res.cases()
  const spectrumSum = async (id: string) => {
    const c = cases.find((x) => x.stageId === id && x.kind === 'responseSpectrum'), info = spectra.get(id)
    if (!c || !info) return null
    const rows: Float64Array[] = [], omegas: number[] = []
    for (let k = 0; k < c.count; k++) {
      const f = await res.getSince(c.first + k, null)
      if (f) { rows.push(Float64Array.from([0, ...total(f.row)])); omegas.push(info.omegas[Math.round(f.pseudoTime) - 1] ?? 0) }
    }
    const out = combineModes(rows, omegas, info.rule, info.damping)
    return out ? Array.from(out.slice(1)) : null
  }
  const named = (v: number[]) => Object.fromEntries(labels.map((l, i) => [l, r6(v[i])]))
  if (!a.combo) { const v = a.case ? await spectrumSum(a.case) : null; return v ? named(v) : null }
  const set = p.report.comboSet, pick = resolveComboPick(comboKey(set, a.combo), set)
  if (pick?.kind !== 'combo') return null
  const statics = Object.fromEntries(Object.entries(pick.combo.factors).filter(([id]) => !spectra.has(id)))
  const base = Object.keys(statics).length ? await comboRow(res, { ...pick.combo, factors: statics }) : null
  const sum = base ? total(base) : labels.map(() => 0), sign = pick.side === 'min' ? -1 : 1
  for (const [id, f] of Object.entries(pick.combo.factors)) {
    if (!f || !spectra.has(id)) continue
    const e = await spectrumSum(id)
    e?.forEach((v, i) => { sum[i] += sign * Math.abs(f) * v })
  }
  return named(sum)
}

/** The reaction sum at a frame: a plain sum at a step, the net sum where values are unsigned (see netReactionSum). */
async function reactionSumAt(res: RunResults, a: At, p: ProjectState, f: Awaited<ReturnType<typeof frameAt>>): Promise<{ sum?: Record<string, number>; sumNote?: string }> {
  if (!f.combined) return { sum: sums(res, f.row, 'reaction') }
  const net = await netReactionSum(res, a, p)
  return net ? { sum: net, sumNote: 'Each spectrum case\'s modes summed over the supports, then combined (unsigned): the net force, such as the base shear, not the sum of the nodes\' combined values.' } : { sumNote: 'An envelope side takes each value\'s extreme on its own: its sum is not a net force, so none is given.' }
}

export const where = (c: { c: CaseInfo; step: number; steps: number; pseudoTime: number; caseOnly: boolean; combined?: boolean }) => (c.combined ? { case: c.c.stageId, kind: c.c.kind } : { case: c.c.stageId, kind: c.c.kind, step: c.step, steps: c.steps, [c.c.kind === 'transient' ? 'time' : c.c.kind === 'responseSpectrum' ? 'mode' : 'loadFactor']: r6(c.pseudoTime), ...(c.caseOnly ? { caseOnly: true } : {}) })

export const RESULTS_TOOLS: AnyTool[] = [
  {
    name: 'results_summary', readOnly: true,
    description: 'The run\'s cases, and for one case at a step (default the last case, last step): the largest displacement of each component and its node, the sum of reactions, and the largest member force of each component and its element. Modal cases: periods and mass ratios. Use first after a run.',
    input: S.obj(CASE_ARGS),
    run: async (a, h) => {
      const { res, stale } = await resultsOf(h)
      const m = res.model, cases = await res.cases(), modal = await res.modal()
      const named = new Map(comboCases(h.project().model, h.project().analysis).map((c) => [c.stageId, c.name]))
      const list = [...cases.map((c) => ({ id: c.stageId, ...(named.get(c.stageId) && named.get(c.stageId) !== c.stageId ? { loads: named.get(c.stageId) } : {}), kind: c.kind, steps: c.count })), ...modal.stages.filter((s) => !cases.some((c) => c.stageIndex === s.stageIndex)).map((s) => ({ id: s.stageId, kind: 'modal', modes: s.modes.length }))]
      const out: Record<string, unknown> = { runId: res.runId, units: unitsOf(m), cases: list, ...(stale ? { warning: 'The model changed since this run: results are stale.' } : {}) }
      if (modal.stages.length) out.modes = modal.stages.map((s) => ({ case: s.stageId, first: s.modes.slice(0, 6).map((md, i) => ({ mode: i + 1, period: r6((2 * Math.PI) / md.frequency), massRatio: md.massRatio.map(r6) })) }))
      if (cases.length) {
        const f = await frameAt(res, a, h.project())
        out.at = where(f)
        out.maxDisplacement = peaks(res, f.row, 'disp')
        if (res.layout.columns.reaction.size) { const r = await reactionSumAt(res, a, h.project(), f); if (r.sum) out.reactionSum = r.sum; if (r.sumNote) out.reactionSumNote = r.sumNote }
        if (res.layout.columns.force.size) out.maxMemberForce = memberPeaks(res, f.row)
        if (res.layout.columns.shell.size) out.maxShellResultant = shellPeaks(res, f.row)
        if (f.c.kind === 'transient' && !f.combined) out.overCase = await overCase(res, f.c)
        out.notes = `maxDisplacement and maxMemberForce give { value, at: node or element id } at this step.${f.c.kind === 'transient' ? ' overCase gives each component\'s largest |value| over every step of the case, and the base shear history\'s extremes.' : ''} Member forces are each member's local end forces (i and j ends). reactionSum should balance the applied loads.`
      }
      return { data: out }
    },
  },
  {
    name: 'displacements', readOnly: true,
    description: 'Nodal displacements and rotations at a case and step, for target nodes (or the nodes of target elements); top: only the n largest by translation.',
    input: S.obj({ target: TARGET_SCHEMA, top: S.int('Only the n nodes that move most'), ...CASE_ARGS, page: S.int(), pageSize: S.int() }),
    run: async (a, h) => {
      const { res, stale } = await resultsOf(h)
      const f = await frameAt(res, a, h.project()), m = res.model, ndm = m.config?.ndm ?? 3
      const ids = a.target ? targetNodes(m, resolveTarget({ ...h.project(), model: m }, h.selection().scene, a.target)) : [...res.layout.columns.disp.keys()]
      let rows = ids.map((id) => ({ node: id, ...(valuesAt(res, f.row, 'disp', id) ?? {}) })).filter((r) => Object.keys(r).length > 1)
      const mag = (r: Record<string, number>) => Math.hypot(...Object.values(r).slice(1, 1 + ndm))
      if (a.top) rows = rows.sort((x, y) => mag(y) - mag(x)).slice(0, a.top)
      return { data: { at: where(f), units: unitsOf(m), ...(stale ? { warning: 'stale results' } : {}), ...page(rows, a) } }
    },
  },
  {
    name: 'reactions', readOnly: true,
    description: 'Support reactions at a case and step: per supported node (target to restrict) and their sum (which should balance the applied load).',
    input: S.obj({ target: TARGET_SCHEMA, ...CASE_ARGS, page: S.int(), pageSize: S.int() }),
    run: async (a, h) => {
      const { res, stale } = await resultsOf(h)
      const f = await frameAt(res, a, h.project()), m = res.model
      const only = a.target ? new Set(targetNodes(m, resolveTarget({ ...h.project(), model: m }, h.selection().scene, a.target))) : null
      const rows = [...res.layout.columns.reaction.keys()].filter((id) => !only || only.has(id)).map((id) => ({ node: id, ...valuesAt(res, f.row, 'reaction', id) }))
      let sum: Record<string, number> | undefined = {}, sumNote: string | undefined
      if (f.combined && !only) ({ sum, sumNote } = await reactionSumAt(res, a, h.project(), f))
      else {
        for (const r of rows) for (const [k, v] of Object.entries(r)) if (k !== 'node') sum[k] = r6((sum[k] ?? 0) + (v as number))
        if (f.combined) sumNote = 'The sum of the nodes\' unsigned combined values: not a net force. Leave out target for the net sum.'
      }
      return { data: { at: where(f), units: unitsOf(m), ...(sum ? { sum } : {}), ...(sumNote ? { sumNote } : {}), ...(stale ? { warning: 'stale results' } : {}), ...page(rows, a) } }
    },
  },
  {
    name: 'member_forces', readOnly: true,
    description: 'Element end forces in local axes (beams: N, Vy, Vz, T, My, Mz at ends i and j; 2D: N, V, M; trusses: global end forces) at a case and step, for target elements; an area object (or shell) answers with its largest resultants per unit length (Nx, Ny, Nxy, Mx, My, Mxy, Qx, Qy, in the shells\' local axes) over its mesh and the shell where each occurs. top: the n with the largest moment (or force).',
    input: S.obj({ target: TARGET_SCHEMA, top: S.int(), ...CASE_ARGS, page: S.int(), pageSize: S.int() }),
    run: async (a, h) => {
      const { res, stale } = await resultsOf(h)
      const f = await frameAt(res, a, h.project()), m = res.model
      const sel = a.target ? resolveTarget({ ...h.project(), model: m }, h.selection().scene, a.target) : null
      // Members split by the analysis model (meshOf) answer for the authored member they came from; shells (an area's mesh) answer
      // with their resultants per unit length, the largest of each over the area's pieces.
      const owner = (id: number) => Number(m.elements.get(id)?.args.meshOf ?? id)
      const isShellEl = (id: number) => res.layout.columns.shell.has(id)
      const picked = (id: number) => !sel || sel.elements.includes(id) || sel.elements.includes(owner(id))
      const ids = [...res.layout.columns.force.keys()].filter((id) => picked(id) && !isShellEl(id))
      let rows: Record<string, unknown>[] = ids.map((id) => ({ element: id, ...(owner(id) !== id ? { of: owner(id) } : {}), ...Object.fromEntries(Object.entries(valuesAt(res, f.row, 'force', id) ?? {}).filter(([k]) => !/^w[xyz]$/.test(k))) }))
      const areas = new Map<number, number[]>()
      for (const id of res.layout.columns.shell.keys()) if (picked(id)) areas.set(owner(id), [...(areas.get(owner(id)) ?? []), id])
      for (const [area, pieces] of areas) {
        const peak: Record<string, { value: number; at: number }> = {}
        for (const id of pieces) for (const [l, v] of Object.entries(valuesAt(res, f.row, 'shell', id) ?? {})) { const k = l.replace(/#\d+$/, ''); if (!peak[k] || Math.abs(v) > Math.abs(peak[k].value)) peak[k] = { value: v, at: id } }
        rows.push({ area, shells: pieces.length, resultantsPerLength: peak })
      }
      const flat = (r: Record<string, unknown>): [string, number][] => (r.resultantsPerLength ? Object.entries(r.resultantsPerLength as Record<string, { value: number }>).map(([k, v]) => [k, v.value]) : Object.entries(r).filter(([k, v]) => typeof v === 'number' && !['element', 'of'].includes(k)) as [string, number][])
      const key = (r: Record<string, unknown>) => Math.max(0, ...flat(r).filter(([k]) => /^M/.test(k)).map(([, v]) => Math.abs(v))) || Math.max(0, ...flat(r).map(([, v]) => Math.abs(v)))
      if (a.top) rows = rows.sort((x, y) => key(y) - key(x)).slice(0, a.top)
      return { data: { at: where(f), units: unitsOf(m), ...(stale ? { warning: 'stale results' } : {}), ...page(rows, a) } }
    },
  },
  {
    name: 'modes', readOnly: true,
    description: 'Modal results: each mode\'s period, frequency, mass participation ratios per direction (and their running sums), and with nodes the mode shape at those nodes.',
    input: S.obj({ case: S.str('Modal case id (default the first)'), n: S.int('How many modes (default all, at most 50)'), nodes: S.arr(S.int(), 'Mode shape at these nodes') }),
    run: async (a: { case?: string; n?: number; nodes?: number[] }, h) => {
      const { res } = await resultsOf(h)
      const modal = await res.modal()
      if (!modal.stages.length) fail('This run has no modal results: add a run-eigen-analysis block.')
      const st = a.case ? modal.stages.find((s) => s.stageId === a.case) ?? fail(`No modal case ${a.case}; cases: ${modal.stages.map((s) => s.stageId).join(', ')}.`) : modal.stages[0]
      const cum: number[] = []
      const modes = st.modes.slice(0, Math.min(50, a.n ?? 50)).map((md, i) => {
        md.massRatio.forEach((v, d) => { cum[d] = (cum[d] ?? 0) + v })
        const shape = a.nodes ? Object.fromEntries(a.nodes.map((n) => { const k = modal.nodeTags.indexOf(n); return [n, k < 0 ? null : md.shape.slice(k * st.ndf, k * st.ndf + st.ndf).map(r6)] })) : undefined
        return { mode: i + 1, period: r6((2 * Math.PI) / md.frequency), frequencyHz: r6(md.frequency / (2 * Math.PI)), massRatio: md.massRatio.map(r6), cumulative: cum.map(r6), ...(shape ? { shape } : {}) }
      })
      return { data: { case: st.stageId, modes, totalMass: st.totalMass.map(r6), units: unitsOf(res.model) } }
    },
  },
]
