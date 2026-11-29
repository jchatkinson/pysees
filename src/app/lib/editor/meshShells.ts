import type { ElementEntity, Model } from '@/app/types/model'
import { isShell } from '@/app/lib/commands/tables'
import { DrawBatch, coordsOf, mergeTolerance, type P3 } from './draw'
import { remapEleLoads } from './edit'

export interface MeshOptions {
  /** `divide`: each shell into `n` × `n`; `size`: edges divided so no element side exceeds `size`. */
  mode: 'divide' | 'size'
  n: number
  size: number
  /** `quad`: ShellMITC4; `tri`: ShellDKGT, each quad split along its shorter diagonal. */
  shape: 'quad' | 'tri'
  /** Put a node wherever another element meets the shell (nodes on it, members crossing or lying in it) and split those members there. */
  connect: boolean
}

export interface MeshResult { model: Model; elements: number[]; meshed: number; splitMembers: number; hanging: number }

type V = P3
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V, b: V, k = 1): V => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: V) => Math.hypot(a[0], a[1], a[2])
const lerp = (a: V, b: V, t: number): V => add(a, sub(b, a), t)
const clean = (v: number) => Number(v.toPrecision(12))
const EPS = 1e-9

/** A quad patch to mesh: corners c0..c3 (bilinear in u along c0→c1, v along c0→c3), its breakpoints in u and v and divisions per interval. */
interface Patch { c: V[]; source: number; type: ElementEntity; st: [number[], number[]]; counts: [number[], number[]] }
const bilinear = (c: V[], u: number, v: number): V => [0, 1, 2].map((k) => (1 - u) * (1 - v) * c[0][k] + u * (1 - v) * c[1][k] + u * v * c[2][k] + (1 - u) * v * c[3][k]) as V
/** Edge k of a patch: its endpoints at parameter 0 and 1, and the direction (0 = u, 1 = v) it runs in. */
const EDGES: [number, number, 0 | 1][] = [[0, 1, 0], [1, 2, 1], [3, 2, 0], [0, 3, 1]]

/** (u, v) of `q` on a patch, by Gauss–Newton on the bilinear map; null when it is off the surface (beyond `tol`) or outside. */
function inverse(c: V[], q: V, tol: number): [number, number] | null {
  let u = 0.5, v = 0.5
  for (let it = 0; it < 30; it++) {
    const r = sub(bilinear(c, u, v), q)
    const pu = add(sub(c[1], c[0]), sub(add(c[2], c[0]), add(c[1], c[3])), v), pv = add(sub(c[3], c[0]), sub(add(c[2], c[0]), add(c[1], c[3])), u)
    const a = dot(pu, pu), b = dot(pu, pv), d = dot(pv, pv), det = a * d - b * b
    if (!(Math.abs(det) > 0)) return null
    const gu = dot(pu, r), gv = dot(pv, r)
    const du = (d * gu - b * gv) / det, dv = (a * gv - b * gu) / det
    u -= du; v -= dv
    if (Math.abs(du) + Math.abs(dv) < 1e-14) break
  }
  if (len(sub(bilinear(c, u, v), q)) > tol || u < -EPS || u > 1 + EPS || v < -EPS || v > 1 + EPS) return null
  return [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))]
}

/** Closest points of segments p0p1 and q0q1 (parameters clamped), for crossing an in-plane member with a patch edge. */
function segSeg(p0: V, p1: V, q0: V, q1: V): { s: number; t: number; d: number } {
  const d1 = sub(p1, p0), d2 = sub(q1, q0), r = sub(p0, q0)
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2), den = a * e - b * b
  let s = den > EPS * a * e ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0
  let t = (b * s + f) / e
  if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)) } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)) }
  return { s, t, d: len(sub(add(p0, d1, s), add(q0, d2, t))) }
}

const insert = (xs: number[], x: number) => {
  if (x <= EPS || x >= 1 - EPS || xs.some((y) => Math.abs(y - x) <= EPS)) return false
  xs.push(x); xs.sort((p, q) => p - q)
  return true
}

/**
 * Re-mesh the selected shells. Each quad is a bilinear patch; a triangle is first split into three quads (corner, edge midpoints, centroid).
 * Divisions are structured: breakpoints (the uniform divisions, or with `connect` the parameters of every point where another element meets
 * the shell) run as full lines across a patch and carry over to patches sharing an edge with it (also part of an edge), so neighbouring meshed
 * shells share their nodes. In `size` mode each interval is then divided so no side exceeds the size, with the larger count across shared edges.
 * New elements keep the source's args (section); the first keeps its id; element loads move to the parts. With `connect`, two-node members
 * meeting a new node are split there. `hanging` counts new nodes lying inside an edge of a shell that doesn't use them (unselected neighbours).
 */
export function meshShells(model: Model, elementIds: number[], opt: MeshOptions): MeshResult {
  const tol = mergeTolerance(model) * 10
  const at = (id: number) => coordsOf(model.nodes.get(id)!)
  const sources = elementIds.map((id) => model.elements.get(id)).filter((e): e is ElementEntity => !!e && isShell(e.eleType) && e.nodes.every((n) => model.nodes.has(n)))
  if (!sources.length) return { model, elements: [], meshed: 0, splitMembers: 0, hanging: 0 }
  const n = Math.max(1, Math.round(opt.n))

  const patches: Patch[] = []
  for (const e of sources) {
    const p = e.nodes.map(at)
    const quads: V[][] = p.length === 4 ? [p] : (() => {
      const g = add(add(p[0], p[1], 1), p[2], 1).map((x) => x / 3) as V
      const m01 = lerp(p[0], p[1], 0.5), m12 = lerp(p[1], p[2], 0.5), m20 = lerp(p[2], p[0], 0.5)
      return [[p[0], m01, g, m20], [p[1], m12, g, m01], [p[2], m20, g, m12]]
    })()
    // A triangle's sub-quads cover half an edge: n/2 each keeps n per edge when n is even.
    const k = p.length === 4 ? n : n % 2 === 0 ? n / 2 : n
    for (const c of quads) {
      const uni = opt.mode === 'divide' ? Array.from({ length: k + 1 }, (_, i) => i / k) : [0, 1]
      patches.push({ c, source: e.id, type: e, st: [[...uni], [...uni]], counts: [[], []] })
    }
  }

  // Points where other elements meet a patch become breakpoints.
  const selected = new Set(sources.map((e) => e.id))
  const members = [...model.elements.values()].filter((e) => !selected.has(e.id) && e.nodes.length === 2 && e.nodes.every((id) => model.nodes.has(id)) && len(sub(at(e.nodes[1]), at(e.nodes[0]))) > tol)
  if (opt.connect) {
    for (const P of patches) {
      const lo = [0, 1, 2].map((k) => Math.min(...P.c.map((q) => q[k])) - tol), hi = [0, 1, 2].map((k) => Math.max(...P.c.map((q) => q[k])) + tol)
      const inBox = (q: V) => q.every((x, k) => x >= lo[k] && x <= hi[k])
      const force = (q: V) => { const uv = inBox(q) ? inverse(P.c, q, tol) : null; if (uv) { insert(P.st[0], uv[0]); insert(P.st[1], uv[1]) } }
      for (const node of model.nodes.values()) force(coordsOf(node))
      const g = P.c.reduce<V>((s, q) => add(s, q, 0.25), [0, 0, 0])
      const nrm = cross(sub(P.c[2], P.c[0]), sub(P.c[3], P.c[1])), nl = len(nrm)
      if (!(nl > 0)) continue
      const N = nrm.map((x) => x / nl) as V
      for (const m of members) {
        const a = at(m.nodes[0]), b = at(m.nodes[1])
        if (!b.every((x, k) => Math.min(x, a[k]) <= hi[k] && Math.max(x, a[k]) >= lo[k])) continue
        const da = dot(sub(a, g), N), db = dot(sub(b, g), N)
        if (Math.abs(da) <= tol && Math.abs(db) <= tol) {
          // In the shell's plane: where it crosses the patch's edges (its ends inside were forced as nodes).
          for (const [i, j] of EDGES) { const x = segSeg(a, b, P.c[i], P.c[j]); if (x.d <= tol) force(lerp(a, b, x.s)) }
        } else if ((da > tol && db < -tol) || (da < -tol && db > tol)) force(lerp(a, b, da / (da - db)))
      }
    }
  }

  // Edges shared (wholly or partly) between patches: B's parameter = (A's − t0) / (t1 − t0) over the overlap [lo, hi] of A.
  type Link = { a: number; ea: number; b: number; eb: number; t0: number; t1: number; lo: number; hi: number }
  const links: Link[] = []
  const edge = (P: Patch, k: number) => [P.c[EDGES[k][0]], P.c[EDGES[k][1]]] as const
  for (let a = 0; a < patches.length; a++) for (let b = 0; b < patches.length; b++) {
    if (a === b) continue
    for (let ea = 0; ea < 4; ea++) for (let eb = 0; eb < 4; eb++) {
      const [p0, p1] = edge(patches[a], ea), [q0, q1] = edge(patches[b], eb)
      const d = sub(p1, p0), L2 = dot(d, d)
      if (!(L2 > 0)) continue
      const t = (q: V) => dot(sub(q, p0), d) / L2
      const t0 = t(q0), t1 = t(q1)
      if (len(sub(lerp(p0, p1, t0), q0)) > tol || len(sub(lerp(p0, p1, t1), q1)) > tol) continue
      const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1))
      if (hi - lo > 1e-6) links.push({ a, ea, b, eb, t0, t1, lo, hi })
    }
  }
  const mapT = (l: Link, s: number) => (s - l.t0) / (l.t1 - l.t0)
  const inside = (l: Link, s: number) => s >= l.lo - EPS && s <= l.hi + EPS
  for (let it = 0, changed = true; changed && it < 200; it++) {
    changed = false
    for (const l of links) for (const s of patches[l.a].st[EDGES[l.ea][2]]) if (inside(l, s) && insert(patches[l.b].st[EDGES[l.eb][2]], mapT(l, s))) changed = true
  }

  // Divisions per interval, then the larger count across every shared interval.
  for (const P of patches) for (const d of [0, 1] as const) {
    const L = Math.max(...EDGES.filter((e) => e[2] === d).map(([i, j]) => len(sub(P.c[j], P.c[i]))))
    P.counts[d] = P.st[d].slice(1).map((x, i) => (opt.mode === 'size' && opt.size > 0 ? Math.max(1, Math.ceil(((x - P.st[d][i]) * L) / opt.size - 1e-6)) : 1))
  }
  for (let it = 0, changed = true; changed && it < 200; it++) {
    changed = false
    for (const l of links) {
      const A = patches[l.a], B = patches[l.b], da = EDGES[l.ea][2], db = EDGES[l.eb][2]
      A.st[da].slice(1).forEach((x1, i) => {
        const x0 = A.st[da][i]
        if (!inside(l, x0) || !inside(l, x1)) return
        const y0 = mapT(l, x0), y1 = mapT(l, x1)
        const j = B.st[db].findIndex((y, k) => k + 1 < B.st[db].length && Math.abs(y - Math.min(y0, y1)) <= 1e-7 && Math.abs(B.st[db][k + 1] - Math.max(y0, y1)) <= 1e-7)
        if (j < 0) return
        const c = Math.max(A.counts[da][i], B.counts[db][j])
        if (A.counts[da][i] !== c || B.counts[db][j] !== c) { A.counts[da][i] = B.counts[db][j] = c; changed = true }
      })
    }
  }

  // Build the elements.
  const b = new DrawBatch(model)
  const firstOf = new Map<number, boolean>()
  const parts = new Map<number, number[]>()
  const newNodes = new Set<number>()
  const put = (src: ElementEntity, eleType: string, pts: V[]) => {
    const ids = pts.map((q) => { const id = b.node(q.map(clean) as V); newNodes.add(id); return id })
    if (new Set(ids).size !== ids.length) return
    const id = firstOf.has(src.id) ? b.model.nextIds.element : src.id
    firstOf.set(src.id, true)
    b.writeRaw({ kind: 'element', entity: { id, eleType, nodes: ids, args: { ...src.args } } })
    parts.set(src.id, [...(parts.get(src.id) ?? []), id])
  }
  for (const P of patches) {
    const fine = ([0, 1] as const).map((d) => [0, ...P.st[d].slice(1).flatMap((x, i) => Array.from({ length: P.counts[d][i] }, (_, k) => P.st[d][i] + ((x - P.st[d][i]) * (k + 1)) / P.counts[d][i]))])
    for (let i = 0; i + 1 < fine[0].length; i++) for (let j = 0; j + 1 < fine[1].length; j++) {
      const [u0, u1, v0, v1] = [fine[0][i], fine[0][i + 1], fine[1][j], fine[1][j + 1]]
      const q = [bilinear(P.c, u0, v0), bilinear(P.c, u1, v0), bilinear(P.c, u1, v1), bilinear(P.c, u0, v1)]
      if (opt.shape === 'quad') put(P.type, 'ShellMITC4', q)
      else if (len(sub(q[2], q[0])) <= len(sub(q[3], q[1]))) { put(P.type, 'ShellDKGT', [q[0], q[1], q[2]]); put(P.type, 'ShellDKGT', [q[0], q[2], q[3]]) }
      else { put(P.type, 'ShellDKGT', [q[0], q[1], q[3]]); put(P.type, 'ShellDKGT', [q[1], q[2], q[3]]) }
    }
  }
  let m = b.model
  for (const [src, ids] of parts) m = remapEleLoads(m, src, ids)

  // Split members at the new nodes on them.
  let splitMembers = 0
  if (opt.connect) {
    const pts = [...newNodes].map((id) => ({ id, p: coordsOf(m.nodes.get(id)!) }))
    for (const e of members) {
      const cur = m.elements.get(e.id)
      if (!cur) continue
      const a = coordsOf(m.nodes.get(cur.nodes[0])!), z = coordsOf(m.nodes.get(cur.nodes[1])!), d = sub(z, a), L2 = dot(d, d)
      const on = pts.filter(({ id, p }) => {
        if (id === cur.nodes[0] || id === cur.nodes[1]) return false
        const t = dot(sub(p, a), d) / L2
        return t > EPS && t < 1 - EPS && len(sub(lerp(a, z, t), p)) <= tol
      }).map((x) => ({ ...x, t: dot(sub(x.p, a), d) / L2 })).sort((x, y) => x.t - y.t)
      if (!on.length) continue
      const chain = [cur.nodes[0], ...on.map((x) => x.id), cur.nodes[1]]
      const bb = new DrawBatch(m), ids: number[] = []
      for (let k = 0; k + 1 < chain.length; k++) {
        const id = k === 0 ? cur.id : bb.model.nextIds.element
        bb.writeRaw({ kind: 'element', entity: { ...cur, id, nodes: [chain[k], chain[k + 1]], args: { ...cur.args } } })
        ids.push(id)
      }
      m = remapEleLoads(bb.model, cur.id, ids)
      splitMembers++
    }
  }

  // New nodes inside an edge of a shell that doesn't use them.
  const hangingSet = new Set<number>()
  const newPts = [...newNodes].map((id) => ({ id, p: coordsOf(m.nodes.get(id)!) }))
  const made = new Set([...parts.values()].flat())
  for (const s of m.elements.values()) {
    if (!isShell(s.eleType) || made.has(s.id) || !s.nodes.some((id) => newNodes.has(id))) continue
    const c = s.nodes.map((id) => coordsOf(m.nodes.get(id)!))
    for (let k = 0; k < c.length; k++) {
      const p0 = c[k], p1 = c[(k + 1) % c.length], d = sub(p1, p0), L2 = dot(d, d)
      for (const { id, p } of newPts) {
        if (s.nodes.includes(id)) continue
        const t = dot(sub(p, p0), d) / L2
        if (t > 1e-6 && t < 1 - 1e-6 && len(sub(lerp(p0, p1, t), p)) <= tol) hangingSet.add(id)
      }
    }
  }
  return { model: m, elements: [...parts.values()].flat(), meshed: sources.length, splitMembers, hanging: hangingSet.size }
}
