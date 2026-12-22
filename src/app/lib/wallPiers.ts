import type { Model } from '@/app/types/model'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import { add, areaLoops, cross, dot, isArea, len, newell, scale, sub, unit, v3, type V3 } from '@/app/lib/areas'
import { meshOwner } from '@/app/lib/autoMesh'

/** A wall's integrated forces, in this order at its bottom and then its top. */
export const PIER_FORCES = ['P', 'V2', 'V3', 'T', 'M2', 'M3'] as const
export const PIER_VALUES = 2 * PIER_FORCES.length

/** One edge of a wall: its centroid (where moments are taken) and the mesh's shell corners on it. */
export interface PierEdge { z: number; point: V3; corners: { element: number; corner: number; node: number; at: V3 }[] }
export interface WallPier {
  key: string
  name: string
  /** The authored areas acting together. */
  areas: number[]
  bottom: PierEdge
  top: PierEdge
  /** Local axes: 1 up, 2 along the wall (its longest direction in plan, toward +X, or +Y), 3 = 1 × 2. */
  axes: [V3, V3, V3]
}

const caches = new WeakMap<Model, { analysis: Model; piers: WallPier[] }>()

/**
 * The model's walls as piers: vertical `area` objects with a level bottom and top edge. Areas with the same label between the same
 * elevations act as one (an ETABS pier label, a core's panels); one without a label is a wall of its own. `analysis` is the authored model's
 * analysis model, whose shells (`meshOf`) carry the forces.
 */
export function wallPiers(authored: Model, analysis: Model): WallPier[] {
  const hit = caches.get(authored)
  if (hit?.analysis === analysis) return hit.piers
  const piers = authored.config?.ndm === 3 ? find(authored, analysis) : []
  caches.set(authored, { analysis, piers })
  return piers
}

function find(authored: Model, analysis: Model): WallPier[] {
  const groups = new Map<string, { name: string; areas: number[]; lo: number; hi: number; dirs: V3[] }>()
  for (const e of authored.elements.values()) {
    if (!isArea(e.eleType)) continue
    const pts = areaLoops(e)[0].map((n) => v3(authored.nodes.get(n)?.coords ?? []))
    const n = unit(newell(pts))
    if (pts.length < 3 || Math.abs(n[2]) > 1e-6) continue
    const z = pts.map((p) => p[2]), lo = Math.min(...z), hi = Math.max(...z)
    const label = typeof e.args.label === 'string' && e.args.label ? e.args.label : null
    const key = `${label ?? `#${e.id}`}|${lo.toPrecision(7)}|${hi.toPrecision(7)}`
    const g = groups.get(key) ?? { name: label ?? `Wall ${e.id}`, areas: [], lo, hi, dirs: [] }
    // Its length in plan, as a vector along the wall.
    const along = cross([0, 0, 1], n), s = pts.map((p) => dot(p, along))
    g.areas.push(e.id); g.dirs.push(scale(along, Math.max(...s) - Math.min(...s)))
    groups.set(key, g)
  }
  const owner = new Map([...groups].flatMap(([key, g]) => g.areas.map((id) => [id, key] as const)))
  const shells = new Map<string, { id: number; nodes: number[]; h: number }[]>()
  for (const e of analysis.elements.values()) {
    const key = owner.get(meshOwner(e))
    if (key === undefined || e.nodes.length < 3) continue
    const h = Number(analysis.sections.get(Number(e.args.secTag))?.args.h) || 1
    shells.set(key, [...(shells.get(key) ?? []), { id: e.id, nodes: e.nodes, h }])
  }
  const edge = (key: string, z: number, tol: number): PierEdge | null => {
    const corners: PierEdge['corners'] = []
    let point: V3 = [0, 0, 0], weight = 0
    for (const s of shells.get(key) ?? []) {
      const at = s.nodes.map((n) => v3(analysis.nodes.get(n)!.coords)), on = at.map((p) => Math.abs(p[2] - z) <= tol)
      s.nodes.forEach((node, k) => {
        if (on[k]) corners.push({ element: s.id, corner: k + 1, node, at: at[k] })
        const j = (k + 1) % s.nodes.length
        if (!on[k] || !on[j]) return
        const w = len(sub(at[j], at[k])) * s.h
        point = add(point, scale(add(at[k], at[j]), w / 2)); weight += w
      })
    }
    return weight > 0 ? { z, point: scale(point, 1 / weight), corners } : null
  }
  const out: WallPier[] = []
  for (const [key, g] of groups) {
    const tol = 1e-6 * (g.hi - g.lo), bottom = edge(key, g.lo, tol), top = edge(key, g.hi, tol)
    if (!bottom || !top) continue
    // The direction most of the wall's length runs in; between equal ones, the one nearer X.
    const length = (u: V3) => g.dirs.reduce((s, d) => s + (len(cross(unit(d), u)) < 1e-3 ? len(d) : 0), 0)
    const dirs = g.dirs.map(unit), best = dirs.reduce((a, b) => { const d = length(b) - length(a), eq = 1e-6 * length(a); return d > eq || (d > -eq && Math.abs(b[0]) > Math.abs(a[0]) + 1e-6) ? b : a })
    const a2 = best[0] < -1e-6 || (Math.abs(best[0]) <= 1e-6 && best[1] < 0) ? scale(best, -1) : best
    out.push({ key, name: g.name, areas: g.areas, bottom, top, axes: [[0, 0, 1], a2, cross([0, 0, 1], a2)] })
  }
  return out.sort((a, b) => a.bottom.z - b.bottom.z || a.name.localeCompare(b.name, undefined, { numeric: true }))
}

/**
 * Reads the piers' forces from a result row: `PIER_VALUES` per pier (P, V2, V3, T, M2, M3 at the bottom, then at the top). Each is the
 * force the part above a horizontal section applies to the part below (P tension positive), summed from the wall's shells' nodal forces
 * along that edge, about the edge's centroid: only what the wall itself carries, not what else meets it there. It is linear in the row,
 * so a response spectrum's modes and a combination go through it before they are combined (`mapSource`): the combined row is unsigned.
 */
export function pierReader(piers: WallPier[], layout: RunLayout): (row: Float64Array) => Float64Array {
  const terms = piers.map((p) => [{ e: p.bottom, sign: -1 }, { e: p.top, sign: 1 }].map(({ e, sign }) => ({
    sign,
    corners: e.corners.flatMap(({ element, corner, at }) => {
      const col = layout.columns.force.get(element), k = col ? col.labels.indexOf(`Fx${corner}`) : -1
      return col && k >= 0 ? [{ i: col.offset + k, arm: sub(at, e.point) }] : []
    }),
  })))
  return (row) => {
    const out = new Float64Array(PIER_VALUES * piers.length)
    piers.forEach((p, n) => terms[n].forEach(({ sign, corners }, side) => {
      let f: V3 = [0, 0, 0], m: V3 = [0, 0, 0]
      for (const { i, arm } of corners) {
        const q: V3 = [row[i], row[i + 1], row[i + 2]]
        f = add(f, q); m = add(add(m, [row[i + 3], row[i + 4], row[i + 5]]), cross(arm, q))
      }
      p.axes.forEach((a, k) => { out[PIER_VALUES * n + 6 * side + k] = sign * dot(f, a); out[PIER_VALUES * n + 6 * side + 3 + k] = sign * dot(m, a) })
    }))
    return out
  }
}

/** The bottom nodes of a pier that nothing else is attached to, when all of them are supported: their reactions are the pier's. null when it doesn't stand on supports. */
export function pierSupports(piers: WallPier[], analysis: Model): (number[] | null)[] {
  const attached = new Map<number, Set<string | number>>()
  const owner = new Map(piers.flatMap((p) => p.areas.map((id) => [id, p.key] as const)))
  for (const e of analysis.elements.values()) for (const n of e.nodes) {
    let s = attached.get(n)
    if (!s) attached.set(n, (s = new Set()))
    s.add(owner.get(meshOwner(e)) ?? e.id)
  }
  return piers.map((p) => {
    const nodes = [...new Set(p.bottom.corners.map((c) => c.node))]
    return nodes.every((n) => analysis.fixes.get(n)?.dofs.length) ? nodes.filter((n) => attached.get(n)!.size === 1) : null
  })
}
