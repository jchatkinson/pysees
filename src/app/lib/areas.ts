import type { ElementEntity, Model } from '@/app/types/model'
import { mergeTolerance } from '@/app/lib/editor/draw'

/**
 * Area objects (`area` elements): a planar polygon of shells meshed at compile time (`lib/autoMesh.ts`), never stored as shells.
 * `nodes` is the outline (its winding gives the shells' local z by the right-hand rule) followed by each opening's loop; `openings`
 * holds the openings' node counts, so every edit that maps an element's nodes (move, copy, mirror, merge) carries them.
 * `meshSize` is the largest side the mesher leaves; `meshAngle` (degrees) turns the mesh lines about the normal; `shellType` 'quad'
 * makes ShellMITC4 quads where it can (triangles where a piece has three corners), 'tri' only triangles. Triangles are `triElement`:
 * ASDShellT3 (shear-deformable like MITC4, right for thin and thick plates; the default, also when unset) or ShellDKGT (Kirchhoff, thin
 * plates only).
 */
/** `meshMethod` (Carapace's `meshAreas`): `grid` lines along the plane's axes (quads where they fit), `free` triangles in any direction, `auto`
 * grid where every edge, member and meeting line is aligned, else free. Absent is `grid` (areas made before it existed). */
export type MeshMethod = 'grid' | 'free' | 'auto'
/** The element of a meshed triangle; unset is ASDShellT3. */
export type TriElement = 'ASDShellT3' | 'ShellDKGT'
export const triElementOf = (a: { triElement?: TriElement }): TriElement => a.triElement ?? 'ASDShellT3'
/** `edgeSupports`: outline edge k (outline node k to the next) fixed in `dofs` (1-based) at every mesh node along it, applied when the area
 * is meshed (the corners alone are model nodes). */
export interface EdgeSupport { edge: number; dofs: number[] }
/** `diaphragmOnly`: a level floor with no shells (ETABS' "for diaphragm and mass only"): a rigid diaphragm over what it rests on, its loads
 * carried to the walls and members one way along `spanAngle` (degrees from global X in plan), or with `twoWay` each bit to the nearest one
 * (`lib/diaphragmFloors.ts`); `meshSize` is then
 * the length those members are divided to. `diaphragm` names the rigid diaphragm; floors of one name at one level share it. */
export interface AreaArgs { secTag: number; meshSize: number; shellType?: 'quad' | 'tri'; meshAngle?: number; meshMethod?: MeshMethod; triElement?: TriElement; openings?: number[]; label?: string; edgeSupports?: EdgeSupport[]; diaphragmOnly?: boolean; twoWay?: boolean; spanAngle?: number; diaphragm?: string }

/** What the area tool draws. */
export interface AreaTemplate { secTag: number; meshSize: number; shellType: 'quad' | 'tri' }

export type V3 = [number, number, number]
export type P2 = [number, number]

export const isArea = (eleType: string) => eleType === 'area'
export const isDiaphragmOnly = (e: Pick<ElementEntity, 'eleType' | 'args'>) => isArea(e.eleType) && e.args.diaphragmOnly === true
export const areaArgs = (args: Record<string, unknown>) => args as unknown as AreaArgs
/** The keys an `area` keeps for itself; the rest of its args (a spring property, ...) go to every shell meshed from it. */
export const AREA_ONLY_KEYS = ['meshSize', 'shellType', 'meshAngle', 'meshMethod', 'triElement', 'openings', 'label', 'edgeSupports', 'diaphragmOnly', 'twoWay', 'spanAngle'] as const

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2])
export const unit = (a: V3): V3 => scale(a, 1 / (len(a) || 1))
export const v3 = (c: number[]): V3 => [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]

/** Newell's normal of a polygon: its direction follows the winding, its length is twice the area. */
export function newell(pts: V3[]): V3 {
  const n: V3 = [0, 0, 0]
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1])
  }
  return n
}

/** A unit normal flipped so its largest component is positive: coplanar polygons of either winding share it. */
export function canonicalNormal(n: V3): V3 {
  const k = [0, 1, 2].reduce((best, i) => (Math.abs(n[i]) > Math.abs(n[best]) + 1e-12 ? i : best), 0)
  return n[k] < 0 ? scale(n, -1) : n
}

/**
 * In-plane axes for a plane of unit normal `n`, with u × v = n: a level plane takes global X and Y, any other plane a horizontal u and
 * an upward v (along a wall and up it). `angle` (degrees) turns them about `n`.
 */
export function planeAxes(n: V3, angle = 0): { u: V3; v: V3 } {
  let u0: V3
  if (Math.abs(n[2]) > 1 - 1e-9) u0 = [1, 0, 0]
  else { const v0 = unit(sub([0, 0, 1], scale(n, n[2]))); u0 = cross(v0, n) }
  const v0 = cross(n, u0), r = (angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r)
  const u = add(scale(u0, c), scale(v0, s))
  return { u, v: cross(n, u) }
}

/** A wall drawn as a line from `a` to `b` in a plan: the vertical outline between elevations `z0` (foot) and `z1` (top), its local z to the right of a → b. */
export function wallOutline(a: V3, b: V3, z0: number, z1: number): V3[] {
  return [[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]]
}

/** An area's node loops: the outline, then each opening (an opening count that doesn't fit is ignored). */
export function areaLoops(e: Pick<ElementEntity, 'nodes' | 'args'>): number[][] {
  const counts = (areaArgs(e.args).openings ?? []).filter((n) => Number.isInteger(n) && n >= 3)
  const holes = counts.reduce((s, n) => s + n, 0)
  if (e.nodes.length - holes < 3) return [e.nodes]
  const loops = [e.nodes.slice(0, e.nodes.length - holes)]
  let at = loops[0].length
  for (const n of counts) { loops.push(e.nodes.slice(at, at + n)); at += n }
  return loops
}

/** An area's outline and openings as points, or null when a node is missing. */
export function areaPolygon(model: Pick<Model, 'nodes'>, e: ElementEntity): { outline: V3[]; openings: V3[][] } | null {
  const at = (id: number) => model.nodes.get(id)?.coords
  const [outline, ...holes] = areaLoops(e).map((l) => l.map(at))
  if (outline.length < 3 || outline.some((c) => !c) || holes.some((h) => h.some((c) => !c))) return null
  return { outline: outline.map((c) => v3(c!)), openings: holes.map((loop) => loop.map((c) => v3(c!))) }
}

/** A level area in plan, with its elevation and which way its outline's normal points (1 up, -1 down). */
export interface LevelPolygon { outline: P2[]; openings: P2[][]; z: number; normal: 1 | -1 }

/** A level area's plan polygon, or null when it isn't level, has no area or misses a node. */
export function levelPolygon(model: Pick<Model, 'nodes'>, e: ElementEntity, tol: number): LevelPolygon | null {
  const p = areaPolygon(model, e)
  if (!p || p.outline.some((c) => Math.abs(c[2] - p.outline[0][2]) > tol)) return null
  const n = newell(p.outline)[2], flat = (l: V3[]) => l.map((c): P2 => [c[0], c[1]])
  return n ? { outline: flat(p.outline), openings: p.openings.map(flat), z: p.outline[0][2], normal: n > 0 ? 1 : -1 } : null
}

/** The polygon's area (outline less openings). */
export function areaOf(model: Pick<Model, 'nodes'>, e: ElementEntity): number {
  const p = areaPolygon(model, e)
  if (!p) return 0
  return len(newell(p.outline)) / 2 - p.openings.reduce((s, h) => s + len(newell(h)) / 2, 0)
}

/** Whether `q` is inside the polygon or within `tol` of its boundary. */
export function inPolygon(q: P2, poly: P2[], tol: number): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i]
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2)) : 0
    if (Math.hypot(a[0] + t * dx - q[0], a[1] + t * dy - q[1]) <= tol) return true
    if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < a[0] + ((q[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside
  }
  return inside
}

/** Why `pts` can't be an opening of area `e` (off its plane, outside its outline, inside another opening), or null. */
export function openingProblem(model: Model, e: ElementEntity, pts: number[][]): string | null {
  const poly = areaPolygon(model, e)
  if (!poly) return 'The area has a missing node.'
  const n = canonicalNormal(unit(newell(poly.outline))), { u, v } = planeAxes(n), o = poly.outline[0], tol = mergeTolerance(model) * 10
  const flat = (x: number[]): P2 => { const r = sub(v3(x), o); return [dot(r, u), dot(r, v)] }
  const outline = poly.outline.map(flat), holes = poly.openings.map((h) => h.map(flat))
  for (const q of pts) {
    if (Math.abs(dot(sub(v3(q), o), n)) > tol) return "The opening must lie in the area's plane."
    if (!inPolygon(flat(q), outline, tol)) return 'The opening must lie inside the area.'
    if (holes.some((h) => inPolygon(flat(q), h, -tol))) return 'The opening overlaps another opening.'
  }
  return null
}

/** The first area (by id) that can take `pts` as an opening. */
export function areaContaining(model: Model, pts: number[][]): number | null {
  for (const e of [...model.elements.values()].filter((x) => isArea(x.eleType)).sort((a, b) => a.id - b.id)) if (!openingProblem(model, e, pts)) return e.id
  return null
}
