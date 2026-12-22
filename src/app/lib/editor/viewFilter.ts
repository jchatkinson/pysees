import type { ElementEntity, NodeEntity } from '@/app/types/model'
import type { LevelEntity } from '@/app/types/levels'
import { levelElevations } from '@/app/lib/levels'
import { isShell } from '@/app/lib/commands/tables'
import { isFiberWall } from '@/app/lib/fiberWalls'
import { isStudWall } from '@/app/lib/studWalls'
import { isDiaphragm } from '@/app/lib/diaphragms'
import { isJoistFloor } from '@/app/lib/floors'
import { areaLoops, isArea } from '@/app/lib/areas'

/**
 * The view filter (`docs/view-filter-plan.md`): which elements the viewport shows, by category, element type, story and section box.
 * Display state only: it never changes the model.
 */

export const VIEW_CATEGORIES = ['columns', 'beams', 'braces', 'walls', 'floors', 'springs', 'other'] as const
export type ViewCategory = (typeof VIEW_CATEGORIES)[number]
export const CATEGORY_LABEL: Record<ViewCategory, string> = { columns: 'Columns', beams: 'Beams', braces: 'Braces', walls: 'Walls', floors: 'Floors', springs: 'Springs', other: 'Other' }

/** An optional bound per axis (model units): `[x, y, z]`, null where that side is open. */
export interface SectionBox { min: (number | null)[]; max: (number | null)[] }

export interface ViewFilter {
  hiddenCategories: ViewCategory[]
  hiddenTypes: string[]
  /** Level ids of the stories shown (-1 = Base), or null for every story. */
  stories: number[] | null
  box: SectionBox | null
}

export const EMPTY_VIEW_FILTER: ViewFilter = { hiddenCategories: [], hiddenTypes: [], stories: null, box: null }

export const boxActive = (b: SectionBox | null) => !!b && [...b.min, ...b.max].some((v) => v !== null && Number.isFinite(v))
export const isFilterActive = (f: ViewFilter) => f.hiddenCategories.length > 0 || f.hiddenTypes.length > 0 || f.stories !== null || boxActive(f.box)

/** The smallest box around the nodes, or null without any. */
export function extentOf(nodes: Iterable<NodeEntity>): Bounds | null {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const n of nodes) xyz(n).forEach((c, k) => { min[k] = Math.min(min[k], c); max[k] = Math.max(max[k], c) })
  return min[0] <= max[0] ? { min, max } : null
}
export interface Bounds { min: number[]; max: number[] }
const sizeOf = (b: Bounds) => Math.hypot(...b.max.map((v, k) => v - b.min[k])) || 1

/** A section box a little outside `around` (3% of the size of `model`, the model's extent), so its faces stand clear of what it frames. */
export function boxAround(around: Bounds, model: Bounds, ndm: 2 | 3): SectionBox {
  const pad = 0.03 * sizeOf(model), on = (k: number) => k < ndm
  return { min: around.min.map((v, k) => (on(k) ? v - pad : null)), max: around.max.map((v, k) => (on(k) ? v + pad : null)) }
}

/** The box as drawn: an open side stands where `boxAround` the model would put it. */
export function boxBounds(box: SectionBox, model: Bounds, ndm: 2 | 3): Bounds {
  const all = boxAround(model, model, ndm)
  return { min: box.min.map((v, k) => v ?? all.min[k] ?? 0), max: box.max.map((v, k) => v ?? all.max[k] ?? 0) }
}

/** `start` with one face moved by `by` along its axis, keeping at least 1% of the model between it and the face opposite; `both` moves that one too. */
export function dragBox(start: Bounds, axis: number, side: 'min' | 'max', by: number, model: Bounds, both = false): Bounds {
  const out = { min: [...start.min], max: [...start.max] }, least = 0.01 * sizeOf(model)
  if (both) { out.min[axis] += by; out.max[axis] += by }
  else if (side === 'min') out.min[axis] = Math.min(start.min[axis] + by, start.max[axis] - least)
  else out.max[axis] = Math.max(start.max[axis] + by, start.min[axis] + least)
  return out
}

/** The box's limits that cut the model: one at or beyond its extent cuts nothing, so a displaced shape may pass it. */
export function cuttingLimits(box: SectionBox | null, model: Bounds | null): { axis: number; side: 'min' | 'max'; at: number }[] {
  if (!box || !model) return []
  return [0, 1, 2].flatMap((axis) => (['min', 'max'] as const).flatMap((side) => {
    const at = box[side][axis]
    return at != null && (side === 'min' ? at > model.min[axis] : at < model.max[axis]) ? [{ axis, side, at }] : []
  }))
}

/** What the corner label says while a filter is on: "2 categories, 3 stories hidden, section box". */
export function filterSummary(f: ViewFilter, levelCount: number): string {
  const parts: string[] = []
  if (f.hiddenCategories.length) parts.push(f.hiddenCategories.length === 1 ? `${CATEGORY_LABEL[f.hiddenCategories[0]]} hidden` : `${f.hiddenCategories.length} categories hidden`)
  if (f.hiddenTypes.length) parts.push(f.hiddenTypes.length === 1 ? `${f.hiddenTypes[0]} hidden` : `${f.hiddenTypes.length} element types hidden`)
  if (f.stories) parts.push(`${f.stories.length} of ${levelCount + 1} stories`)
  if (boxActive(f.box)) parts.push('section box')
  return parts.join(', ')
}

const SPRING = /^(zeroLength|zeroLengthSection|zeroLengthND|twoNodeLink|.*Link)$/
/** A line within 10° of the up axis is a column, within 10° of level a beam (sines of its angle to level). */
const LEVEL = Math.sin((10 * Math.PI) / 180), PLUMB = Math.cos((10 * Math.PI) / 180)

const xyz = (n: NodeEntity): [number, number, number] => [n.coords[0] ?? 0, n.coords[1] ?? 0, n.coords[2] ?? 0]

/** Newell's normal of a polygon. */
function normal(pts: [number, number, number][]): [number, number, number] {
  const n: [number, number, number] = [0, 0, 0]
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length]
    n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1])
  })
  return n
}

/** The category an element is drawn under: by its kind, and for lines and panels by how they sit relative to the up axis (Z in 3D, Y in 2D). */
export function elementCategory(e: ElementEntity, nodes: Map<number, NodeEntity>, ndm: 2 | 3): ViewCategory {
  const t = e.eleType
  if (SPRING.test(t)) return 'springs'
  if (isStudWall(t) || isFiberWall(t)) return 'walls'
  if (isDiaphragm(t) || isJoistFloor(t)) return 'floors'
  const up = ndm === 3 ? 2 : 1
  const at = (ids: number[]) => ids.map((id) => nodes.get(id)).filter((n): n is NodeEntity => !!n).map(xyz)
  if (isShell(t) || isArea(t)) {
    const pts = at(isArea(t) ? areaLoops(e)[0] ?? e.nodes : e.nodes)
    if (pts.length < 3) return 'other'
    const n = normal(pts), len = Math.hypot(...n)
    return len > 0 && Math.abs(n[up]) / len < Math.SQRT1_2 ? 'walls' : 'floors'
  }
  if (/BeamColumn|Beam$|^truss$|^corotTruss$/i.test(t)) {
    const pts = at([e.nodes[0], e.nodes[e.nodes.length - 1]])
    if (pts.length < 2) return 'other'
    const d = [0, 1, 2].map((k) => pts[1][k] - pts[0][k]), len = Math.hypot(...d)
    if (!(len > 0)) return 'springs'
    const s = Math.abs(d[up]) / len
    return s >= PLUMB ? 'columns' : s <= LEVEL ? 'beams' : 'braces'
  }
  return 'other'
}

/** Each story's (bottom, top] by level id, Base (-1) being (-∞, 0]: a plan's story (`viewSlice`). */
export function storyRanges(levels: LevelEntity[]): Map<number, [number, number]> {
  const elev = levelElevations(levels)
  const out = new Map<number, [number, number]>([[-1, [-Infinity, 0]]])
  levels.forEach((l, i) => out.set(l.id, [i === 0 ? 0 : elev[i - 1], elev[i]]))
  return out
}

/**
 * Filter what a view shows (after its plan or elevation slice). Null when the filter is off, so callers keep their maps. A node stays when a
 * shown element uses it, or when no element uses it and it is in the shown stories and the box. An element partly in the box stays, and the
 * viewport cuts it at the box's faces (`ClipGroup`); one that only touches a face from outside goes.
 */
export function filterView(f: ViewFilter, nodes: Map<number, NodeEntity>, elements: Map<number, ElementEntity>, levels: LevelEntity[], ndm: 2 | 3): { nodes: Map<number, NodeEntity>; elements: Map<number, ElementEntity> } | null {
  if (!isFilterActive(f)) return null
  let extent = 0
  for (const n of nodes.values()) for (const c of n.coords) extent = Math.max(extent, Math.abs(c))
  const eps = 1e-6 * Math.max(1, extent)
  const up = ndm === 3 ? 2 : 1

  const ranges = f.stories && ndm === 3 ? f.stories.map((id) => storyRanges(levels).get(id)).filter((r): r is [number, number] => !!r) : null
  const inStories = (top: number) => !ranges || ranges.some(([lo, hi]) => top > lo + eps && top <= hi + eps)
  const box = boxActive(f.box) ? f.box! : null
  const inBox = (n: NodeEntity) => !box || xyz(n).every((c, k) => (box.min[k] == null || c >= box.min[k]! - eps) && (box.max[k] == null || c <= box.max[k]! + eps))
  const meetsBox = (ns: NodeEntity[]) => !box || [0, 1, 2].every((k) => {
    const cs = ns.map((n) => xyz(n)[k]), a = Math.min(...cs), b = Math.max(...cs), in_ = b - a > eps ? eps : -eps
    return (box.min[k] == null || b > box.min[k]! + in_) && (box.max[k] == null || a < box.max[k]! - in_)
  })
  const hiddenCat = new Set(f.hiddenCategories), hiddenType = new Set(f.hiddenTypes)

  const outElements = new Map<number, ElementEntity>(), outNodes = new Map<number, NodeEntity>(), used = new Set<number>()
  for (const e of elements.values()) {
    for (const id of e.nodes) used.add(id)
    if (hiddenType.has(e.eleType)) continue
    if (hiddenCat.size && hiddenCat.has(elementCategory(e, nodes, ndm))) continue
    const ns = e.nodes.map((id) => nodes.get(id))
    if (ns.some((n) => !n)) continue
    if (!inStories(Math.max(...ns.map((n) => xyz(n!)[up])))) continue
    if (!meetsBox(ns as NodeEntity[])) continue
    outElements.set(e.id, e)
    for (const n of ns) outNodes.set(n!.id, n!)
  }
  for (const n of nodes.values()) if (!used.has(n.id) && inStories(xyz(n)[up]) && inBox(n)) outNodes.set(n.id, n)
  return { nodes: outNodes, elements: outElements }
}

/** Elements by category and by type, for the filter menu's counts. */
export function filterCounts(nodes: Map<number, NodeEntity>, elements: Map<number, ElementEntity>, ndm: 2 | 3) {
  const categories = new Map<ViewCategory, number>(), types = new Map<string, number>()
  for (const e of elements.values()) {
    const c = elementCategory(e, nodes, ndm)
    categories.set(c, (categories.get(c) ?? 0) + 1)
    types.set(e.eleType, (types.get(e.eleType) ?? 0) + 1)
  }
  return { categories, types }
}

/** A saved filter, or the empty one: anything malformed is dropped. */
export function parseViewFilter(v: unknown): ViewFilter {
  if (!v || typeof v !== 'object') return EMPTY_VIEW_FILTER
  const r = v as Record<string, unknown>
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [])
  const bound = (x: unknown) => (Array.isArray(x) && x.length === 3 ? x.map((c) => (typeof c === 'number' && Number.isFinite(c) ? c : null)) : [null, null, null])
  const box = r.box && typeof r.box === 'object' ? { min: bound((r.box as SectionBox).min), max: bound((r.box as SectionBox).max) } : null
  return {
    hiddenCategories: strings(r.hiddenCategories).filter((c): c is ViewCategory => (VIEW_CATEGORIES as readonly string[]).includes(c)),
    hiddenTypes: strings(r.hiddenTypes),
    stories: Array.isArray(r.stories) ? r.stories.filter((s): s is number => Number.isInteger(s)) : null,
    box: boxActive(box) ? box : null,
  }
}
