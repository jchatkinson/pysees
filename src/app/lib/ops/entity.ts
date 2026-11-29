import { applyModelWrites, deleteEntity, entityExists, removeModelChild, type ModelDeletableKind, type ModelWrite } from '@/app/lib/modelWrite'
import type { BaseUnits } from '@/app/lib/units/units'
import { op } from './edit'
import { error, type EntityRef } from './types'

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
