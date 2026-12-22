import type { ComboSet, LoadCombo, LoadEnvelope, LoadType } from '@/app/types/combos'
import type { Channel, CutComponent, ResponseKind, SeriesSpec } from '@/app/types/plotView'
import { SERIES_COLORS } from '@/app/types/plotView'
import { caseType, comboCases, nbc2020Combos } from '@/app/lib/combos'
import { mapSource } from '@/app/lib/resultsStorage/useResultFrame'
import { cutReader, cutResults, planCut, type SectionCut } from '@/app/lib/sectionCuts'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { compileAnalysisSequence } from '@/app/lib/compileAnalysisSequence'
import { S, fail, qty, r6, unitsOf } from '../args'
import { opOut } from './build'
import { frameAt, memberPeaks, peaks, resultsOf, shellPeaks } from './results'
import { statusOf } from './model'
import type { Host, AnyTool, Args } from '../types'

const LOAD_TYPES = ['D', 'L', 'S', 'W', 'E', '-']

function comboView(h: Host) {
  const { model, analysis, report } = h.project(), set = report.comboSet
  const cases = comboCases(model, analysis)
  const name = (id: number) => set.combos.find((c) => c.id === id)?.name ?? `#${id}`
  return {
    cases: cases.map((c) => ({ id: c.stageId, name: c.name, type: caseType(set, c), ...(c.spectrum ? { responseSpectrum: true } : {}) })),
    combos: set.combos.map((c) => ({ name: c.name, factors: c.factors })),
    envelopes: set.envelopes.map((e) => ({ name: e.name, combos: e.combos.map(name) })),
  }
}

const cutRow = (c: SectionCut) => ({ id: c.id, name: c.name, kind: c.kind, ...(c.at !== undefined ? { at: c.at } : {}), ...(c.line ? { line: c.line } : {}), ...(c.elements ? { elements: c.elements.length } : {}) })

/** A history channel from its short form. */
function channel(v: Args, name: string): Channel {
  if (v.type === 'step' || v.type === 'time') return { type: v.type }
  if (v.cut !== undefined) return { type: 'cut', cut: v.cut, component: v.component as CutComponent, scale: v.scale ?? 1 }
  const kind = (v.kind ?? 'disp') as ResponseKind
  if (!['disp', 'vel', 'accel', 'reaction', 'force', 'studWall'].includes(kind)) fail(`${name}.kind: disp, vel, accel, reaction, force or studWall.`)
  const tags: number[] = v.node !== undefined ? [v.node] : v.element !== undefined ? [v.element] : v.nodes ?? v.elements ?? fail(`${name}: give node, element, nodes or elements.`)
  return { type: 'response', kind, component: String(v.component ?? fail(`${name}: give component (e.g. dx, Fx, Mzi).`)), mode: v.mode ?? (tags.length === 2 && v.difference ? 'difference' : tags.length > 1 ? 'sum' : 'single'), tags, scale: v.scale ?? 1 }
}

const CHANNEL = { type: 'object', description: '{ type: "step" | "time" }, or a response: { kind: disp | vel | accel | reaction | force, component (dx, dy, dz, rx, Fx, Mz, Mzi, ...), node | element | nodes (summed) | elements, difference: true with two nodes (a - b), scale (e.g. -1, or 1/h for drift) }' }

/** A component by its label, any case, or by the same axis under another kind's letter (dx for an acceleration means ax; ux, x too). */
function componentIndex(labels: string[], want: string): number {
  const exact = labels.indexOf(want)
  if (exact >= 0) return exact
  const lc = want.toLowerCase(), k = labels.findIndex((l) => l.toLowerCase() === lc)
  if (k >= 0) return k
  const axis = lc.length === 1 ? lc : lc.length === 2 && /^[duvax]/.test(lc) ? lc.slice(1) : null
  return axis ? labels.findIndex((l) => l.length === 2 && /^[dva]/i.test(l) && l.slice(1).toLowerCase() === axis) : -1
}

export const REPORT_TOOLS: AnyTool[] = [
  {
    name: 'combos',
    description: 'Load combinations and envelopes over the static analysis cases (results tools then take combo: name). list; set (combos [{ name, factors: { caseId: factor } }], envelopes [{ name, combos: [names] }], replacing those of the same name); remove (names); caseTypes ({ caseId: D | L | S | W | E | - }); nbc2020 (generate NBC 2020 Table 4.1.3.2.-A combinations from the case types).',
    input: S.obj({ action: S.str(undefined, ['list', 'set', 'remove', 'caseTypes', 'nbc2020']), combos: S.arr(S.obj({ name: S.str(), factors: { type: 'object' } }, ['name', 'factors'])), envelopes: S.arr(S.obj({ name: S.str(), combos: S.arr(S.str()) }, ['name', 'combos'])), names: S.arr(S.str()), caseTypes: { type: 'object' } }, ['action']),
    run: (a: Args, h) => {
      const set = h.project().report.comboSet, cases = comboView(h).cases.map((c) => c.id)
      const apply = (patch: Partial<ComboSet>) => { const r = h.op('combos.set', { patch }); return r.diagnostics?.some((d) => d.severity === 'error') ? opOut(r) : { data: comboView(h) } }
      switch (a.action) {
        case 'list': return { data: comboView(h) }
        case 'set': {
          let next = set.nextId
          const combos: LoadCombo[] = [...set.combos]
          for (const c of (a.combos ?? []) as { name: string; factors: Record<string, number> }[]) {
            const bad = Object.keys(c.factors).filter((k) => !cases.includes(k))
            if (bad.length) fail(`${c.name}: no case ${bad.join(', ')}; cases: ${cases.join(', ') || 'none (set the analysis first)'}.`)
            const i = combos.findIndex((x) => x.name === c.name), entry = { id: i >= 0 ? combos[i].id : next++, name: c.name, factors: Object.fromEntries(Object.entries(c.factors).map(([k, v]) => [k, Number(v)])) }
            if (i >= 0) combos[i] = entry; else combos.push(entry)
          }
          const envelopes: LoadEnvelope[] = [...set.envelopes]
          for (const e of (a.envelopes ?? []) as { name: string; combos: string[] }[]) {
            const ids = e.combos.map((n) => combos.find((c) => c.name === n)?.id ?? fail(`${e.name}: no combination ${n}.`))
            const i = envelopes.findIndex((x) => x.name === e.name), entry = { id: i >= 0 ? envelopes[i].id : next++, name: e.name, combos: ids }
            if (i >= 0) envelopes[i] = entry; else envelopes.push(entry)
          }
          return apply({ combos, envelopes, nextId: next })
        }
        case 'remove': { const names = new Set<string>(a.names ?? []); return apply({ combos: set.combos.filter((c) => !names.has(c.name)), envelopes: set.envelopes.filter((e) => !names.has(e.name)) }) }
        case 'caseTypes': {
          const types = a.caseTypes as Record<string, string> ?? fail('Give caseTypes.')
          for (const [k, v] of Object.entries(types)) { if (!cases.includes(k)) fail(`No case ${k}.`); if (!LOAD_TYPES.includes(v)) fail(`${k}: type one of ${LOAD_TYPES.join(', ')}.`) }
          return apply({ caseTypes: { ...set.caseTypes, ...(types as Record<string, LoadType>) } })
        }
        case 'nbc2020': {
          const { model, analysis } = h.project()
          const made = nbc2020Combos(comboCases(model, analysis), set)
          if (!made.length) fail('No combinations: set case types (D, L, S, W, E) first.')
          let next = set.nextId
          const combos = [...set.combos.filter((c) => !made.some((m) => m.name === c.name)), ...made.map((c) => ({ ...c, id: next++ }))]
          return apply({ combos, nextId: next })
        }
      }
      return fail(`Unknown action ${a.action}.`)
    },
  },
  {
    name: 'section_cuts',
    description: 'Section cuts: resultant forces through a plane (story shears, wall or pier forces, diaphragm chord forces). list; set (cuts [{ name, kind: level | x | y | line, at (coordinate of the plane), line ([[x, y], ...] plan polyline), elements (only these) }], replacing those of the same name); remove (names); results (each cut\'s force and moment in global and local axes at a case and step or a combination).',
    input: S.obj({ action: S.str(undefined, ['list', 'set', 'remove', 'results']), cuts: S.arr(S.obj({ name: S.str(), kind: S.str(undefined, ['level', 'x', 'y', 'line']), at: S.qty('plane coordinate'), line: S.arr(S.arr(S.qty('coordinate'))), elements: S.arr(S.int()), shells: S.str(undefined, ['edges', 'interior']) }, ['name', 'kind'])), names: S.arr(S.str()), case: S.str(), step: S.int(), caseOnly: S.bool(), combo: S.str() }, ['action']),
    run: async (a: Args, h) => {
      const p = h.project(), cuts = p.report.sectionCuts, m = p.model
      const L = (v: unknown, n: string) => qty(h.project().model, typeof v === 'string' && Number.isFinite(Number(v)) ? Number(v) : v, 'length', n)
      switch (a.action) {
        case 'list': return { data: { cuts: cuts.map(cutRow), units: unitsOf(m) } }
        case 'set': {
          let next = Math.max(0, ...cuts.map((c) => c.id)) + 1
          const out = [...cuts]
          for (const [i, c] of (a.cuts as Args[]).entries()) {
            if (c.kind !== 'line' && c.at === undefined) fail(`cuts[${i}]: give at.`)
            if (c.kind === 'line' && !(c.line?.length >= 2)) fail(`cuts[${i}]: give line with two or more points.`)
            const k = out.findIndex((x) => x.name === c.name)
            const cut: SectionCut = { id: k >= 0 ? out[k].id : next++, name: c.name, kind: c.kind, ...(c.at !== undefined ? { at: L(c.at, `cuts[${i}].at`) } : {}), ...(c.line ? { line: (c.line as unknown[][]).map((q, j) => q.map((v, n) => L(v, `cuts[${i}].line[${j}][${n}]`))) } : {}), ...(c.elements ? { elements: c.elements } : {}), ...(c.shells ? { shells: c.shells } : {}) }
            if (k >= 0) out[k] = cut; else out.push(cut)
          }
          const r = h.op('sectionCuts.set', { cuts: out })
          return r.diagnostics?.some((d) => d.severity === 'error') ? opOut(r) : { data: { cuts: out.map(cutRow) } }
        }
        case 'remove': { const names = new Set<string>(a.names ?? []); h.op('sectionCuts.set', { cuts: cuts.filter((c) => !names.has(c.name)) }); return { data: { cuts: h.project().report.sectionCuts.map(cutRow) } } }
        case 'results': {
          if (!cuts.length) fail('No section cuts: set some first.')
          const { res } = await resultsOf(h)
          const ndm = (res.model.config?.ndm ?? 3) as 2 | 3, index = buildSceneIndex(res.model.nodes, res.model.elements, res.model.geomTransfs, ndm)
          const shown = cuts.filter((c) => !a.names || a.names.includes(c.name)), plans = shown.map((c) => planCut(res.model, index, res.layout, c))
          // Summed over each cut mode by mode and case by case, then combined.
          const f = await frameAt({ ...res, ...mapSource(res, cutReader(plans)), stageEnds: undefined }, a, p), results = cutResults(plans, f.row.subarray(1))
          const rows = shown.map((c, i) => {
            const r = results[i]
            return r ? { name: c.name, force: r.force.map(r6), moment: r.moment.map(r6), local: { force: r.local.force.map(r6), moment: r.local.moment.map(r6) }, point: r.point.map(r6), crossing: { frames: r.frames, shells: r.shells, walls: r.walls }, ...(Object.keys(r.skipped).length ? { skipped: r.skipped } : {}) } : { name: c.name, error: 'The cut crosses nothing.' }
          })
          return { data: { at: { case: f.c.stageId, step: f.step }, units: unitsOf(m), note: 'local: 1 = normal (P, T), 2 and 3 in the plane (V2, V3, M2, M3). Force the positive side applies to the negative side.', cuts: rows } }
        }
      }
      return fail(`Unknown action ${a.action}.`)
    },
  },
  {
    name: 'history',
    description: 'A response history over the run\'s steps (a pushover curve, a roof displacement against time, a base shear): y channels against x (step, time or another channel), within one case or the whole run, thinned to about points rows (each bucket of steps keeps its lowest and highest y1, so peaks stay); extremes gives each y channel\'s max and min over every step and the x there. save: also save it as a plot in the project\'s report (Report tab), under this name.',
    input: S.obj({ y: S.arr(CHANNEL), x: CHANNEL, case: S.str('Only this case\'s steps'), points: S.int('Rows at most (default 200)'), save: S.str('Save as a plot with this name') }, ['y']),
    run: async (a: Args, h) => {
      const { res } = await resultsOf(h)
      const ys = (a.y as Args[]).map((c, i) => channel(c, `y[${i}]`)), x = a.x ? channel(a.x, 'x') : { type: 'step' as const }
      const resolve = (c: Channel, n: string): { cols: number[]; sign: number[]; scale: number } | null => {
        if (c.type !== 'response') { if (c.type === 'cut') fail(`${n}: cut channels are plotted in the app (save), not read here.`); return null }
        const map = res.layout.columns[c.kind]
        const cols = c.tags.map((t) => { const col = map.get(t) ?? fail(`${n}: ${c.kind} of ${t} was not recorded.`); const k = componentIndex(col.labels, c.component); if (k < 0) fail(`${n}: no component ${c.component}; ${c.kind} has ${col.labels.join(', ')}.`); return col.offset + k })
        return { cols, sign: c.mode === 'difference' ? [1, -1] : cols.map(() => 1), scale: c.scale }
      }
      const parts = [x, ...ys].map((c, i) => resolve(c, i ? `y[${i - 1}]` : 'x'))
      const idx = [...new Set(parts.flatMap((q) => q?.cols ?? []))]
      const hist = await res.history(idx), at = new Map(idx.map((c, k) => [c, hist.data[k]]))
      const cases = await res.cases(), c = a.case ? cases.find((q) => q.stageId === a.case) ?? fail(`No case ${a.case}.`) : null
      const first = c?.first ?? 0, last = c ? c.first + c.count - 1 : hist.pseudoTime.length - 1, n = last - first + 1
      const value = (q: ReturnType<typeof resolve>, ch: Channel, s: number) => q ? r6(q.scale * q.cols.reduce((sum, col, j) => sum + q.sign[j] * at.get(col)![s], 0)) : ch.type === 'time' ? r6(hist.pseudoTime[s]) : s
      const y1 = (s: number) => value(parts[1], ys[0], s)
      // Thinned by buckets that keep their lowest and highest y1 step (in step order), so no peak falls between the rows kept.
      const limit = Math.max(2, a.points ?? 200), every = n <= limit ? 1 : Math.ceil(n / Math.floor(limit / 2))
      const keep = new Set<number>([first, last])
      for (let s0 = first; s0 <= last; s0 += every) {
        let lo = s0, hi = s0
        for (let s = s0 + 1; s < Math.min(last + 1, s0 + every); s++) { const v = y1(s); if (v < y1(lo)) lo = s; if (v > y1(hi)) hi = s }
        keep.add(lo).add(hi)
      }
      const rows = [...keep].sort((p, q) => p - q).map((s) => [value(parts[0], x, s), ...ys.map((ch, j) => value(parts[j + 1], ch, s))])
      // Each y channel's extremes over every step, and the x there.
      const extremes = ys.map((ch, j) => {
        let lo = first, hi = first
        for (let s = first + 1; s <= last; s++) { const v = value(parts[j + 1], ch, s); if (v < value(parts[j + 1], ch, lo)) lo = s; if (v > value(parts[j + 1], ch, hi)) hi = s }
        return { y: `y${j + 1}`, max: value(parts[j + 1], ch, hi), atX: value(parts[0], x, hi), min: value(parts[j + 1], ch, lo), atXMin: value(parts[0], x, lo) }
      })
      let saved: unknown
      if (a.save) {
        const series: SeriesSpec[] = ys.map((y, i) => ({ id: `s${i + 1}`, label: '', color: SERIES_COLORS[i % SERIES_COLORS.length], visible: true, x, y }))
        const r = h.op('plots.save', { config: { series, sharedX: true, x, showStageTicks: true, showStepMarker: true }, name: a.save })
        saved = r.diagnostics?.some((d) => d.severity === 'error') ? r.diagnostics.map((d) => d.message).join(' ') : r.message
      }
      return { data: { columns: ['x', ...ys.map((_, i) => `y${i + 1}`)], rows, steps: n, ...(every > 1 ? { thinned: `buckets of ${every} steps, each kept at its lowest and highest y1` } : {}), extremes, units: unitsOf(res.model), ...(saved ? { saved } : {}) } }
    },
  },
  {
    name: 'report',
    description: 'A Markdown report of the model and its results: units, extent and counts, analysis cases, and for each static or time-history case the reaction sums, peak displacements and peak member forces at its last step, the modes, and the combinations. The text comes back (the MCP server can also write it to a file: saveTo).',
    input: S.obj({ title: S.str(), saveTo: S.str('A file path on the user\'s computer to write the report to') }),
    run: async (a: { title?: string }, h) => {
      const st = statusOf(h), { model, analysis } = h.project(), u = unitsOf(model)
      const unit = typeof u === 'string' ? 'unitless' : `${u.force}, ${u.length}, ${u.time}`
      const lines = [`# ${a.title ?? `PySees model ${st.project}`}`, '', `Units: ${unit}. ${model.nodes.size} nodes, ${model.elements.size} elements, ${model.fixes.size} supports.`, '']
      const stages = compileAnalysisSequence(analysis, model).sequence.stages
      lines.push('## Analysis', '', ...stages.map((s) => `- ${s.id} (${s.kind})`), '')
      const res = await h.results()
      if (!res) lines.push('No results: the model has not been run since it last changed.')
      else {
        const fmt = (o: Record<string, { value: number; at: number }>) => Object.entries(o).filter(([, v]) => v.value !== 0).map(([k, v]) => `${k} ${v.value} (${v.at})`).join(', ')
        for (const c of await res.cases()) {
          const f = await frameAt(res, { case: c.stageId }, h.project())
          const sum: Record<string, number> = {}
          for (const col of res.layout.columns.reaction.values()) col.labels.forEach((l, k) => { sum[l] = (sum[l] ?? 0) + f.row[col.offset + k] })
          lines.push(`## ${c.stageId} (${c.kind}, ${c.count} steps)`, '')
          if (Object.keys(sum).length) lines.push(`Reaction sum: ${Object.entries(sum).map(([k, v]) => `${k} ${r6(v)}`).join(', ')}`, '')
          lines.push(`Peak displacement (node): ${fmt(peaks(res, f.row, 'disp'))}`, '')
          const mp = memberPeaks(res, f.row)
          if (mp && Object.keys(mp).length) lines.push(`Peak member force (element): ${fmt(mp)}`, '')
          if (res.layout.columns.shell.size) lines.push(`Peak shell resultant per length (area): ${fmt(shellPeaks(res, f.row))}`, '')
        }
        const modal = await res.modal()
        for (const s of modal.stages) lines.push(`## Modes: ${s.stageId}`, '', '| Mode | Period | Mass ratio |', '|---|---|---|', ...s.modes.slice(0, 12).map((md, i) => `| ${i + 1} | ${r6((2 * Math.PI) / md.frequency)} | ${md.massRatio.map(r6).join(' / ')} |`), '')
        const set = h.project().report.comboSet
        if (set.combos.length) lines.push('## Combinations', '', ...set.combos.map((c) => `- ${c.name}: ${Object.entries(c.factors).map(([k, v]) => `${v} × ${k}`).join(' + ')}`), '')
      }
      return { data: { markdown: lines.join('\n') } }
    },
  },
]
