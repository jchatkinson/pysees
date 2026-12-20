import type { Model } from '@/app/types/model'
import { deriveProperties } from '@/app/lib/editor/properties'
import { elementCategory } from '@/app/lib/editor/viewFilter'
import { planElevation } from '@/app/lib/editor/viewSlice'
import { UNSUPPORTED_MODEL } from '@/app/lib/scriptImport/build'
import { getAvailableSchemas } from '@/app/lib/commandSchemas'
import { ANALYSIS_BLOCKS } from '@/app/lib/analysisBlocks'
import { GUIDE, GUIDE_TOPICS } from '../guide'
import { describeArgs } from '../schemaDoc'
import { S, TARGET_SCHEMA, fail, page, r6, resolveTarget, unitsOf } from '../args'
import type { Host, AnyTool } from '../types'

/** Sum of nodal loads per DOF in a pattern. */
function nodalTotals(model: Model, patternId: number): number[] {
  const ndf = model.config?.ndf ?? 6, tot = new Array(ndf).fill(0)
  for (const c of model.patterns.get(patternId)?.children ?? []) if (c.kind === 'load') (c.args.values as number[] ?? []).forEach((v, i) => { if (i < ndf) tot[i] += Number(v) || 0 })
  return tot.map(r6)
}

/** The loads nodalLoadTotal leaves out (member, area and floor loads, prescribed displacements), counted by kind; a run's reactions total them. */
function otherLoads(model: Model, patternId: number) {
  const n: Record<string, number> = {}
  for (const c of model.patterns.get(patternId)?.children ?? []) {
    if (c.kind === 'load') continue
    const k = c.kind === 'eleLoad' ? `eleLoad ${String(c.args.type ?? c.args.eleLoadType ?? '').replace(/^-/, '')}`.trim() : c.kind
    n[k] = (n[k] ?? 0) + 1
  }
  return Object.keys(n).length ? { notInNodalTotal: n } : {}
}

export function resultsState(h: Host): 'none' | 'current' | 'stale' {
  const s = h.runState()
  return !s.runId ? 'none' : h.resultsStale() ? 'stale' : 'current'
}

export function statusOf(h: Host) {
  const { model, layout, analysis } = h.project(), run = h.runState()
  return {
    project: h.fileName(), revision: h.revision(),
    model: model.config ? { ndm: model.config.ndm, ndf: model.config.ndf, units: unitsOf(model) } : 'no model yet: new_model or apply_template',
    counts: { nodes: model.nodes.size, elements: model.elements.size, materials: model.materials.size, sections: model.sections.size, transforms: model.geomTransfs.size, integrations: model.beamIntegrations.size, supports: model.fixes.size, masses: model.masses.size, constraints: model.mpConstraints.size, timeSeries: model.timeSeries.size, patterns: model.patterns.size },
    nextIds: model.nextIds,
    layout: { levels: layout.levels.length, grids: layout.gridlines.length, ...(layout.underlays.length ? { underlays: layout.underlays.map((u) => `${u.id} ${u.name}`) } : {}) },
    analysisBlocks: analysis.commands.slice(0, analysis.cursor + 1).length,
    results: resultsState(h), run: { status: run.status, runId: run.runId, ...(run.progress ? { progress: run.progress } : {}), ...(run.error ? { error: run.error } : {}) },
    ...(h.versions ? h.versions() : {}),
  }
}

const listRow = (model: Model, kind: string, x: unknown): unknown => {
  const ndm = (model.config?.ndm ?? 3) as 2 | 3
  if (kind === 'elements') { const e = x as { id: number; eleType: string; nodes: number[]; args: Record<string, unknown> }; return { id: e.id, type: e.eleType, nodes: e.nodes, category: elementCategory(e, model.nodes, ndm), args: e.args } }
  return x
}

export const MODEL_TOOLS: AnyTool[] = [
  {
    name: 'status', readOnly: true,
    description: 'The open project: dimensions and units, entity counts, next free ids, levels and grids, analysis blocks, whether results are current or stale, any run in progress, and which Studio, pysees-mcp and Carapace builds are connected (with warnings when they do not match). Call first.',
    input: S.obj({}), run: (_a, h) => ({ data: statusOf(h) }),
  },
  {
    name: 'guide', readOnly: true,
    description: `How to model in PySees through these tools. Topics: ${GUIDE_TOPICS.join(', ')}. Read overview and units before building.`,
    input: S.obj({ topic: S.str('Topic', GUIDE_TOPICS) }),
    run: (a: { topic?: string }) => ({ data: a.topic ? { topic: a.topic, text: GUIDE[a.topic] ?? fail(`No topic ${a.topic}; topics: ${GUIDE_TOPICS.join(', ')}.`) } : { topics: GUIDE_TOPICS, text: GUIDE.overview } }),
  },
  {
    name: 'undo', destructive: true,
    description: 'Undo the last model changes (yours or the user\'s), by step; returns what was undone. Your changes close together (each within 20 s of the last, with nothing of the user\'s between, for at most a minute) are one step, as the user sees them; the reply lists what each step held. Past the first step, undo restores a project that new_model, apply_template or import_script replaced. redo: true to redo instead.',
    input: S.obj({ steps: S.int('How many steps (default 1)'), redo: S.bool('Redo instead') }),
    run: (a: { steps?: number; redo?: boolean }, h) => { const n = Math.max(1, a.steps ?? 1); const done = a.redo ? h.redo(n) : h.undo(n); return { data: { [a.redo ? 'redone' : 'undone']: done } } },
  },
  {
    name: 'describe_model', readOnly: true,
    description: 'A summary of the model: extent, levels and grids, element counts by type, frame properties with member counts, materials, sections, transforms, supports, constraints, load patterns with their total nodal load, masses and the analysis sequence.',
    input: S.obj({}),
    run: (_a, h) => {
      const { model, layout, analysis } = h.project()
      if (!model.config) return { data: { model: 'none: new_model or apply_template' } }
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
      for (const n of model.nodes.values()) n.coords.forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v) })
      const byType: Record<string, number> = {}
      for (const e of model.elements.values()) byType[e.eleType] = (byType[e.eleType] ?? 0) + 1
      const supports: Record<string, number> = {}
      for (const f of model.fixes.values()) { const k = `dofs ${f.dofs.join(',')}`; supports[k] = (supports[k] ?? 0) + 1 }
      const massTot = new Array(model.config.ndm).fill(0)
      for (const m of model.masses.values()) m.values.slice(0, model.config.ndm).forEach((v, i) => { massTot[i] += v })
      return { data: {
        units: unitsOf(model), ndm: model.config.ndm, ndf: model.config.ndf,
        extent: model.nodes.size ? { min: lo.slice(0, model.config.ndm).map(r6), max: hi.slice(0, model.config.ndm).map(r6) } : null,
        levels: layout.levels.map((l, i) => ({ label: l.label, elevation: r6(planElevation(layout.levels, i)), height: l.height })),
        grids: layout.gridlines.map((g) => ({ label: g.label, start: g.start, end: g.end })),
        ...(layout.underlays.length ? { underlays: layout.underlays.map((u) => ({ id: u.id, name: u.name, level: u.level === null ? 'base' : layout.levels.find((l) => l.id === u.level)?.label, visible: u.visible, note: 'underlay list for placement' })) } : {}),
        elementsByType: byType,
        frameProperties: deriveProperties(model).map((p) => ({ name: p.name, kind: p.kind, type: p.eleType, members: p.elementIds.length, key: p.key })),
        materials: [...model.materials.values()].map((m) => ({ id: m.id, type: m.matType, args: m.args, ...(m.usage ? { usage: m.usage } : {}) })),
        sections: [...model.sections.values()].map((s) => ({ id: s.id, type: s.secType, ...(s.children.length ? { fibers: s.children.length } : { args: s.args }) })),
        transforms: [...model.geomTransfs.values()].map((t) => ({ id: t.id, type: t.transfType, args: t.args })),
        integrations: [...model.beamIntegrations.values()].map((b) => ({ id: b.id, type: b.intType, args: b.args })),
        supports, constraints: model.mpConstraints.size,
        patterns: [...model.patterns.values()].map((p) => ({ id: p.id, ...(p.name ? { name: p.name } : {}), type: p.patternType, loads: p.children.length, nodalLoadTotal: nodalTotals(model, p.id), ...otherLoads(model, p.id) })),
        timeSeries: [...model.timeSeries.values()].map((t) => ({ id: t.id, type: t.tsType })),
        nodalMassTotal: massTot.map(r6), ...(model.massSource ? { massSource: model.massSource } : {}),
        analysis: analysis.commands.slice(0, analysis.cursor + 1).map((c, i) => ({ index: i, ...(c.type === 'ANALYSIS_BLOCK' ? { block: c.blockId, params: c.params } : c.type === 'ANALYSIS_OPS' ? { ops: c.fn } : { script: true }), ...(c.disabled ? { disabled: true } : {}) })),
      } }
    },
  },
  {
    name: 'list', readOnly: true,
    description: 'Rows of one kind of entity (optionally only those in a target), paged: nodes, elements, materials, sections, transforms, integrations, supports, masses, constraints, timeSeries, patterns, loads (of one pattern).',
    input: S.obj({ kind: S.str('What to list', ['nodes', 'elements', 'materials', 'sections', 'transforms', 'integrations', 'supports', 'masses', 'constraints', 'timeSeries', 'patterns', 'loads']), target: TARGET_SCHEMA, pattern: S.int('For loads: the pattern id'), page: S.int(), pageSize: S.int('Rows per page, at most 100 (default 50)') }, ['kind']),
    run: (a: { kind: string; target?: unknown; pattern?: number; page?: number; pageSize?: number }, h) => {
      const p = h.project(), m = p.model
      const sel = a.target ? resolveTarget(p, h.selection().scene, a.target) : null
      const inSel = (ids: number[], id: number) => !sel || ids.includes(id)
      const rows: unknown[] = (() => {
        switch (a.kind) {
          case 'nodes': return [...m.nodes.values()].filter((n) => inSel(sel?.nodes.length ? sel.nodes : [...new Set((sel?.elements ?? []).flatMap((id) => m.elements.get(id)?.nodes ?? []))], n.id))
          case 'elements': return [...m.elements.values()].filter((e) => inSel(sel?.elements ?? [], e.id)).map((e) => listRow(m, 'elements', e))
          case 'materials': return [...m.materials.values()]
          case 'sections': return [...m.sections.values()].map((s) => ({ ...s, children: s.children.length > 20 ? `${s.children.length} fibers/patches (get for all)` : s.children }))
          case 'transforms': return [...m.geomTransfs.values()]
          case 'integrations': return [...m.beamIntegrations.values()]
          case 'supports': return [...m.fixes.values()].filter((f) => inSel(sel?.nodes ?? [], f.nodeId))
          case 'masses': return [...m.masses.values()].filter((f) => inSel(sel?.nodes ?? [], f.nodeId))
          case 'constraints': return [...m.mpConstraints.values()]
          case 'timeSeries': return [...m.timeSeries.values()].map((t) => ({ ...t, args: Object.fromEntries(Object.entries(t.args).map(([k, v]) => [k, Array.isArray(v) && v.length > 20 ? `${v.length} values` : v])) }))
          case 'patterns': return [...m.patterns.values()].map((x) => ({ id: x.id, name: x.name, type: x.patternType, args: x.args, loads: x.children.length }))
          case 'loads': { const pat = m.patterns.get(a.pattern ?? -1) ?? fail('loads: give pattern (an id from list patterns).'); return pat.children.map((c, index) => ({ index, ...c })) }
        }
        return fail(`Unknown kind ${a.kind}.`)
      })()
      return { data: { kind: a.kind, units: unitsOf(m), ...page(rows, a) } }
    },
  },
  {
    name: 'get', readOnly: true,
    description: 'Full definitions of entities by kind and id (node, element, material, section with all fibers, transform, integration, timeSeries, pattern with its loads).',
    input: S.obj({ kind: S.str('Entity kind', ['node', 'element', 'material', 'section', 'transform', 'integration', 'timeSeries', 'pattern']), ids: S.arr(S.int(), 'Ids') }, ['kind', 'ids']),
    run: (a: { kind: string; ids: number[] }, h) => {
      const m = h.project().model
      const map = ({ node: m.nodes, element: m.elements, material: m.materials, section: m.sections, transform: m.geomTransfs, integration: m.beamIntegrations, timeSeries: m.timeSeries, pattern: m.patterns } as Record<string, Map<number, unknown>>)[a.kind] ?? fail(`Unknown kind ${a.kind}.`)
      const missing = a.ids.filter((id) => !map.has(id))
      return { data: { kind: a.kind, units: unitsOf(m), entities: a.ids.filter((id) => map.has(id)).slice(0, 200).map((id) => map.get(id)), ...(missing.length ? { missing } : {}) } }
    },
  },
  {
    name: 'find', readOnly: true,
    description: 'Resolve a target selector to node and element ids without changing anything (check what an edit would act on).',
    input: S.obj({ target: TARGET_SCHEMA }, ['target']),
    run: (a: { target: unknown }, h) => { const s = resolveTarget(h.project(), h.selection().scene, a.target); return { data: { nodes: s.nodes.slice(0, 500), elements: s.elements.slice(0, 500), counts: { nodes: s.nodes.length, elements: s.elements.length } } } },
  },
  {
    name: 'commands', readOnly: true,
    description: 'What define accepts: without fn, the command names; with fn, its types (e.g. uniaxialMaterial → Steel02, Concrete02, ...); with fn and type, its arguments in OpenSees order with units in this model\'s units, defaults and which are required.',
    input: S.obj({ fn: S.str('An OpenSees command: uniaxialMaterial, nDMaterial, section, element, geomTransf, beamIntegration, timeSeries, pattern, patch, layer, fiber, ...'), type: S.str('A type of that command, e.g. Steel02') }),
    run: (a: { fn?: string; type?: string }, h) => {
      const m = h.project().model, ndm = m.config?.ndm ?? 3
      const schemas = getAvailableSchemas(ndm).filter((s) => (s.domain === 'model' || !s.domain) && !UNSUPPORTED_MODEL.has(s.fn))
      if (!a.fn) return { data: { commands: [...new Set(schemas.map((s) => s.fn))] } }
      const s = schemas.find((x) => x.fn.toLowerCase() === a.fn!.toLowerCase()) ?? fail(`No model command ${a.fn}.`)
      const choice = s.args[0]?.kind === 'choice' ? s.args[0] : null
      if (!a.type) return { data: { fn: s.fn, ...(choice ? { types: choice.options } : { args: describeArgs([...s.args, ...s.optional], m) }) } }
      if (!choice) fail(`${s.fn} has no types.`)
      const opt = choice!.options.find((o) => o.toLowerCase() === a.type!.toLowerCase()) ?? fail(`${s.fn} has no type ${a.type}; types: ${choice!.options.slice(0, 40).join(', ')}.`)
      return { data: { fn: s.fn, type: opt, units: unitsOf(m), args: describeArgs([...(choice!.yields[opt] ?? []), ...s.args.slice(1), ...s.optional], m), call: `ops.${s.fn}('${opt}', ...)` } }
    },
  },
  {
    name: 'analysis_blocks', readOnly: true,
    description: 'The analysis blocks set_analysis takes, with each one\'s parameters, defaults and choices.',
    input: S.obj({}),
    run: (_a, h) => ({ data: { blocks: ANALYSIS_BLOCKS.map((b) => ({ id: b.id, label: b.label, ...(b.description ? { description: b.description } : {}), params: describeArgs(b.paramsSchema ?? [], h.project().model) })) } }),
  },
]
