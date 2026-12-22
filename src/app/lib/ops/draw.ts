import type { LoadAssignment, Model } from '@/app/types/model'
import type { LevelEntity } from '@/app/types/levels'
import type { WallLayoutSpec } from '@/app/carapace/wasm/carapace_wasm'
import { mergeTolerance, DrawBatch, storyMap, transfTypeFor, type P3 } from '@/app/lib/editor/draw'
import { templateKey, templateOf, type DrawTemplate } from '@/app/lib/editor/properties'
import { meshQuad } from '@/app/lib/editor/snap'
import { drawStudWall, rebuildStudWall, studWallLayoutProblems, studWallFrame, type StudWallTemplate } from '@/app/lib/studWalls'
import { isFloorAreaLoad, type FloorAreaLoadArgs, type JoistFloorArgs } from '@/app/lib/floors'
import type { WallFraming } from '@/app/lib/lumber'
import { op } from './edit'
import { areaArgs, areaLoops, isArea, levelPolygon, openingProblem, type AreaArgs, type AreaTemplate } from '@/app/lib/areas'
import { error, plural, type EntityRef, type OpResult } from './types'

/** Draw on plan level `from` and repeat on each of `to` (the "all stories" option), points mapped level to level by `storyMap`. */
export interface StoryCopy { from: number; to: number[] }

const maps = (levels: LevelEntity[], story?: StoryCopy): ((p: P3) => P3)[] =>
  story && story.from >= 0 && story.to.length ? story.to.map((j) => storyMap(levels, story.from, j)) : [(p) => p]

/** Commit a batch: created nodes and elements, and the existing nodes the new elements reuse. */
function drawn(before: Model, b: DrawBatch, what: string): OpResult<number[]> {
  if (!b.writes.length) return { message: `Nothing new to draw (the ${what} already exists or has no length).` }
  const created: EntityRef[] = [], reused = new Set<number>(), elements: number[] = []
  for (const w of b.writes) {
    if (w.kind === 'node' && !before.nodes.has(w.entity.id)) created.push({ kind: 'node', id: w.entity.id })
    if (w.kind === 'element' && !before.elements.has(w.entity.id)) { created.push({ kind: 'element', id: w.entity.id }); elements.push(w.entity.id); for (const n of w.entity.nodes) if (before.nodes.has(n)) reused.add(n) }
  }
  return { project: { model: b.model }, output: elements, refs: { created, reused: [...reused].map((id) => ({ kind: 'node', id })) }, message: elements.length ? `Drew ${plural(elements.length, what)}.` : undefined }
}

/** Members of a template reuse a transformation already used by members of that template (`transfTypeFor`). */
const transfTypeOf = (m: Model, t: DrawTemplate) => { const key = templateKey(t); return transfTypeFor(m, [...m.elements.values()].filter((e) => templateKey(templateOf(e)) === key)) }

export const drawMember = op<{ template: DrawTemplate; a: P3; b: P3; story?: StoryCopy }, number[]>({
  id: 'draw.member', label: 'Draw member', tip: 'A frame member between two points (frame, quick beam and quick column tools)', history: 'snapshot', internal: true,
  apply: ({ project: { model, layout } }, p) => {
    const b = new DrawBatch(model), tt = transfTypeOf(model, p.template)
    for (const at of maps(layout.levels, p.story)) b.member(p.template, at(p.a), at(p.b), tt)
    return drawn(model, b, 'member')
  },
})

export const drawShell = op<{ template: DrawTemplate; cell: P3[]; divisions: number; story?: StoryCopy }, number[]>({
  id: 'draw.shell', label: 'Draw shells', tip: 'Shells meshing a grid cell or panel', history: 'snapshot', internal: true,
  validate: (_c, p) => (p.cell.length === 4 && Number.isInteger(p.divisions) && p.divisions >= 1 ? [] : [error('A cell needs four corners and at least one division.')]),
  apply: ({ project: { model, layout } }, p) => {
    const b = new DrawBatch(model)
    for (const at of maps(layout.levels, p.story)) for (const q of meshQuad(p.cell, p.divisions, p.divisions)) b.shell(p.template, q.map(at))
    return drawn(model, b, 'shell')
  },
})

/** A wall from `a` to `b` on a plan level, standing on the level below at height `base`. */
export const drawWall = op<{ template: StudWallTemplate; a: P3; b: P3; base: number; story?: StoryCopy }, number[]>({
  id: 'draw.studWall', label: 'Draw stud wall', tip: 'A stud wall (Carapace-only) spanning the story below a plan', history: 'snapshot', internal: true,
  apply: ({ project: { model, layout } }, p) => {
    const b = new DrawBatch(model)
    for (const at of maps(layout.levels, p.story)) { const A = at(p.a), B = at(p.b); drawStudWall(b, A, B, at([p.a[0], p.a[1], p.base])[2], A[2], p.template) }
    return drawn(model, b, 'wall')
  },
})

/** A joist floor through the outline's points (coincident nodes merge, so it shares the walls' top corners). */
export const drawFloor = op<{ template: JoistFloorArgs; points: P3[]; story?: StoryCopy }, number[]>({
  id: 'draw.floor', label: 'Draw joist floor', tip: 'A joist floor (Carapace-only) through an outline in a plan', history: 'snapshot', internal: true,
  validate: (_c, p) => (p.points.length >= 3 ? [] : [error('A floor outline needs three or more points.', 'points')]),
  apply: ({ project: { model, layout } }, p) => {
    const b = new DrawBatch(model)
    for (const at of maps(layout.levels, p.story)) {
      const ids = p.points.map((q) => b.node(at(q)))
      b.writeRaw({ kind: 'element', entity: { id: b.model.nextIds.element, eleType: 'joistFloor', nodes: ids, args: { ...p.template } as unknown as Record<string, unknown> } })
    }
    return drawn(model, b, 'floor')
  },
})

export const wallUpdate = op<{ id: number; layout: WallLayoutSpec; framing?: WallFraming }, { kept: number[]; added: number[] }>({
  id: 'wall.update', label: 'Edit stud wall', tip: "A stud wall's layout, openings and lumber", history: 'snapshot', internal: true,
  validate: (c, p) => {
    const e = c.project.model.elements.get(p.id), f = e && studWallFrame(c.project.model, e)
    if (!e || e.eleType !== 'studWall' || !f) return [error(`No stud wall ${p.id}.`, 'id')]
    return studWallLayoutProblems(p.layout, f.L).map((m) => error(m, 'layout'))
  },
  apply: ({ project: { model } }, p) => {
    const r = rebuildStudWall(model, p.id, p.layout, p.framing)
    const note = [r.added.length ? `${plural(r.added.length, 'station node')} added.` : '', r.kept.length ? `Node${r.kept.length > 1 ? 's' : ''} ${r.kept.join(', ')} left the wall but ${r.kept.length > 1 ? 'are' : 'is'} still used elsewhere.` : ''].filter(Boolean).join(' ')
    return { project: { model: r.model }, output: { kept: r.kept, added: r.added }, message: note || 'Layout applied.' }
  },
})

/** A joist floor's args and its area load per pattern (a pattern left out, or 0, has none). */
export const floorUpdate = op<{ id: number; args: JoistFloorArgs; loads: Record<number, number | undefined> }>({
  id: 'floor.update', label: 'Edit joist floor', tip: "A joist floor's joists and area loads", history: 'snapshot', internal: true,
  validate: (c, p) => (c.project.model.elements.get(p.id)?.eleType === 'joistFloor' ? [] : [error(`No joist floor ${p.id}.`, 'id')]),
  apply: ({ project: { model } }, p) => {
    const element = model.elements.get(p.id)!
    const elements = new Map(model.elements).set(p.id, { ...element, args: p.args as unknown as Record<string, unknown> })
    const patterns = new Map([...model.patterns].map(([id, pat]) => {
      const kept = pat.children.filter((c) => !(isFloorAreaLoad(c) && c.args.floor === p.id))
      const v = p.loads[id]
      const load: FloorAreaLoadArgs = { floor: p.id, loads: [{ kind: 'area', w: v ?? 0 }] }
      return [id, { ...pat, children: v ? [...kept, { kind: 'floorLoad' as const, args: load as unknown as Record<string, unknown> }] : kept }]
    }))
    return { project: { model: { ...model, elements, patterns } }, message: `Joist floor ${p.id} updated.` }
  },
})

const plateOk = (m: Model, secTag: number) => (m.sections.get(secTag)?.secType === 'ElasticMembranePlateSection' ? [] : [error('Choose an ElasticMembranePlateSection.', 'template')])

/** An area object (meshed into shells when the model runs) through an outline's points; coincident nodes merge. */
export const drawArea = op<{ template: AreaTemplate; points: P3[]; story?: StoryCopy }, number[]>({
  id: 'draw.area', label: 'Draw area', tip: 'An area object through an outline, meshed into shells when the model runs', history: 'snapshot', internal: true,
  validate: (c, p) => [...(c.project.model.config?.ndm === 3 ? [] : [error('Area objects need a 3D model.')]), ...(p.points.length >= 3 ? [] : [error('An area needs three or more points.', 'points')]),
    ...(p.template.meshSize > 0 ? [] : [error('Give a mesh size.', 'template')]), ...plateOk(c.project.model, p.template.secTag)],
  apply: ({ project: { model, layout } }, p) => {
    const b = new DrawBatch(model)
    for (const at of maps(layout.levels, p.story)) {
      const ids = p.points.map((q) => b.node(at(q)))
      if (new Set(ids).size !== ids.length) continue
      const args: AreaArgs = { secTag: p.template.secTag, meshSize: p.template.meshSize, shellType: p.template.shellType, meshMethod: 'auto' }
      b.writeRaw({ kind: 'element', entity: { id: b.model.nextIds.element, eleType: 'area', nodes: ids, args: args as unknown as Record<string, unknown> } })
    }
    return drawn(model, b, 'area')
  },
})

const areaOk = (m: Model, id: number) => (isArea(m.elements.get(id)?.eleType ?? '') ? [] : [error(`No area ${id}.`, 'id')])

/** An area's properties: section, mesh size and angle, shell type, "diaphragm and mass only" with its span, label (its outline and openings stay), and with `pressures` its
 * pressure per pattern (a `Shell pressure` load on the area alone; a pattern left out, or 0, has none). */
export const areaUpdate = op<{ id: number; args: Partial<Omit<AreaArgs, 'openings'>>; pressures?: Record<number, number | undefined> }>({
  id: 'area.update', label: 'Edit area', tip: "An area object's section and mesh", history: 'snapshot', internal: true,
  validate: (c, p) => {
    const errs = areaOk(c.project.model, p.id)
    if (errs.length) return errs
    const next = { ...areaArgs(c.project.model.elements.get(p.id)!.args), ...p.args }
    return [...(next.meshSize > 0 ? [] : [error('Give a mesh size.', 'args')]), ...plateOk(c.project.model, next.secTag),
      ...(next.diaphragmOnly && !levelPolygon(c.project.model, c.project.model.elements.get(p.id)!, mergeTolerance(c.project.model) * 10) ? [error('Only a level area can be "diaphragm and mass only".', 'args')] : [])]
  },
  apply: ({ project: { model } }, p) => {
    const e = model.elements.get(p.id)!
    const args: Record<string, unknown> = { ...e.args, ...p.args }
    for (const k of Object.keys(args)) if (args[k] === undefined || args[k] === '') delete args[k]
    let patterns = model.patterns
    if (p.pressures) {
      const own = (c: LoadAssignment) => c.kind === 'eleLoad' && typeof c.args.pressure === 'number' && JSON.stringify(c.args.eleTags) === JSON.stringify([p.id])
      patterns = new Map([...model.patterns].map(([pid, pat]) => {
        if (!(pid in p.pressures!)) return [pid, pat]
        const v = p.pressures![pid], at = pat.children.findIndex(own), kept = pat.children.filter((c) => !own(c))
        const load: LoadAssignment = { kind: 'eleLoad', args: { eleTags: [p.id], loadType: 'Shell pressure', pressure: v } }
        if (v) kept.splice(at < 0 ? kept.length : at, 0, load)
        return [pid, { ...pat, children: kept }]
      }))
    }
    return { project: { model: { ...model, elements: new Map(model.elements).set(p.id, { ...e, args }), patterns } }, message: `Area ${p.id} updated.` }
  },
})

/** An opening in an area: a polygon inside its outline (nodes appended to the area's, its node count to `openings`). */
export const areaOpening = op<{ id: number; points: P3[] }>({
  id: 'area.opening', label: 'Add opening', tip: 'Cut an opening out of an area', history: 'snapshot', internal: true,
  validate: (c, p) => {
    const errs = areaOk(c.project.model, p.id)
    if (errs.length) return errs
    if (p.points.length < 3) return [error('An opening needs three or more points.', 'points')]
    const problem = openingProblem(c.project.model, c.project.model.elements.get(p.id)!, p.points)
    return problem ? [error(problem, 'points')] : []
  },
  apply: ({ project: { model } }, p) => {
    const b = new DrawBatch(model)
    const ids = p.points.map((q) => b.node(q))
    const e = b.model.elements.get(p.id)!
    if (new Set(ids).size !== ids.length || ids.some((id) => e.nodes.includes(id))) return { message: 'The opening repeats a point or touches the outline; nothing was cut.' }
    const a = areaArgs(e.args)
    b.writeRaw({ kind: 'element', entity: { ...e, nodes: [...e.nodes, ...ids], args: { ...e.args, openings: [...(a.openings ?? []), ids.length] } } })
    return { project: { model: b.model }, message: `Opening cut in area ${p.id}.` }
  },
})

/** Every opening of an area removed (their nodes stay, like any node an element no longer uses). */
export const areaClearOpenings = op<{ id: number }>({
  id: 'area.clearOpenings', label: 'Remove openings', tip: "Remove an area's openings", history: 'snapshot', internal: true,
  validate: (c, p) => areaOk(c.project.model, p.id),
  apply: ({ project: { model } }, p) => {
    const e = model.elements.get(p.id)!
    const { openings: _o, ...args } = e.args
    void _o
    return { project: { model: { ...model, elements: new Map(model.elements).set(p.id, { ...e, nodes: areaLoops(e)[0], args }) } }, message: `Openings removed from area ${p.id}.` }
  },
})
