import type { ElementEntity, LoadAssignment, Model, NodeEntity } from '@/app/types/model'
import type { MeshProblem } from '@/app/lib/autoMesh'
import { lineLoadIntegral } from '@/app/lib/etabs/tributary'

type V3 = [number, number, number]

const cache = new WeakMap<Model, { model: Model; problems: MeshProblem[] }>()

interface AtNode { n: number; c: number[] }

/** A line load along a → b (`w` as [distance, force per length], zero outside) on the nodes of `pts` lying on it: shared by linear shape
 * functions between neighbours, wholly to the end nodes beyond them. Empty when no node is on the segment. */
export function nodalOnSegment(a: V3, b: V3, w: [number, number][], pts: Iterable<AtNode>): [number, number][] {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d)
  if (!(L > 0)) return []
  const tol = 1e-6 * Math.max(L, 1)
  const on: { n: number; s: number }[] = []
  for (const { n, c } of pts) {
    const r: V3 = [c[0] - a[0], c[1] - a[1], (c[2] ?? 0) - a[2]]
    const s = (r[0] * d[0] + r[1] * d[1] + r[2] * d[2]) / L
    if (s < -tol || s > L + tol) continue
    const off = Math.hypot(r[0] - (s * d[0]) / L, r[1] - (s * d[1]) / L, r[2] - (s * d[2]) / L)
    if (off <= tol) on.push({ n, s: Math.min(L, Math.max(0, s)) })
  }
  on.sort((x, y) => x.s - y.s)
  const nodes = on.filter((q, i) => i === 0 || q.s - on[i - 1].s > tol)
  if (!nodes.length) return []
  const f = new Map<number, number>()
  const add = (n: number, v: number) => f.set(n, (f.get(n) ?? 0) + v)
  add(nodes[0].n, lineLoadIntegral(w, -Infinity, nodes[0].s))
  add(nodes[nodes.length - 1].n, lineLoadIntegral(w, nodes[nodes.length - 1].s, Infinity))
  for (let i = 0; i + 1 < nodes.length; i++) {
    const s0 = nodes[i].s, s1 = nodes[i + 1].s, h = s1 - s0
    add(nodes[i].n, lineLoadIntegral(w, s0, s1, (s) => (s1 - s) / h))
    add(nodes[i + 1].n, lineLoadIntegral(w, s0, s1, (s) => (s - s0) / h))
  }
  return [...f].filter(([, v]) => v)
}

/**
 * Line loads (`lineLoad`: a straight segment `from` → `to`, force per length `w` as [distance, value] pairs, piecewise linear and zero
 * outside, along the unit global direction `dir`) as nodal loads on the analysis model's nodes lying on the segment (nodes of elements:
 * wall mesh nodes along an edge, member piece ends). Between two neighbouring nodes the load is shared by linear shape functions; load
 * before the first or past the last node goes to that node. The resolved loads ride on the child as `args.nodal: [[node, fx, fy, fz, 0,
 * 0, 0], …]`. A segment with no node on it keeps no load (warned). Cached per model.
 */
export function withLineLoads(model: Model): { model: Model; problems: MeshProblem[] } {
  const hit = cache.get(model)
  if (hit) return hit
  if (![...model.patterns.values()].some((p) => p.children.some((c) => c.kind === 'lineLoad'))) { const out = { model, problems: [] }; cache.set(model, out); return out }
  const used = new Set<number>()
  for (const e of model.elements.values()) for (const n of e.nodes) used.add(n)
  const pts: AtNode[] = [...used].map((n) => ({ n, c: model.nodes.get(n)?.coords })).filter((q): q is AtNode => !!q.c)
  let missed = 0
  const patterns = new Map(model.patterns)
  for (const [id, p] of model.patterns) {
    if (!p.children.some((c) => c.kind === 'lineLoad')) continue
    patterns.set(id, { ...p, children: p.children.map((c): LoadAssignment => (c.kind === 'lineLoad' ? { ...c, args: { ...c.args, nodal: resolve(c.args) } } : c)) })
  }
  function resolve(args: Record<string, unknown>): number[][] {
    const dir = (args.dir as V3) ?? [0, 0, -1], out = nodalOnSegment(args.from as V3, args.to as V3, (args.w as [number, number][]) ?? [], pts)
    if (!out.length) missed++
    return out.map(([n, v]) => [n, v * dir[0], v * dir[1], v * dir[2], 0, 0, 0])
  }
  const problems: MeshProblem[] = missed ? [{ severity: 'warning', message: `${missed} line load${missed > 1 ? 's have' : ' has'} no node along ${missed > 1 ? 'their' : 'its'} segment; ${missed > 1 ? 'they add' : 'it adds'} no load.` }] : []
  const out = { model: { ...model, patterns }, problems }
  cache.set(model, out)
  return out
}

/** A line load's loaded part: its ends along the segment, the smallest and largest force per length on it, the mean, and the total. */
export function lineLoadExtent(args: Record<string, unknown>): { a: V3; b: V3; min: number; max: number; mean: number; total: number; dir: V3 } | null {
  const from = args.from as V3, to = args.to as V3, w = (args.w as [number, number][]) ?? []
  const L = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])
  if (!(L > 0) || w.length < 2) return null
  const s0 = w[0][0], s1 = w[w.length - 1][0]
  if (!(s1 > s0)) return null
  const at = (s: number) => from.map((c, k) => c + ((to[k] - c) * s) / L) as V3
  const total = lineLoadIntegral(w, -Infinity, Infinity)
  let min = Infinity, max = -Infinity
  for (const [, q] of w) { min = Math.min(min, q); max = Math.max(max, q) }
  return { a: at(s0), b: at(s1), min, max, mean: total / (s1 - s0), total, dir: (args.dir as V3) ?? [0, 0, -1] }
}

/** Whether a line load lies on an element: along a member, or along an edge of an area (a wall's top or bottom). */
export function lineLoadOn(args: Record<string, unknown>, e: ElementEntity, nodes: ReadonlyMap<number, NodeEntity>): boolean {
  const from = args.from as V3, to = args.to as V3
  const tol = 1e-6 * Math.max(1, Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]))
  const same = (n: number, p: V3) => { const c = nodes.get(n)?.coords; return !!c && Math.hypot(c[0] - p[0], c[1] - p[1], (c[2] ?? 0) - p[2]) <= tol }
  return e.nodes.some((n, k) => {
    const m = e.nodes[(k + 1) % e.nodes.length]
    return (same(n, from) && same(m, to)) || (same(n, to) && same(m, from))
  })
}

/** The nodal loads a resolved `lineLoad` or `diaphragmLoad`, or an element load on "diaphragm and mass only" floors, carries (`args.nodal`), as `[node, ...6 components]`. */
export function resolvedNodal(c: LoadAssignment): number[][] {
  if (c.kind !== 'lineLoad' && c.kind !== 'diaphragmLoad' && c.kind !== 'eleLoad') return []
  return Array.isArray(c.args.nodal) ? (c.args.nodal as number[][]) : []
}
