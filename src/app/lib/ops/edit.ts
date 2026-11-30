import type { Model } from '@/app/types/model'
import { deleteEntity } from '@/app/lib/modelWrite'
import { assignDiaphragms, copySelection, divideMembers, memberLoadWrite, mergeNodes, mirror, moveSelection, nodalLoadWrites, removeDiaphragms, translate } from '@/app/lib/editor/edit'
import { meshShells, type MeshOptions } from '@/app/lib/editor/meshShells'
import { DrawBatch, isFrameTemplate, supportDofs, transfTypeFor, type P3 } from '@/app/lib/editor/draw'
import { deriveProperties, templateKey, templateOf } from '@/app/lib/editor/properties'
import { applyModelWrites } from '@/app/lib/modelWrite'
import { assignFlexibleDiaphragms, removeFlexibleDiaphragms } from '@/app/lib/diaphragms'
import { error, plural, type Diagnostic, type OpContext, type OpDef, type SceneSelection } from './types'

export const op = <P, O = void>(def: OpDef<P, O>) => def

const ndmOf = (m: Model): 2 | 3 => (m.config?.ndm === 2 ? 2 : 3)
const scene = (ctx: OpContext): SceneSelection => ctx.selection.scene
const hasScene = (ctx: OpContext) => (scene(ctx).nodes.length + scene(ctx).elements.length > 0 ? true : 'Select nodes or elements first.')
const hasModel = (ctx: OpContext) => (ctx.project.model.config ? true : 'Create a model first.')
const finite = (v: number[], param: string): Diagnostic[] => (v.every(Number.isFinite) ? [] : [error('Enter numbers.', param)])
const intIn = (v: number, lo: number, hi: number, what: string, param: string): Diagnostic[] => (Number.isInteger(v) && v >= lo && v <= hi ? [] : [error(`${what} must be between ${lo} and ${hi}.`, param)])
const some = (ids: number[], what: string, param: string): Diagnostic[] => (ids.length ? [] : [error(`Select ${what} first.`, param)])
const someSel = (p: SelectionParams) => (p.nodes.length + p.elements.length ? [] : [error('Select nodes or elements first.', 'nodes')])
const nodesOf = (m: Model, ids: number[]) => ids.filter((id) => m.nodes.has(id))
const elementsOf = (m: Model, ids: number[]) => ids.filter((id) => m.elements.has(id))

export interface SelectionParams { nodes: number[]; elements: number[] }

export const editMove = op<SelectionParams & { offset: P3 }>({
  id: 'edit.move', label: 'Move', tip: 'Move the selection by an offset', history: 'snapshot', enabled: hasScene,
  validate: (_c, p) => [...someSel(p), ...finite(p.offset, 'offset')],
  apply: ({ project: { model } }, p) => ({ project: { model: moveSelection(model, p, translate(p.offset)) }, message: 'Moved the selection.' }),
})

export const editCopy = op<SelectionParams & { offset: P3; count: number }, { nodes: number[]; elements: number[] }>({
  id: 'edit.copy', label: 'Copy', tip: 'Copy or replicate the selection by an offset', history: 'snapshot', enabled: hasScene,
  validate: (_c, p) => [...someSel(p), ...finite(p.offset, 'offset'), ...intIn(p.count, 1, 100, 'Copies', 'count')],
  apply: ({ project: { model } }, p) => {
    const r = copySelection(model, p, translate(p.offset), p.count)
    return {
      project: { model: r.model }, output: { nodes: r.nodes, elements: r.elements }, refs: { created: [...r.nodes.map((id) => ({ kind: 'node', id })), ...r.elements.map((id) => ({ kind: 'element', id }))], reused: [] },
      message: `Copied ${plural(r.elements.length, 'member')}${r.nodes.length ? ` and ${plural(r.nodes.length, 'node')}` : ''}.`,
    }
  },
})

export const editMirror = op<SelectionParams & { axis: 0 | 1 | 2; at: number }, { nodes: number[]; elements: number[] }>({
  id: 'edit.mirror', label: 'Mirror', tip: 'Mirror a copy of the selection across a plane', history: 'snapshot', enabled: hasScene,
  validate: (c, p) => [...someSel(p), ...finite([p.at], 'at'), ...(p.axis >= 0 && p.axis < ndmOf(c.project.model) ? [] : [error('Choose a plane.', 'axis')])],
  apply: ({ project: { model } }, p) => {
    const r = copySelection(model, p, mirror(p.axis, p.at))
    return { project: { model: r.model }, output: { nodes: r.nodes, elements: r.elements }, message: `Mirrored ${plural(r.elements.length, 'member')}.` }
  },
})

export const editDivide = op<{ elements: number[]; n: number }, number[]>({
  id: 'edit.divide', label: 'Divide', tip: 'Split the selected members into equal parts', history: 'snapshot',
  enabled: (c) => (scene(c).elements.length ? true : 'Select members first.'),
  validate: (_c, p) => [...some(p.elements, 'members', 'elements'), ...intIn(p.n, 2, 100, 'Parts', 'n')],
  apply: ({ project: { model } }, p) => {
    const r = divideMembers(model, p.elements, p.n)
    return { project: { model: r.model }, output: r.elements, selection: { scene: { nodes: [], elements: r.elements } }, message: `Divided into ${plural(r.elements.length, 'member')}.` }
  },
})

/** Members meshed when the model runs (`lib/autoMesh.ts`): split at intersections with other such members and nodes on them, and/or
 * under a maximum length; `off` clears it. The stored members stay whole. */
export const assignFrameMesh = op<{ elements: number[]; atIntersections: boolean; maxLength?: number; off?: boolean }>({
  id: 'assign.frameMesh', label: 'Auto mesh', tip: 'Mesh the selected members when the model runs: at intersections and under a maximum length', history: 'snapshot',
  enabled: (c) => (scene(c).elements.some((id) => isFrameMember(c.project.model, id)) ? true : 'Select members first.'),
  validate: (c, p) => [...(p.elements.some((id) => isFrameMember(c.project.model, id)) ? [] : [error('Select members first.', 'elements')]),
    ...(p.off || p.atIntersections || (p.maxLength ?? 0) > 0 ? [] : [error('Mesh at intersections, give a maximum length, or turn auto mesh off.', 'maxLength')]),
    ...(p.maxLength === undefined || p.maxLength > 0 ? [] : [error('The maximum length must be positive.', 'maxLength')])],
  apply: ({ project: { model } }, p) => {
    const elements = new Map(model.elements), ids = p.elements.filter((id) => isFrameMember(model, id))
    for (const id of ids) {
      const e = elements.get(id)!
      const { autoMesh: _a, ...rest } = e.args
      void _a
      elements.set(id, { ...e, args: p.off ? rest : { ...rest, autoMesh: { atIntersections: p.atIntersections, ...(p.maxLength ? { maxLength: p.maxLength } : {}) } } })
    }
    return { project: { model: { ...model, elements } }, message: `${p.off ? 'Auto mesh off for' : 'Auto mesh on'} ${plural(ids.length, 'member')}.` }
  },
})
const isFrameMember = (m: Model, id: number) => { const e = m.elements.get(id); return !!e && e.nodes.length === 2 && (/BeamColumn$/i.test(e.eleType) || /^truss$/i.test(e.eleType)) }

export const editMesh = op<{ elements: number[]; options: MeshOptions }, number[]>({
  id: 'edit.mesh', label: 'Mesh', tip: 'Mesh the selected shells: n × n or to a target size, quads or triangles, optionally connected to members crossing them', history: 'snapshot',
  enabled: (c) => (scene(c).elements.length ? true : 'Select shells first.'),
  validate: (_c, { options: o }) => (o.mode === 'divide' ? intIn(o.n, 1, 50, 'Divisions', 'n') : o.size > 0 ? [] : [error('Enter a positive element size.', 'size')]),
  apply: ({ project: { model } }, p) => {
    const r = meshShells(model, p.elements, p.options)
    if (!r.meshed) return { diagnostics: [error('Select one or more shells.', 'elements')] }
    const extra = [r.splitMembers ? `split ${plural(r.splitMembers, 'member')} where they meet it` : '', r.hanging ? `${plural(r.hanging, 'node')} left hanging on unselected neighbours (select them too to keep the mesh connected)` : ''].filter(Boolean)
    return { project: { model: r.model }, output: r.elements, selection: { scene: { nodes: [], elements: r.elements } }, message: `Meshed ${plural(r.meshed, 'shell')} into ${r.elements.length}${extra.length ? `; ${extra.join('; ')}` : ''}.` }
  },
})

/** The nodes merge works on: the selection's nodes and its elements' nodes, or the whole model when nothing is selected. */
const mergeScope = (m: Model, s: SceneSelection) => (s.nodes.length + s.elements.length ? [...new Set([...s.nodes, ...s.elements.flatMap((id) => m.elements.get(id)?.nodes ?? [])])] : undefined)

export const editMerge = op<{ nodes?: number[] }, number>({
  id: 'edit.merge', label: 'Merge', tip: 'Merge coincident nodes (in the selection, or the whole model when nothing is selected)', history: 'snapshot', enabled: hasModel,
  defaults: (c) => ({ nodes: mergeScope(c.project.model, scene(c)) }),
  reselect: (_p, c) => ({ nodes: mergeScope(c.project.model, scene(c)) }),
  apply: ({ project: { model } }, p) => {
    const r = mergeNodes(model, p.nodes)
    return { ...(r.merged ? { project: { model: r.model } } : {}), output: r.merged, message: r.merged ? `Merged ${plural(r.merged, 'coincident node')}.` : 'No coincident nodes to merge.' }
  },
})

export const editDelete = op<SelectionParams>({
  id: 'edit.delete', label: 'Delete', tip: 'Delete the selected nodes and elements', history: 'snapshot', enabled: hasScene,
  defaults: (c) => ({ ...scene(c) }),
  validate: (_c, p) => someSel(p),
  apply: ({ project: { model } }, p) => {
    let m = model
    for (const id of p.elements) if (m.elements.has(id)) m = deleteEntity(m, 'element', id)
    for (const id of p.nodes) if (m.nodes.has(id)) m = deleteEntity(m, 'node', id)
    return { project: { model: m }, selection: { scene: { nodes: [], elements: [] } }, message: `Deleted ${[p.nodes.length && plural(p.nodes.length, 'node'), p.elements.length && plural(p.elements.length, 'element')].filter(Boolean).join(' and ')}.` }
  },
})

const patternOk = (m: Model, id: number) => (m.patterns.get(id)?.patternType === 'Plain' ? [] : [error('Choose a Plain load pattern.', 'pattern')])

export const assignNodalLoad = op<{ pattern: number; nodes: number[]; values: number[] }>({
  id: 'assign.nodalLoad', label: 'Nodal load', tip: 'Add a nodal load to the selected nodes', history: 'snapshot',
  enabled: (c) => (scene(c).nodes.length ? true : 'Select nodes first.'),
  validate: (c, p) => [...some(p.nodes, 'nodes', 'nodes'), ...patternOk(c.project.model, p.pattern), ...finite(p.values, 'values'), ...(p.values.length === (c.project.model.config?.ndf ?? 0) ? [] : [error('Give one value per DOF.', 'values')])],
  apply: ({ project: { model } }, p) => {
    const nodes = nodesOf(model, p.nodes)
    return { project: { model: applyModelWrites(model, nodalLoadWrites(p.pattern, nodes, p.values)) }, message: `Loaded ${plural(nodes.length, 'node')}.` }
  },
})

export const assignMemberLoad = op<{ pattern: number; elements: number[]; w: { wy: number; wz: number; wx: number } }>({
  id: 'assign.memberLoad', label: 'Member load', tip: 'Add a uniform load to the selected members', history: 'snapshot',
  enabled: (c) => (scene(c).elements.length ? true : 'Select members first.'),
  validate: (c, p) => [...some(p.elements, 'members', 'elements'), ...patternOk(c.project.model, p.pattern), ...finite([p.w.wy, p.w.wz, p.w.wx], 'w')],
  apply: ({ project: { model } }, p) => {
    const elements = elementsOf(model, p.elements)
    return { project: { model: applyModelWrites(model, [memberLoadWrite(p.pattern, elements, p.w, ndmOf(model))]) }, message: `Loaded ${plural(elements.length, 'member')}.` }
  },
})

export type SupportPreset = 'fixed' | 'pinned' | 'roller'
export const assignSupport = op<{ nodes: number[]; preset: SupportPreset }>({
  id: 'assign.support', label: 'Support', tip: 'Support the selected nodes (fixed, pinned or roller)', history: 'snapshot',
  enabled: (c) => (scene(c).nodes.length ? true : 'Select nodes first.'),
  defaults: (c) => (scene(c).nodes.length ? { nodes: [...scene(c).nodes], preset: 'fixed' } : undefined),
  validate: (_c, p) => some(p.nodes, 'nodes', 'nodes'),
  apply: ({ project: { model } }, p) => {
    const b = new DrawBatch(model)
    const nodes = nodesOf(model, p.nodes)
    for (const id of nodes) b.support(id, supportDofs(p.preset, ndmOf(model), model.config?.ndf ?? 6))
    return { project: { model: b.model }, message: `${p.preset[0].toUpperCase()}${p.preset.slice(1)} support on ${plural(nodes.length, 'node')}.` }
  },
})

export const removeSupport = op<{ nodes: number[] }>({
  id: 'support.remove', label: 'Remove supports', tip: 'Remove the supports of the selected nodes', history: 'snapshot',
  enabled: (c) => (scene(c).nodes.some((id) => c.project.model.fixes.has(id)) ? true : 'Select supported nodes first.'),
  defaults: (c) => ({ nodes: [...scene(c).nodes] }),
  apply: ({ project: { model } }, p) => {
    const ids = p.nodes.filter((id) => model.fixes.has(id))
    return { project: { model: ids.reduce((m, id) => deleteEntity(m, 'fix', id), model) }, message: `Removed ${plural(ids.length, 'support')}.` }
  },
})

/** A frame property is named by its key (`templateKey`), as `deriveProperties` lists them. */
export const assignProperty = op<{ elements: number[]; property: string }>({
  id: 'assign.property', label: 'Frame property', tip: 'Give the selected members another frame property', history: 'snapshot', internal: true,
  validate: (c, p) => (deriveProperties(c.project.model).some((x) => x.key === p.property) ? [] : [error('No such property.', 'property')]),
  apply: ({ project: { model } }, p) => {
    const prop = deriveProperties(model).find((x) => x.key === p.property)!
    const t = { eleType: prop.eleType, args: prop.args }
    const b = new DrawBatch(model)
    const tt = transfTypeFor(model, prop.elementIds.map((id) => model.elements.get(id)!).filter(Boolean))
    let n = 0
    for (const id of p.elements) {
      const e = model.elements.get(id)
      if (e && e.nodes.length === 2 && isFrameTemplate(templateOf(e)) && templateKey(templateOf(e)) !== p.property && b.reassign(id, t, tt)) n++
    }
    return { project: { model: b.model }, message: `${prop.name} assigned to ${plural(n, 'member')}.` }
  },
})

const nodeSel = (c: OpContext) => (scene(c).nodes.length > 1 && ndmOf(c.project.model) === 3 ? true : 'Select two or more nodes of a 3D model.')

export const diaphragmRigid = op<{ nodes: number[] }>({
  id: 'diaphragm.rigid', label: 'Rigid diaphragm', tip: "One rigid diaphragm per level, retained at the centroid of that level's selected nodes", history: 'snapshot', enabled: nodeSel,
  defaults: (c) => ({ nodes: [...scene(c).nodes] }),
  validate: (_c, p) => (p.nodes.length > 1 ? [] : [error('Select two or more nodes.', 'nodes')]),
  apply: ({ project: { model } }, p) => {
    const r = assignDiaphragms(removeFlexibleDiaphragms(model, p.nodes), p.nodes)
    return { project: { model: r.model }, message: `${plural(r.diaphragms, 'diaphragm')} assigned${r.skipped ? `; ${plural(r.skipped, 'node')} left out (supported in plane, or alone on a level)` : ''}.` }
  },
})

export const diaphragmFlexible = op<{ nodes: number[]; ga: number; chordEa: number; interiorEa: number }>({
  id: 'diaphragm.flexible', label: 'Flexible diaphragm', tip: "Carapace-only: one grid per level through every X and Y of that level's selected nodes", history: 'snapshot', enabled: nodeSel, internal: true,
  validate: (_c, p) => [...(p.nodes.length > 1 ? [] : [error('Select two or more nodes.', 'nodes')]), ...(p.ga > 0 ? [] : [error('Sheathing Ga must be positive.', 'ga')]), ...(p.chordEa >= 0 && p.interiorEa >= 0 ? [] : [error('EA must not be negative.', 'chordEa')])],
  apply: ({ project: { model } }, p) => {
    const r = assignFlexibleDiaphragms(model, p.nodes, { law: { kind: 'linear', ga: p.ga }, chordEa: p.chordEa, interiorEa: p.interiorEa })
    return { project: { model: r.model }, message: `${plural(r.diaphragms, 'flexible diaphragm')} assigned${r.skipped ? `; ${plural(r.skipped, 'node')} left out (a level needs two distinct X and Y)` : ''}. Carapace-only.` }
  },
})

export const diaphragmRemove = op<{ nodes: number[] }>({
  id: 'diaphragm.remove', label: 'Remove diaphragms', tip: 'Remove the rigid and flexible diaphragms holding the selected nodes', history: 'snapshot',
  enabled: (c) => (scene(c).nodes.length ? true : 'Select nodes first.'),
  defaults: (c) => ({ nodes: [...scene(c).nodes] }),
  apply: ({ project: { model } }, p) => ({ project: { model: removeFlexibleDiaphragms(removeDiaphragms(model, p.nodes), p.nodes) }, message: 'Diaphragms removed.' }),
})
