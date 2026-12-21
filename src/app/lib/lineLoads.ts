import type { LoadAssignment, Model } from '@/app/types/model'
import type { MeshProblem } from '@/app/lib/autoMesh'
import { lineLoadIntegral } from '@/app/lib/etabs/tributary'

type V3 = [number, number, number]

const cache = new WeakMap<Model, { model: Model; problems: MeshProblem[] }>()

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
  const pts = [...used].map((n) => ({ n, c: model.nodes.get(n)?.coords })).filter((q): q is { n: number; c: number[] } => !!q.c)
  let missed = 0
  const patterns = new Map(model.patterns)
  for (const [id, p] of model.patterns) {
    if (!p.children.some((c) => c.kind === 'lineLoad')) continue
    patterns.set(id, { ...p, children: p.children.map((c): LoadAssignment => (c.kind === 'lineLoad' ? { ...c, args: { ...c.args, nodal: resolve(c.args) } } : c)) })
  }
  function resolve(args: Record<string, unknown>): number[][] {
    const a = args.from as V3, b = args.to as V3, w = (args.w as [number, number][]) ?? [], dir = (args.dir as V3) ?? [0, 0, -1]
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
    if (!nodes.length) { missed++; return [] }
    const f = new Map<number, number>()
    const add = (n: number, v: number) => f.set(n, (f.get(n) ?? 0) + v)
    add(nodes[0].n, lineLoadIntegral(w, -Infinity, nodes[0].s))
    add(nodes[nodes.length - 1].n, lineLoadIntegral(w, nodes[nodes.length - 1].s, Infinity))
    for (let i = 0; i + 1 < nodes.length; i++) {
      const s0 = nodes[i].s, s1 = nodes[i + 1].s, h = s1 - s0
      add(nodes[i].n, lineLoadIntegral(w, s0, s1, (s) => (s1 - s) / h))
      add(nodes[i + 1].n, lineLoadIntegral(w, s0, s1, (s) => (s - s0) / h))
    }
    return [...f].filter(([, v]) => v).map(([n, v]) => [n, v * dir[0], v * dir[1], v * dir[2], 0, 0, 0])
  }
  const problems: MeshProblem[] = missed ? [{ severity: 'warning', message: `${missed} line load${missed > 1 ? 's have' : ' has'} no node along ${missed > 1 ? 'their' : 'its'} segment; ${missed > 1 ? 'they add' : 'it adds'} no load.` }] : []
  const out = { model: { ...model, patterns }, problems }
  cache.set(model, out)
  return out
}

/** The nodal loads a resolved `lineLoad` or `diaphragmLoad` carries (`args.nodal`), as `[node, ...6 components]`. */
export function resolvedNodal(c: LoadAssignment): number[][] {
  if (c.kind !== 'lineLoad' && c.kind !== 'diaphragmLoad') return []
  return Array.isArray(c.args.nodal) ? (c.args.nodal as number[][]) : []
}
