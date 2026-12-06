import { applyModelWrites, deleteEntity, entityExists, removeModelChild, type ModelDeletableKind, type ModelWrite } from '@/app/lib/modelWrite'
import type { BaseUnits } from '@/app/lib/units/units'
import { MASS_KINDS, type MassSource } from '@/app/types/model'
import { op } from './edit'
import { error, type EntityRef } from './types'
import { applyTableEdits, deleteTableRows, type TableEdit, type TableId } from '@/app/lib/modelTables'

const refOf = (w: ModelWrite): EntityRef | null => {
  if (w.kind === 'patternChild' || w.kind === 'sectionChild') return null
  if (w.kind === 'fix' || w.kind === 'mass') return { kind: w.kind, id: w.entity.nodeId }
  return 'id' in w.entity ? { kind: w.kind, id: (w.entity as { id: number }).id } : null
}

/** Create or replace entities (the schema forms, material and section dialogs, the loads table). */
export const entityWrite = op<{ writes: ModelWrite[]; label?: string }>({
  id: 'entity.write', label: 'Edit model', tip: 'Create or replace model entities', history: 'snapshot', internal: true,
  validate: (c) => (c.project.model.config ? [] : [error('Create a model first.')]),
  apply: ({ project: { model } }, p) => {
    if (!p.writes.length) return {}
    const created: EntityRef[] = [], reused: EntityRef[] = []
    for (const w of p.writes) { const r = refOf(w); if (r) (entityExists(model, w) ? reused : created).push(r) }
    return { project: { model: applyModelWrites(model, p.writes) }, refs: { created, reused } }
  },
})


/** Delete an entity and what references it (`deleteEntity`). */
export const entityDelete = op<{ kind: ModelDeletableKind; id: number }>({
  id: 'entity.delete', label: 'Delete', tip: 'Delete a model entity and what references it', history: 'snapshot', internal: true,
  apply: ({ project: { model }, selection }, p) => ({
    project: { model: deleteEntity(model, p.kind, p.id) },
    selection: {
      entity: selection.entity?.kind === p.kind && selection.entity.id === p.id ? null : selection.entity,
      ...(p.kind === 'node' || p.kind === 'element' ? { scene: { nodes: selection.scene.nodes.filter((x) => p.kind !== 'node' || x !== p.id), elements: selection.scene.elements.filter((x) => p.kind !== 'element' || x !== p.id) } } : {}),
    },
  }),
})

export const entityRemoveChild = op<{ parent: 'section' | 'pattern'; parentId: number; index: number }>({
  id: 'entity.removeChild', label: 'Remove', tip: 'Remove a fiber from a section or a load from a pattern', history: 'snapshot', internal: true,
  apply: ({ project: { model } }, p) => ({ project: { model: removeModelChild(model, p.parent, p.parentId, p.index) } }),
})

/** Give a unitless model base units (values are kept as they are). */
export const unitsAssign = op<{ units: BaseUnits }>({
  id: 'units.assign', label: 'Assign units', tip: 'Give a unitless model its length, force and time units', history: 'snapshot', internal: true,
  validate: (c) => (!c.project.model.config ? [error('Create a model first.')] : c.project.model.config.units ? [error('The model already has units.')] : []),
  apply: ({ project: { model } }, p) => ({ project: { model: { ...model, config: { ...model.config!, units: p.units } } }, message: `Units: ${p.units.length}, ${p.units.force}, ${p.units.time}.` }),
})

/** Edit, add or delete rows of a model table (Model › Tables): a cell edit, a paste or a delete is one undo step. Rows that fail are
 * reported and left out; the others apply. */
export const tableEdit = op<{ table: TableId; edits?: TableEdit[]; deletes?: string[] }>({
  id: 'table.edit', label: 'Edit table', tip: 'Edit, add or delete rows of a model table', history: 'snapshot', internal: true,
  validate: (c) => (c.project.model.config ? [] : [error('Create a model first.')]),
  apply: ({ project: { model } }, p) => {
    const r = applyTableEdits(model, p.table, p.edits ?? [])
    const m = p.deletes?.length ? deleteTableRows(r.model, p.deletes) : r.model
    const parts = [r.changed && `updated ${r.changed}`, r.created && `added ${r.created}`, p.deletes?.length && `deleted ${p.deletes.length}`].filter(Boolean)
    const message = parts.length ? `${parts.join(', ').replace(/^./, (c) => c.toUpperCase())} row${(r.changed + r.created + (p.deletes?.length ?? 0)) === 1 ? '' : 's'}.` : undefined
    return { ...(m !== model ? { project: { model: m } } : {}), diagnostics: r.errors.map((message) => ({ severity: 'warning' as const, message })), message: r.errors.length ? `${message ?? 'Nothing changed.'} ${r.errors[0]}` : message }
  },
})

/** Set or clear the mass source (Model › Mass source): which patterns' gravity loads become mass, with what factors and g. */
export const massSourceSet = op<{ massSource: MassSource | null }>({
  id: 'massSource.set', label: 'Mass source', tip: 'Define the analysis mass: from load patterns, which kinds count, horizontal only', history: 'snapshot', internal: true,
  validate: (c, p) => {
    if (!c.project.model.config) return [error('Create a model first.')]
    const s = p.massSource
    if (!s) return []
    return [
      ...(s.patterns.length && (!(s.g > 0) || !Number.isFinite(s.g)) ? [error('g must be a positive number.', 'g')] : []),
      ...(s.exclude ?? []).filter((k) => !MASS_KINDS.includes(k)).map((k) => error(`Unknown kind of mass "${k}".`, 'exclude')),
      ...s.patterns.filter((x) => !c.project.model.patterns.has(x.id)).map((x) => error(`Pattern ${x.id} does not exist.`, 'patterns')),
      ...s.patterns.filter((x) => !Number.isFinite(x.factor)).map((x) => error(`Pattern ${x.id}: the factor must be a number.`, 'patterns')),
    ]
  },
  apply: ({ project: { model } }, p) => {
    const next = { ...model }, s = p.massSource
    // Without patterns, g is unused (kept as 0 when blank); a source that changes nothing is no source.
    if (s && (s.patterns.length || s.exclude?.length || s.lateralOnly)) next.massSource = { patterns: s.patterns, g: Number.isFinite(s.g) ? s.g : 0, lateralOnly: s.lateralOnly, ...(s.exclude?.length ? { exclude: MASS_KINDS.filter((k) => s.exclude!.includes(k)) } : {}) }
    else delete next.massSource
    const ms = next.massSource
    const parts = ms ? [...ms.patterns.map((x) => `${x.factor} × pattern ${x.id}`), ...(ms.exclude ?? []).map((k) => `no ${k === 'nodes' ? 'nodal' : k.slice(0, -1)} mass`), ...(ms.lateralOnly ? ['horizontal only'] : [])] : []
    return { project: { model: next }, message: ms ? `Mass source: ${parts.join(', ')}.` : 'Mass source cleared.' }
  },
})
