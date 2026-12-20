import type { CaseInfo } from '@/app/lib/resultsStorage/stepFrames'
import type { RecorderKind } from '@/app/types/resultsStorage'
import { S, TARGET_SCHEMA, fail, page, r6, resolveTarget, targetNodes, unitsOf } from '../args'
import type { Host, RunResults, ToolDef } from '../types'
import type { ComboSet } from '@/app/types/combos'
import { resolveComboPick } from '@/app/types/combos'
import { pickRow } from '@/app/lib/resultsStorage/useResultFrame'

const CASE_ARGS = {
  case: S.str('Case (stage id from analysis or results_summary); default the last case with steps'),
  step: S.int('Step within the case, 0-based; negative counts from the end (default -1, the last)'),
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

/** The case and step a results call reads, and the row there. */
export async function frameAt(res: RunResults, a: { case?: string; step?: number; caseOnly?: boolean; combo?: string }, set?: ComboSet) {
  const cases = await res.cases()
  if (a.combo && set) {
    const pick = resolveComboPick(comboKey(set, a.combo), set) ?? fail(`No combination ${a.combo}.`)
    const row = await pickRow(res, pick) ?? fail(`${a.combo} has no static cases in this run.`)
    const last = cases[cases.length - 1]
    return { c: { ...last, stageId: `combo ${a.combo}`, kind: 'combination' }, step: 0, steps: 1, row, pseudoTime: 1, caseOnly: false }
  }
  if (!cases.length) fail('This run has no static or time-history steps (modal only: use modes).')
  const c: CaseInfo = a.case ? cases.find((x) => x.stageId === a.case) ?? fail(`No case ${a.case} with steps; cases: ${cases.map((x) => x.stageId).join(', ')}.`) : cases[cases.length - 1]
  const k = a.step === undefined ? c.count - 1 : a.step < 0 ? c.count + a.step : a.step
  if (k < 0 || k >= c.count) fail(`step: the case has ${c.count} steps (0..${c.count - 1}).`)
  const base = a.caseOnly && c.first > 0 && c.kind !== 'responseSpectrum' ? c.first - 1 : null
  const f = await res.getSince(c.first + k, base) ?? fail('That step was not stored.')
  return { c, step: k, steps: c.count, row: f.row, pseudoTime: f.pseudoTime, caseOnly: base !== null }
}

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

/** Sum of each component over the recorded targets of a kind. */
function sums(res: RunResults, row: Float64Array, kind: RecorderKind) {
  const out: Record<string, number> = {}
  for (const col of res.layout.columns[kind].values()) col.labels.forEach((l, k) => { out[l] = (out[l] ?? 0) + (row[col.offset + k] || 0) })
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, r6(v)]))
}

const where = (c: { c: CaseInfo; step: number; steps: number; pseudoTime: number; caseOnly: boolean }) => ({ case: c.c.stageId, kind: c.c.kind, step: c.step, steps: c.steps, [c.c.kind === 'transient' ? 'time' : 'loadFactor']: r6(c.pseudoTime), ...(c.caseOnly ? { caseOnly: true } : {}) })

export const RESULTS_TOOLS: ToolDef<any>[] = [
  {
    name: 'results_summary', readOnly: true,
    description: 'The run\'s cases, and for one case at a step (default the last case, last step): the largest displacement of each component and its node, the sum of reactions, and the largest member force of each component and its element. Modal cases: periods and mass ratios. Use first after a run.',
    input: S.obj(CASE_ARGS),
    run: async (a, h) => {
      const { res, stale } = await resultsOf(h)
      const m = res.model, cases = await res.cases(), modal = await res.modal()
      const list = [...cases.map((c) => ({ id: c.stageId, kind: c.kind, steps: c.count })), ...modal.stages.filter((s) => !cases.some((c) => c.stageIndex === s.stageIndex)).map((s) => ({ id: s.stageId, kind: 'modal', modes: s.modes.length }))]
      const out: Record<string, unknown> = { runId: res.runId, units: unitsOf(m), cases: list, ...(stale ? { warning: 'The model changed since this run: results are stale.' } : {}) }
      if (modal.stages.length) out.modes = modal.stages.map((s) => ({ case: s.stageId, first: s.modes.slice(0, 6).map((md, i) => ({ mode: i + 1, period: r6((2 * Math.PI) / md.frequency), massRatio: md.massRatio.map(r6) })) }))
      if (cases.length) {
        const f = await frameAt(res, a, h.project().report.comboSet)
        out.at = where(f)
        out.maxDisplacement = peaks(res, f.row, 'disp')
        if (res.layout.columns.reaction.size) out.reactionSum = sums(res, f.row, 'reaction')
        if (res.layout.columns.force.size) out.maxMemberForce = peaks(res, f.row, 'force')
        if (res.layout.columns.shell.size) out.maxShellResultant = peaks(res, f.row, 'shell')
        out.notes = 'maxDisplacement and maxMemberForce give { value, at: node or element id }. Member forces are each element\'s local end forces (i and j ends). reactionSum should balance the applied loads.'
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
      const f = await frameAt(res, a, h.project().report.comboSet), m = res.model, ndm = m.config?.ndm ?? 3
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
      const f = await frameAt(res, a, h.project().report.comboSet), m = res.model
      const only = a.target ? new Set(targetNodes(m, resolveTarget({ ...h.project(), model: m }, h.selection().scene, a.target))) : null
      const rows = [...res.layout.columns.reaction.keys()].filter((id) => !only || only.has(id)).map((id) => ({ node: id, ...valuesAt(res, f.row, 'reaction', id) }))
      const sum: Record<string, number> = {}
      for (const r of rows) for (const [k, v] of Object.entries(r)) if (k !== 'node') sum[k] = r6((sum[k] ?? 0) + (v as number))
      return { data: { at: where(f), units: unitsOf(m), sum, ...(stale ? { warning: 'stale results' } : {}), ...page(rows, a) } }
    },
  },
  {
    name: 'member_forces', readOnly: true,
    description: 'Element end forces in local axes (beams: N, Vy, Vz, T, My, Mz at ends i and j; 2D: N, V, M; trusses: global end forces; shells: resultants per node) at a case and step, for target elements; top: the n with the largest moment (or force).',
    input: S.obj({ target: TARGET_SCHEMA, top: S.int(), ...CASE_ARGS, page: S.int(), pageSize: S.int() }),
    run: async (a, h) => {
      const { res, stale } = await resultsOf(h)
      const f = await frameAt(res, a, h.project().report.comboSet), m = res.model
      const sel = a.target ? resolveTarget({ ...h.project(), model: m }, h.selection().scene, a.target) : null
      // Members split by the analysis model (meshOf) answer for the authored member they came from.
      const ids = sel ? [...res.layout.columns.force.keys()].filter((id) => sel.elements.includes(id) || sel.elements.includes(Number(m.elements.get(id)?.args.meshOf))) : [...res.layout.columns.force.keys()]
      let rows = ids.map((id) => ({ element: id, ...(m.elements.get(id)?.args.meshOf ? { of: m.elements.get(id)!.args.meshOf } : {}), ...valuesAt(res, f.row, 'force', id) }))
      const key = (r: Record<string, unknown>) => Math.max(0, ...Object.entries(r).filter(([k]) => /^M/.test(k)).map(([, v]) => Math.abs(v as number))) || Math.max(0, ...Object.entries(r).filter(([k]) => k !== 'element' && k !== 'of').map(([, v]) => Math.abs(v as number)))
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
