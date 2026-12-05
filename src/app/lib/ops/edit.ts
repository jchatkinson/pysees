import type { Model } from '@/app/types/model'
import { deleteEntity } from '@/app/lib/modelWrite'
import { assignDiaphragms, copySelection, divideMembers, memberLoadWrite, mergeNodes, mirror, moveSelection, nodalLoadWrites, removeDiaphragms, translate } from '@/app/lib/editor/edit'
import { meshShells, type MeshOptions } from '@/app/lib/editor/meshShells'
import { DrawBatch, hasOffsets, isFrameTemplate, storyMap, supportDofs, transfTypeFor, type P3 } from '@/app/lib/editor/draw'
import { levelElevations } from '@/app/lib/levels'
import type { LevelEntity } from '@/app/types/levels'
import { deriveProperties, templateKey, templateOf } from '@/app/lib/editor/properties'
import { applyModelWrite, applyModelWrites } from '@/app/lib/modelWrite'
import { takesSoil, type SoilSpring } from '@/app/lib/soilSprings'
import { isArea } from '@/app/lib/areas'
import { explodeAreas, mergeIntoArea } from '@/app/lib/areaEdit'
import { isShell } from '@/app/lib/commands/tables'
import { autoOffsets, axialOffsets } from '@/app/lib/editor/memberOffsets'
import { transfWithOffsets } from '@/app/lib/memberEnds'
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

/**
 * Copy the selection: `count` times by `offset`, or with `stories` (level indices) once to each of those stories. A story copy maps
 * points as drawing on every story does (`storyMap`): the selection's top level goes to the target level, the level below it to the
 * one below that, anything else shifts by the difference. The selection's top must lie on a level; its own story is skipped.
 */
export const editCopy = op<SelectionParams & ({ offset: P3; count: number; stories?: undefined } | { stories: number[]; offset?: undefined; count?: undefined }), { nodes: number[]; elements: number[] }>({
  id: 'edit.copy', label: 'Copy', tip: 'Copy or replicate the selection by an offset or to other stories', history: 'snapshot', enabled: hasScene,
  validate: (c, p) => {
    if (!p.stories) return [...someSel(p), ...finite(p.offset, 'offset'), ...intIn(p.count, 1, 100, 'Copies', 'count')]
    const levels = c.project.layout.levels
    if (!p.stories.length) return [error('Pick one or more stories.', 'stories')]
    if (p.stories.some((j) => !Number.isInteger(j) || j < 0 || j >= levels.length)) return [error('Pick stories from the model\'s levels.', 'stories')]
    return [...someSel(p), ...(sourceStory(c.project.model, levels, p) === null ? [error('The selection\'s top is not on a level, so it has no story to copy from.', 'stories')] : [])]
  },
  apply: ({ project: { model, layout } }, p) => {
    let r: { model: Model; nodes: number[]; elements: number[] }
    if (p.stories) {
      const from = sourceStory(model, layout.levels, p)!
      r = { model, nodes: [], elements: [] }
      for (const j of p.stories) {
        if (j === from) continue
        const k = copySelection(r.model, p, storyMap(layout.levels, from, j))
        r = { model: k.model, nodes: [...r.nodes, ...k.nodes], elements: [...r.elements, ...k.elements] }
      }
    } else r = copySelection(model, p, translate(p.offset), p.count)
    return {
      project: { model: r.model }, output: { nodes: r.nodes, elements: r.elements }, refs: { created: [...r.nodes.map((id) => ({ kind: 'node', id })), ...r.elements.map((id) => ({ kind: 'element', id }))], reused: [] },
      message: `Copied ${plural(r.elements.length, 'member')}${r.nodes.length ? ` and ${plural(r.nodes.length, 'node')}` : ''}.`,
    }
  },
})

/** The story a selection belongs to: the level its highest node lies on (index into `levels`), or null when that is no level. */
export function sourceStory(model: Model, levels: LevelEntity[], sel: SelectionParams): number | null {
  const ids = new Set([...sel.nodes, ...sel.elements.flatMap((id) => model.elements.get(id)?.nodes ?? [])])
  const zs = [...ids].map((id) => model.nodes.get(id)?.coords[2]).filter((z): z is number => z !== undefined)
  if (!zs.length) return null
  const top = Math.max(...zs), el = levelElevations(levels), tol = 1e-9 * Math.max(1, Math.abs(top))
  const i = el.findIndex((z) => Math.abs(z - top) <= tol)
  return i < 0 ? null : i
}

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

/** Soil springs (`lib/soilSprings.ts`) on the selected areas and shells (`area`: a subgrade modulus) or members (`line`: per length),
 * made at the mesh nodes when the model runs; null removes them. */
export const assignSoil = op<{ elements: number[]; kind: 'area' | 'line'; spring: SoilSpring | null }>({
  id: 'assign.soil', label: 'Soil springs', tip: 'Winkler soil springs on the selected areas, shells or members (a subgrade modulus, made at the mesh nodes when the model runs)', history: 'snapshot',
  enabled: (c) => (scene(c).elements.some((id) => { const e = c.project.model.elements.get(id); return !!e && takesSoil(e) }) ? true : 'Select areas, shells or members first.'),
  validate: (c, p) => [...(soilTargets(c.project.model, p.elements, p.kind).length ? [] : [error(p.kind === 'area' ? 'Select areas or shells first.' : 'Select members first.', 'elements')]),
    ...(p.spring === null || p.spring.k > 0 ? [] : [error('The modulus must be positive.', 'spring')]),
    ...(p.spring && p.kind === 'line' && p.spring.dir === 'normal' ? [error('A member spring acts along a global axis.', 'spring')] : [])],
  apply: ({ project: { model } }, p) => {
    const elements = new Map(model.elements), ids = soilTargets(model, p.elements, p.kind)
    for (const id of ids) {
      const e = elements.get(id)!
      const { soil: _s, ...rest } = e.args
      void _s
      elements.set(id, { ...e, args: p.spring ? { ...rest, soil: p.spring } : rest })
    }
    return { project: { model: { ...model, elements } }, message: `${p.spring ? 'Soil springs on' : 'Soil springs removed from'} ${plural(ids.length, p.kind === 'area' ? 'surface element' : 'member')}.` }
  },
})
const soilTargets = (m: Model, ids: number[], kind: 'area' | 'line') => ids.filter((id) => { const e = m.elements.get(id); return !!e && takesSoil(e) && (kind === 'area') === (e.nodes.length !== 2 || isArea(e.eleType)) })

/** A spring from each selected node to a new fixed node at its place (a zero-length with an Elastic, or ENT for compression only, of
 * stiffness `k`): compression is the node moving toward the negative side of the axis. Stored as ordinary elements. */
export const assignNodeSpring = op<{ nodes: number[]; k: number; dir: 'x' | 'y' | 'z'; behavior: 'linear' | 'compression' }, number[]>({
  id: 'assign.nodeSpring', label: 'Node springs', tip: 'A spring from each selected node to the ground (a zero-length element to a fixed node at its place)', history: 'snapshot',
  enabled: (c) => (scene(c).nodes.length ? true : 'Select nodes first.'),
  validate: (c, p) => [...some(p.nodes, 'nodes', 'nodes'), ...(p.k > 0 ? [] : [error('The stiffness must be positive.', 'k')]), ...(p.dir === 'z' && ndmOf(c.project.model) !== 3 ? [error('A 2D model has no z.', 'dir')] : [])],
  apply: ({ project: { model } }, p) => {
    let m = model
    const type = p.behavior === 'compression' ? 'ENT' : 'Elastic'
    let mat = [...m.materials.values()].find((x) => x.matType === type && Number(x.args.e) === p.k && x.usage === 'force-deformation' && Object.keys(x.args).every((k) => ['matTag', 'matType', 'e', 'type'].includes(k)))?.id
    if (mat === undefined) { mat = m.nextIds.material; m = applyModelWrite(m, { kind: 'material', entity: { id: mat, kind: 'uniaxial', matType: type, args: { matTag: mat, matType: type, e: p.k }, usage: 'force-deformation' } }) }
    const ndf = m.config?.ndf ?? 6, made: number[] = []
    for (const id of nodesOf(m, p.nodes)) {
      const ground = m.nextIds.node
      m = applyModelWrite(m, { kind: 'node', entity: { id: ground, coords: [...m.nodes.get(id)!.coords] } })
      m = applyModelWrite(m, { kind: 'fix', entity: { nodeId: ground, dofs: Array.from({ length: ndf }, (_, i) => i + 1) } })
      const eid = m.nextIds.element
      m = applyModelWrite(m, { kind: 'element', entity: { id: eid, eleType: 'zeroLength', nodes: [ground, id], args: { mat: [mat], dir: [['x', 'y', 'z'].indexOf(p.dir) + 1] } } })
      made.push(eid)
    }
    return { project: { model: m }, output: made, message: `Springs on ${plural(made.length, 'node')}.` }
  },
})

export const editToArea = op<{ elements: number[] }, number>({
  id: 'edit.toArea', label: 'Merge into area', tip: 'Merge the selected shells into one area object, meshed when the model runs', history: 'snapshot',
  enabled: (c) => (scene(c).elements.some((id) => isShell(c.project.model.elements.get(id)?.eleType ?? '')) ? true : 'Select shells first.'),
  defaults: (c) => ({ elements: [...scene(c).elements] }),
  validate: (c, p) => { const r = mergeIntoArea(c.project.model, p.elements); return 'error' in r ? [error(r.error, 'elements')] : [] },
  apply: ({ project: { model } }, p) => {
    const r = mergeIntoArea(model, p.elements) as { model: Model; id: number }
    return { project: { model: r.model }, output: r.id, selection: { scene: { nodes: [], elements: [r.id] } }, message: `Merged into area ${r.id}.` }
  },
})

export const editExplode = op<{ elements: number[] }, number[]>({
  id: 'edit.explode', label: 'Explode to shells', tip: 'Turn the selected areas into the shells they mesh into, to edit them one by one', history: 'snapshot',
  enabled: (c) => (scene(c).elements.some((id) => isArea(c.project.model.elements.get(id)?.eleType ?? '')) ? true : 'Select areas first.'),
  defaults: (c) => ({ elements: [...scene(c).elements] }),
  validate: (c, p) => (p.elements.some((id) => isArea(c.project.model.elements.get(id)?.eleType ?? '')) ? [] : [error('Select areas first.', 'elements')]),
  apply: ({ project: { model } }, p) => {
    const r = explodeAreas(model, p.elements)
    return { project: { model: r.model }, output: r.elements, selection: { scene: { nodes: [], elements: r.elements } }, message: `Exploded into ${plural(r.elements.length, 'shell')}.` }
  },
})

/** One load taken off one element or node: the element dropped from the load's list, or the load removed when it was the only one. */
export const loadUnassign = op<{ pattern: number; index: number; element?: number; node?: number }>({
  id: 'load.unassign', label: 'Remove load', tip: 'Take a load off an element or node', history: 'snapshot', internal: true,
  validate: (c, p) => (c.project.model.patterns.get(p.pattern)?.children[p.index] ? [] : [error('No such load.', 'index')]),
  apply: ({ project: { model } }, p) => {
    const pattern = model.patterns.get(p.pattern)!, child = pattern.children[p.index]
    const tags = Array.isArray(child.args.eleTags) ? (child.args.eleTags as number[]) : null
    const children = tags && p.element !== undefined && tags.length > 1
      ? pattern.children.map((c, k) => (k === p.index ? { ...c, args: { ...c.args, eleTags: tags.filter((t) => t !== p.element) } } : c))
      : pattern.children.filter((_, k) => k !== p.index)
    return { project: { model: { ...model, patterns: new Map(model.patterns).set(p.pattern, { ...pattern, children }) } }, message: `Load removed from ${pattern.name ?? `pattern ${p.pattern}`}.` }
  },
})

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

const isBeamColumn = (m: Model, id: number) => { const e = m.elements.get(id); return !!e && e.nodes.length === 2 && /BeamColumn$/i.test(e.eleType) }
const isElastic = (m: Model, id: number) => m.elements.get(id)?.eleType === 'ElasticBeamColumn'
const RELEASE_CODES = ['none', 'end i', 'end j', 'both ends']

/**
 * End moment releases on the selected elastic beam-columns (OpenSees `-release` in 2D, `-releasez` / `-releasey` in 3D): codes 0 none,
 * 1 end i, 2 end j, 3 both, about local z (`z`) and, in 3D, local y (`y`; omitted = unchanged). Other members are skipped.
 */
export const assignReleases = op<{ elements: number[]; z: number; y?: number }>({
  id: 'assign.releases', label: 'End releases', tip: 'Release the end moments of the selected elastic members (pins at end i, end j or both)', history: 'snapshot',
  enabled: (c) => (scene(c).elements.some((id) => isElastic(c.project.model, id)) ? true : 'Select elastic beam-columns first.'),
  validate: (c, p) => [...(p.elements.some((id) => isElastic(c.project.model, id)) ? [] : [error('Select elastic beam-columns first (only they take end releases).', 'elements')]),
    ...intIn(p.z, 0, 3, 'The release code', 'z'), ...(p.y === undefined ? [] : intIn(p.y, 0, 3, 'The release code', 'y'))],
  apply: ({ project: { model } }, p) => {
    const ndm = ndmOf(model), elements = new Map(model.elements), ids = p.elements.filter((id) => isElastic(model, id)), skipped = p.elements.length - ids.length
    const set = (args: Record<string, unknown>, key: string, code: number) => { if (code) args[key] = code; else delete args[key] }
    for (const id of ids) {
      const e = elements.get(id)!, args = { ...e.args }
      if (ndm === 2) set(args, 'release', p.z)
      else { set(args, 'releasez', p.z); if (p.y !== undefined) set(args, 'releasey', p.y) }
      elements.set(id, { ...e, args })
    }
    const what = ndm === 2 || p.y === undefined || p.y === p.z ? RELEASE_CODES[p.z] : `${RELEASE_CODES[p.z]} about z, ${RELEASE_CODES[p.y]} about y`
    return {
      project: { model: { ...model, elements } }, message: `Releases (${what}) on ${plural(ids.length, 'member')}.`,
      diagnostics: skipped ? [{ severity: 'warning', message: `${plural(skipped, 'element')} skipped: only elastic beam-columns take end releases.` }] : [],
    }
  },
})

/**
 * Rigid end offsets (`geomTransf ... -jntOffset`) on the selected beam-columns: `auto` from the joints (the reach of the sections they
 * frame into times `factor`, the rigid-zone factor), `length` along each member's axis, or `none`. Each member gets a transformation of its
 * own type and axes with those offsets (shared with others that match); offset transformations left unused are removed.
 */
export const assignOffsets = op<{ elements: number[]; mode: 'auto' | 'length' | 'none'; factor?: number; lengthI?: number; lengthJ?: number }>({
  id: 'assign.offsets', label: 'End offsets', tip: 'Rigid end offsets on the selected members: from the joint sizes, given lengths, or none', history: 'snapshot',
  enabled: (c) => (scene(c).elements.some((id) => isBeamColumn(c.project.model, id)) ? true : 'Select beam-columns first.'),
  validate: (c, p) => [...(p.elements.some((id) => isBeamColumn(c.project.model, id)) ? [] : [error('Select beam-columns first.', 'elements')]),
    ...(p.mode === 'auto' && !((p.factor ?? 1) >= 0 && (p.factor ?? 1) <= 1) ? [error('The rigid-zone factor must be between 0 and 1.', 'factor')] : []),
    ...(p.mode === 'length' && !((p.lengthI ?? 0) >= 0 && (p.lengthJ ?? 0) >= 0) ? [error('Offset lengths must be zero or positive.', 'lengthI')] : [])],
  apply: ({ project: { model } }, p) => {
    const ndm = ndmOf(model), elements = new Map(model.elements), geomTransfs = new Map(model.geomTransfs), nextIds = { ...model.nextIds }
    const ids = p.elements.filter((id) => isBeamColumn(model, id)), diagnostics: Diagnostic[] = []
    let done = 0, tooLong = 0
    for (const id of ids) {
      const e = elements.get(id)!, base = geomTransfs.get(Number(e.args.transfTag))
      if (!base) continue
      const zero = new Array(ndm).fill(0)
      const d = p.mode === 'none' ? { dI: zero, dJ: zero } : p.mode === 'auto' ? autoOffsets(model, e, p.factor ?? 1) : axialOffsets(model, e, p.lengthI ?? 0, p.lengthJ ?? 0)
      if (!d) { tooLong++; continue }
      if (ndm === 2 && base.transfType === 'Corotational' && d.dI.concat(d.dJ).some((v) => v !== 0)) { diagnostics.push({ severity: 'warning', message: `Member ${id} skipped: a Corotational member cannot take offsets.` }); continue }
      elements.set(id, { ...e, args: { ...e.args, transfTag: transfWithOffsets(geomTransfs, nextIds, base, d.dI, d.dJ) } })
      done++
    }
    const used = new Set([...elements.values()].map((e) => Number(e.args.transfTag)))
    for (const t of model.geomTransfs.values()) if (hasOffsets(t) && !used.has(t.id)) geomTransfs.delete(t.id)
    for (const t of [...geomTransfs.values()]) if (!model.geomTransfs.has(t.id) && !used.has(t.id)) geomTransfs.delete(t.id)
    if (tooLong) diagnostics.push({ severity: 'warning', message: `${plural(tooLong, 'member')} skipped: the offsets would leave less than a tenth of the member deformable.` })
    if (ids.length < p.elements.length) diagnostics.push({ severity: 'warning', message: `${plural(p.elements.length - ids.length, 'element')} skipped: only beam-columns take end offsets.` })
    return { project: { model: { ...model, elements, geomTransfs, nextIds } }, diagnostics, message: `${p.mode === 'none' ? 'Offsets removed from' : 'Offsets on'} ${plural(done, 'member')}.` }
  },
})
