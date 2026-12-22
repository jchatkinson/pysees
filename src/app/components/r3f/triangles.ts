import { ShapeUtils, Vector2 } from 'three'
import { canonicalNormal, newell, planeAxes, unit, type V3 } from '@/app/lib/areas'
import { isClosed, type SceneIndex } from './sceneIndex'

/** Triangles (node rows) of one closed element: a fan for the convex shells, walls and diaphragms; a floor (concave, in plan) or an
 * area (concave, any plane, with openings) triangulated in its own plane. */
export function elementTriangles(index: SceneIndex, e: number): number[] {
  const rows = index.elementNodes[e], kind = index.elementKind[e], out: number[] = []
  if (kind === 'floor' || kind === 'area') {
    const loops = index.areaLoops.get(e) ?? [rows], c = index.nodeCoords
    const at = (r: number): V3 => [c[r * 3], c[r * 3 + 1], c[r * 3 + 2]]
    const n = unit(newell(loops[0].map(at))), { u, v } = planeAxes(canonicalNormal(n))
    const flat = (r: number) => { const p = at(r); return new Vector2(p[0] * u[0] + p[1] * u[1] + p[2] * u[2], p[0] * v[0] + p[1] * v[1] + p[2] * v[2]) }
    const all = loops.flat()
    for (const [i, j, k] of ShapeUtils.triangulateShape(loops[0].map(flat), loops.slice(1).map((l) => l.map(flat)))) out.push(all[i], all[j], all[k])
    return out
  }
  for (let k = 1; k + 1 < rows.length; k++) out.push(rows[0], rows[k], rows[k + 1])
  return out
}

/** Triangles of every closed element's polygon, over the shared node rows; `owner[t]` is the index-element row of triangle `t`. Area objects
 * come last, from `triangles[contoured]` on: with results they are floors without shells, which have no contour values of their own (their
 * corners share the walls'). */
export function triangulate(index: SceneIndex): { triangles: number[]; owner: number[]; contoured: number } {
  const triangles: number[] = []
  const owner: number[] = []
  const add = (areas: boolean) => index.elementNodes.forEach((_, e) => {
    if (!isClosed(index.elementKind[e]) || (index.elementKind[e] === 'area') !== areas) return
    const t = elementTriangles(index, e)
    for (const v of t) triangles.push(v)
    for (let k = 0; k < t.length; k += 3) owner.push(e)
  })
  add(false)
  const contoured = triangles.length
  add(true)
  return { triangles, owner, contoured }
}
