import type { ElementEntity, Model } from '@/app/types/model'
import type { LevelEntity } from '@/app/types/levels'
import type { GridlineEntity } from '@/app/types/gridlines'
import { makeUnitContext, type Category } from '@/app/lib/units/units'
import { planElevation } from '@/app/lib/editor/viewSlice'
import { elementsInView } from '@/app/lib/editor/selectBy'
import { elementCategory, VIEW_CATEGORIES } from '@/app/lib/editor/viewFilter'
import { deriveProperties } from '@/app/lib/editor/properties'
import { elementsWithMaterial } from '@/app/lib/editor/selectBy'
import type { ProjectState, SceneSelection } from '@/app/lib/ops/types'
import type { JsonSchema } from './types'

/** A tool argument error: the call is refused and nothing applied. */
export class ArgError extends Error {}
export const fail = (message: string): never => { throw new ArgError(message) }

// ---- JSON Schema shorthands ------------------------------------------------------------------------------------------------------------
export const S = {
  obj: (properties: Record<string, JsonSchema>, required: string[] = [], extra: JsonSchema = {}): JsonSchema => ({ type: 'object', properties, required, additionalProperties: false, ...extra }),
  num: (description?: string): JsonSchema => ({ type: 'number', ...(description ? { description } : {}) }),
  int: (description?: string): JsonSchema => ({ type: 'integer', ...(description ? { description } : {}) }),
  str: (description?: string, e?: string[]): JsonSchema => ({ type: 'string', ...(description ? { description } : {}), ...(e ? { enum: e } : {}) }),
  bool: (description?: string): JsonSchema => ({ type: 'boolean', ...(description ? { description } : {}) }),
  arr: (items: JsonSchema, description?: string): JsonSchema => ({ type: 'array', items, ...(description ? { description } : {}) }),
  /** A number in model units, or a string with a unit ("12 ft", "25 MPa"). */
  qty: (description: string): JsonSchema => ({ anyOf: [{ type: 'number' }, { type: 'string' }], description: `${description} (a number in model units, or a string with a unit such as "12 ft")` }),
  any: (description: string): JsonSchema => ({ description }),
}

// ---- units ---------------------------------------------------------------------------------------------------------------------------
/** Base (model) units as tools report them. */
export function unitsOf(model: Model): { length: string; force: string; time: string } | 'unitless' {
  const u = model.config?.units
  return u ? { length: u.length, force: u.force, time: u.time } : 'unitless'
}

/** A quantity argument: a number in model units, or a string with a unit of `cat`. */
export function qty(model: Model, v: unknown, cat: Category | null, name: string): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') {
    const n = makeUnitContext(model.config?.units).parse(cat, v)
    if (n !== null) return n
    fail(`${name}: "${v}" is not a ${cat ?? 'number'}${model.config?.units ? '' : ' (this model has no units: give plain numbers)'}.`)
  }
  return fail(`${name}: expected a number${cat ? ` or a ${cat} with a unit` : ''}.`)
}
export const optQty = (model: Model, v: unknown, cat: Category | null, name: string) => (v === undefined || v === null ? undefined : qty(model, v, cat, name))

// ---- layout lookups --------------------------------------------------------------------------------------------------------------------
/** A level by label (case-insensitive) or index; its index. With `base`, "base" (unless a level has that label) is the base, -1. */
export function levelIndex(levels: LevelEntity[], v: unknown, base = false): number {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < levels.length) return v
  const i = typeof v === 'string' ? levels.findIndex((l) => l.label.toLowerCase() === v.toLowerCase()) : -1
  if (i >= 0) return i
  if (base && typeof v === 'string' && v.toLowerCase() === 'base') return -1
  return fail(`No level ${JSON.stringify(v)}. Levels: ${levels.map((l) => l.label).join(', ') || 'none (set_layout adds them)'}${base ? ', or "base" (elevation 0)' : ''}.`)
}
export function gridline(grids: GridlineEntity[], label: unknown): GridlineEntity {
  const g = grids.find((x) => x.label.toLowerCase() === String(label).toLowerCase())
  return g ?? fail(`No grid line ${JSON.stringify(label)}. Grid lines: ${grids.map((x) => x.label).join(', ') || 'none (set_layout adds them)'}.`)
}

/** Where two grid lines cross (plan coordinates). */
function crossing(a: GridlineEntity, b: GridlineEntity): [number, number] {
  const [x1, y1] = a.start, [x2, y2] = a.end, [x3, y3] = b.start, [x4, y4] = b.end
  const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
  if (Math.abs(d) < 1e-12) fail(`Grid lines ${a.label} and ${b.label} are parallel.`)
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d
  return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)]
}

export const POINT_SCHEMA: JsonSchema = {
  anyOf: [
    { type: 'array', items: { anyOf: [{ type: 'number' }, { type: 'string' }] }, minItems: 2, maxItems: 3, description: 'Coordinates [x, y] (2D) or [x, y, z] (3D, Z up), numbers in model units or strings with units' },
    { type: 'object', properties: { grid: { type: 'array', items: { type: 'string' }, description: '3D: two crossing grid lines ["A", "1"]; 2D: one ["A"]' }, level: { description: 'Level label or index, or "base" (the base when omitted)' }, offset: { type: 'array', items: { anyOf: [{ type: 'number' }, { type: 'string' }] } } }, required: ['grid'], additionalProperties: false },
  ],
}

/** A point argument: coordinates, or grid lines and a level, with an optional offset. */
export function point(p: ProjectState, v: unknown, name = 'point'): [number, number, number] {
  const { model, layout } = p, ndm = model.config?.ndm ?? 3
  if (Array.isArray(v)) {
    const c = v.map((x, i) => qty(model, x, 'length', `${name}[${i}]`))
    if (c.length !== ndm) fail(`${name}: a ${ndm}D model takes ${ndm} coordinates.`)
    return [c[0], c[1], c[2] ?? 0]
  }
  if (v && typeof v === 'object' && 'grid' in v) {
    const o = v as { grid: unknown[]; level?: unknown; offset?: unknown[] }
    const z = o.level === undefined ? 0 : planElevation(layout.levels, levelIndex(layout.levels, o.level, true))
    const off = (o.offset ?? []).map((x, i) => qty(model, x, 'length', `${name}.offset[${i}]`))
    if (ndm === 2) {
      if (o.grid.length !== 1) fail(`${name}: a 2D model takes one grid line.`)
      return [gridline(layout.gridlines, o.grid[0]).start[0] + (off[0] ?? 0), z + (off[1] ?? 0), 0]
    }
    if (o.grid.length !== 2) fail(`${name}: give two crossing grid lines, e.g. ["A", "1"].`)
    const [x, y] = crossing(gridline(layout.gridlines, o.grid[0]), gridline(layout.gridlines, o.grid[1]))
    return [x + (off[0] ?? 0), y + (off[1] ?? 0), z + (off[2] ?? 0)]
  }
  return fail(`${name}: expected [x, y, z] or { grid, level }.`)
}

// ---- selectors -----------------------------------------------------------------------------------------------------------------------
export const TARGET_SCHEMA: JsonSchema = {
  type: 'object',
  description: 'Which objects. One of: { all: true }, { selection: true } (what the user selected), { elements: [ids] }, { nodes: [ids] }, { type: "ElasticBeamColumn" }, '
    + '{ property: "name or key" }, { material: id }, { kind: "columns" | "beams" | "braces" | "walls" | "floors" | "springs" | "other" }, { level: "label" } (the nodes at that level\'s elevation and the members, floors and slabs lying there; "base" for elevation 0), { story: "level label" } (the story below that level: its columns, walls and braces with the floor at the level), '
    + '{ box: [[xmin, ymin, zmin], [xmax, ymax, zmax]] }, { supports: true } (supported nodes); combine with { and: [...] } and { not: {...} }.',
}

const uniq = (a: number[]) => [...new Set(a)].sort((x, y) => x - y)
const nodesOf = (model: Model, els: number[]) => uniq(els.flatMap((id) => model.elements.get(id)?.nodes ?? []))

/** Resolves a target to node and element ids. Element targets carry their nodes only where the target names nodes. */
export function resolveTarget(p: ProjectState, scene: SceneSelection, t: unknown): SceneSelection {
  const { model, layout } = p, ndm = (model.config?.ndm ?? 3) as 2 | 3
  if (!t || typeof t !== 'object') return fail('target: expected an object such as { elements: [1, 2] } or { kind: "beams" }.')
  const o = t as Record<string, unknown>
  const keys = Object.keys(o)
  if (keys.length !== 1) return fail(`target: give exactly one selector (got ${keys.join(', ') || 'none'}); combine with { and: [...] }.`)
  const els = (pred: (e: ElementEntity) => boolean) => ({ nodes: [], elements: [...model.elements.values()].filter(pred).map((e) => e.id) })
  switch (keys[0]) {
    case 'all': return { nodes: [...model.nodes.keys()], elements: [...model.elements.keys()] }
    case 'selection': return { nodes: [...scene.nodes], elements: [...scene.elements] }
    case 'elements': { const ids = (o.elements as number[]) ?? []; const bad = ids.filter((id) => !model.elements.has(id)); if (bad.length) fail(`No element ${bad.slice(0, 5).join(', ')}.`); return { nodes: [], elements: uniq(ids) } }
    case 'nodes': { const ids = (o.nodes as number[]) ?? []; const bad = ids.filter((id) => !model.nodes.has(id)); if (bad.length) fail(`No node ${bad.slice(0, 5).join(', ')}.`); return { nodes: uniq(ids), elements: [] } }
    case 'type': return els((e) => e.eleType.toLowerCase() === String(o.type).toLowerCase())
    case 'material': return { nodes: [], elements: elementsWithMaterial(model, Number(o.material)) }
    case 'property': {
      const props = deriveProperties(model), want = String(o.property).toLowerCase()
      const prop = props.find((x) => x.key === o.property) ?? props.find((x) => x.name.toLowerCase() === want)
      return prop ? { nodes: [], elements: [...prop.elementIds] } : fail(`No frame property "${o.property}". Properties: ${props.slice(0, 12).map((x) => x.name).join(', ')}.`)
    }
    case 'kind': {
      if (!(VIEW_CATEGORIES as readonly string[]).includes(String(o.kind))) fail(`kind: one of ${VIEW_CATEGORIES.join(', ')}.`)
      return els((e) => elementCategory(e, model.nodes, ndm) === o.kind)
    }
    case 'story': {
      const i = levelIndex(layout.levels, o.story)
      if (ndm === 3) { const r = elementsInView(model, { kind: 'plan', level: i }, layout.levels, layout.gridlines); return r ? { nodes: [], elements: r.elements } : { nodes: [], elements: [] } }
      // 2D: what lies between the level below (or the base) and this one, the floor at this level included.
      const top = planElevation(layout.levels, i), bottom = i ? planElevation(layout.levels, i - 1) : -Infinity, tol = 1e-6 * Math.max(1, Math.abs(top))
      return els((e) => { const ys = e.nodes.map((n) => model.nodes.get(n)?.coords[1] ?? NaN); return ys.length > 0 && ys.every((y) => y <= top + tol && y >= bottom - tol) && ys.some((y) => y > bottom + tol) })
    }
    case 'level': {
      const z = planElevation(layout.levels, levelIndex(layout.levels, o.level, true)), up = ndm - 1, tol = 1e-6 * Math.max(1, Math.abs(z))
      const nodes = [...model.nodes.values()].filter((n) => Math.abs((n.coords[up] ?? 0) - z) <= tol).map((n) => n.id), set = new Set(nodes)
      return { nodes, elements: [...model.elements.values()].filter((e) => e.nodes.length > 1 && e.nodes.every((n) => set.has(n))).map((e) => e.id) }
    }
    case 'supports': return { nodes: [...model.fixes.keys()].filter((id) => model.nodes.has(id)), elements: [] }
    case 'box': {
      const b = o.box as unknown[][]
      if (!Array.isArray(b) || b.length !== 2) fail('box: [[xmin, ymin, zmin], [xmax, ymax, zmax]].')
      const lo = b[0].map((v, i) => qty(model, v, 'length', `box[0][${i}]`)), hi = b[1].map((v, i) => qty(model, v, 'length', `box[1][${i}]`))
      const tol = 1e-9 * Math.max(1, ...hi.map(Math.abs))
      const inside = (c: number[]) => c.every((v, i) => i >= lo.length || (v >= lo[i] - tol && v <= hi[i] + tol))
      const nodes = [...model.nodes.values()].filter((n) => inside(n.coords)).map((n) => n.id), set = new Set(nodes)
      return { nodes, elements: [...model.elements.values()].filter((e) => e.nodes.length && e.nodes.every((n) => set.has(n))).map((e) => e.id) }
    }
    case 'and': {
      const parts = (o.and as unknown[]).map((x) => resolveTarget(p, scene, x))
      if (!parts.length) return { nodes: [], elements: [] }
      // Elements in every part; nodes in every part, or, where a part names only elements, the nodes of those elements.
      const nodeSet = (s: SceneSelection) => new Set(s.nodes.length || !s.elements.length ? s.nodes : nodesOf(model, s.elements))
      const els2 = parts.reduce((acc, s) => acc.filter((id) => s.elements.includes(id)), parts[0].elements)
      const nodeParts = parts.filter((s) => s.nodes.length)
      const nodes = nodeParts.length ? nodeParts.map(nodeSet).reduce((acc, s) => new Set([...acc].filter((x) => s.has(x)))) : new Set<number>()
      return { nodes: uniq([...nodes]), elements: els2 }
    }
    case 'not': {
      const s = resolveTarget(p, scene, o.not)
      const ne = new Set(s.elements), nn = new Set(s.nodes)
      return { nodes: s.nodes.length ? [...model.nodes.keys()].filter((id) => !nn.has(id)) : [], elements: [...model.elements.keys()].filter((id) => !ne.has(id)) }
    }
  }
  return fail(`target: unknown selector "${keys[0]}".`)
}

/** Elements of a target, or the elements on its nodes when it names nodes only. */
export const targetElements = (s: SceneSelection) => s.elements
/** Nodes of a target, or its elements' nodes when it names elements only. */
export const targetNodes = (model: Model, s: SceneSelection) => (s.nodes.length ? s.nodes : nodesOf(model, s.elements))

/** Paging for long lists. */
export function page<T>(rows: T[], args: { page?: number; pageSize?: number }, max = 100) {
  const size = Math.min(Math.max(1, args.pageSize ?? 50), max), pages = Math.max(1, Math.ceil(rows.length / size)), p = Math.min(Math.max(1, args.page ?? 1), pages)
  return { rows: rows.slice((p - 1) * size, p * size), page: p, pages, total: rows.length }
}

/** Rounds a value for replies (6 significant digits), leaving integers alone. */
export const r6 = (v: number) => (Number.isInteger(v) ? v : Number(v.toPrecision(6)))
