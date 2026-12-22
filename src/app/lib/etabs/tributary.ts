/**
 * Load distribution of a floor to the walls and members it rests on: two-way (`twoWayLineLoads`), or one-way (`tributaryLineLoads`,
 * ETABS' `ONEWAYLOADDIST`): a unit pressure over the floor runs along the span direction to the nearest support on either side, as simply
 * supported strips. Both give line loads on the supports. `docs/etabs-import-plan.md`.
 */
type V2 = [number, number]
type V3 = [number, number, number]

export interface OneWayFloor { outline: V2[]; openings: V2[][]; z: number; /** Unit plan vector of the span. */ span: V2 }
/** A support at the floor's level: a wall's edge or a member, in space. */
export interface SupportSegment { a: V3; b: V3 }
/** A line load on a support for a unit pressure: force per length at distances along a → b, piecewise linear, zero outside. */
export interface TributaryLoad { a: V3; b: V3; w: [number, number][] }

/**
 * Cuts the floor into strips across the span (`stripWidth`, by default a quarter of `meshSize` and at most 1/200 of the floor's width)
 * and, along each strip, gives the load between two supports half to each and an overhang wholly to its support. A support parallel to
 * the span takes nothing. Returns the line loads (for a unit pressure), the floor's area and the area that met no support.
 */
export function tributaryLineLoads(floor: OneWayFloor, supports: SupportSegment[], meshSize: number, stripWidth?: number): { segments: TributaryLoad[]; total: number; lost: number } {
  const [dx, dy] = floor.span
  const toTS = (p: V2 | V3): V2 => [-dy * p[0] + dx * p[1], dx * p[0] + dy * p[1]] // t across the span, s along it
  const loops = [floor.outline, ...floor.openings].map((l) => l.map(toTS))
  const ts = loops[0].map((p) => p[0])
  const t0 = Math.min(...ts), t1 = Math.max(...ts), width = t1 - t0
  const scale = Math.max(width, ...loops[0].map((p) => Math.abs(p[1])), 1)
  const eps = 1e-9 * scale
  const delta = stripWidth ?? Math.min(meshSize > 0 ? meshSize / 4 : Infinity, width / 200)
  const n = Math.max(1, Math.ceil(width / (delta || 1)))
  const strip = width / n
  const sup = supports.map((g) => {
    const a = toTS(g.a), b = toTS(g.b), L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1], g.b[2] - g.a[2])
    // Strip width measured along the support (the strip crosses it at an angle).
    const along = Math.abs(b[0] - a[0]) > eps ? (L * strip) / Math.abs(b[0] - a[0]) : Infinity
    return { g, a, b, L, along, samples: [] as [number, number][] }
  })
  let total = 0, lost = 0
  for (let k = 0; k < n; k++) {
    const t = t0 + (k + 0.5) * strip
    // The floor along this strip: even-odd pairs of crossings of the outline and openings.
    const xs: number[] = []
    for (const loop of loops) for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length]
      if ((p[0] > t) !== (q[0] > t)) xs.push(p[1] + ((t - p[0]) * (q[1] - p[1])) / (q[0] - p[0]))
    }
    xs.sort((a, b) => a - b)
    const hits: { s: number; j: number; u: number }[] = []
    sup.forEach((h, j) => {
      if (h.along === Infinity) return
      const lo = Math.min(h.a[0], h.b[0]), hi = Math.max(h.a[0], h.b[0])
      if (t < lo - eps || t > hi + eps) return
      const r = (t - h.a[0]) / (h.b[0] - h.a[0])
      hits.push({ s: h.a[1] + r * (h.b[1] - h.a[1]), j, u: r * h.L })
    })
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const s0 = xs[i], s1 = xs[i + 1]
      total += (s1 - s0) * strip
      const tol = 1e-6 * scale + 1e-3 * strip
      const on = hits.filter((h) => h.s >= s0 - tol && h.s <= s1 + tol).sort((a, b) => a.s - b.s)
      // Supports at one place (two walls meeting) share it: keep the first.
      const at = on.filter((h, q) => q === 0 || h.s - on[q - 1].s > tol)
      if (!at.length) { lost += (s1 - s0) * strip; continue }
      const add = (h: (typeof at)[number], area: number) => { if (area > 0) sup[h.j].samples.push([h.u, area * strip]) }
      add(at[0], at[0].s - s0)
      add(at[at.length - 1], s1 - at[at.length - 1].s)
      for (let q = 0; q + 1 < at.length; q++) { const half = (at[q + 1].s - at[q].s) / 2; add(at[q], half); add(at[q + 1], half) }
    }
  }
  const segments: TributaryLoad[] = []
  for (const h of sup) {
    if (!h.samples.length) continue
    // Each sample is a strip's force at u: as force per length, uniform over the strip's width along the support.
    const byU = new Map<number, number>()
    for (const [u, f] of h.samples) { const key = Math.round(u / (h.along * 1e-6)) ; byU.set(key, (byU.get(key) ?? 0) + f) }
    const pts = [...byU].map(([key, f]) => [key * h.along * 1e-6, f] as [number, number]).sort((a, b) => a[0] - b[0])
    const w: [number, number][] = []
    for (const [u, f] of pts) {
      const lo = Math.max(0, u - h.along / 2), hi = Math.min(h.L, u + h.along / 2), q = f / (hi - lo || h.along)
      const last = w[w.length - 1]
      if (last && Math.abs(last[0] - lo) < 1e-9 * h.L && Math.abs(last[1] - q) <= 1e-9 * Math.abs(q)) { last[0] = hi; continue }
      w.push([lo, q], [hi, q])
    }
    segments.push({ a: h.g.a, b: h.g.b, w })
  }
  return { segments, total, lost }
}

/** Most cells along either side of the floor in `twoWayLineLoads`. */
const MAX_CELLS = 400

/**
 * Two-way distribution: every bit of the floor gives its load to the nearest support, at the nearest point on it. On a rectangular bay with
 * four supports that is the 45° yield-line pattern (triangles on the short sides, trapezoids on the long ones); it holds for any outline
 * and opening. Supports count only where they lie on the floor, and one that can be reached without leaving the floor (over an opening or
 * past a re-entrant corner) comes before a nearer one that can't. The floor is cut into cells (`cell`, by default a quarter of `meshSize`
 * and at most 1/200 of its longer side), each cell's load spread over its own width on the support. Returns what `tributaryLineLoads` does;
 * area is lost only when no support is on the floor.
 */
export function twoWayLineLoads(floor: Omit<OneWayFloor, 'span'>, supports: SupportSegment[], meshSize: number, cell?: number): { segments: TributaryLoad[]; total: number; lost: number } {
  const loops = [floor.outline, ...floor.openings], xs = floor.outline.map((p) => p[0]), ys = floor.outline.map((p) => p[1])
  const x0 = Math.min(...xs), y0 = Math.min(...ys), W = Math.max(...xs) - x0, H = Math.max(...ys) - y0, side = Math.max(W, H)
  const tol = 1e-6 * Math.max(side, 1), size = Math.max(cell ?? Math.min(meshSize > 0 ? meshSize / 4 : Infinity, side / 200), side / MAX_CELLS)
  const edges = loops.flatMap((l) => l.map((p, i): [V2, V2] => [p, l[(i + 1) % l.length]]))
  // The parts of each support on the floor, as distances along it.
  const parts = supports.flatMap((g) => {
    const L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1])
    if (!(L > tol)) return []
    const d: V2 = [(g.b[0] - g.a[0]) / L, (g.b[1] - g.a[1]) / L], cuts = [0, L]
    for (const [p, q] of edges) {
      const ex = q[0] - p[0], ey = q[1] - p[1], det = d[0] * ey - d[1] * ex, px = p[0] - g.a[0], py = p[1] - g.a[1]
      for (const c of [p, q]) cuts.push((c[0] - g.a[0]) * d[0] + (c[1] - g.a[1]) * d[1]) // an edge along the support ends there
      if (Math.abs(det) > 1e-12 * Math.hypot(ex, ey)) cuts.push((px * ey - py * ex) / det)
    }
    const at = cuts.filter((u) => u >= 0 && u <= L).sort((a, b) => a - b), on: [number, number][] = []
    for (let i = 0; i + 1 < at.length; i++) {
      const m = (at[i] + at[i + 1]) / 2, last = on[on.length - 1]
      if (at[i + 1] - at[i] <= tol || !onFloor([g.a[0] + m * d[0], g.a[1] + m * d[1]], loops, tol)) continue
      if (last && at[i] - last[1] <= tol) last[1] = at[i + 1]
      else on.push([at[i], at[i + 1]])
    }
    return on.map(([lo, hi]) => { const n = Math.max(1, Math.ceil((hi - lo) / size)); return { g, d, lo, hi, step: (hi - lo) / n, bins: new Float64Array(n) } })
  })
  let total = 0, lost = 0
  const near = new Float64Array(parts.length)
  const nx = Math.max(1, Math.ceil(W / size)), dx = W / nx
  for (let k = 0; k < nx; k++) {
    const x = x0 + (k + 0.5) * dx, cross: number[] = []
    for (const [p, q] of edges) if ((p[0] > x) !== (q[0] > x)) cross.push(p[1] + ((x - p[0]) * (q[1] - p[1])) / (q[0] - p[0]))
    cross.sort((a, b) => a - b)
    for (let i = 0; i + 1 < cross.length; i += 2) {
      const h = cross[i + 1] - cross[i], ny = Math.max(1, Math.ceil(h / size)), dy = h / ny
      total += h * dx
      for (let j = 0; j < ny; j++) {
        const y = cross[i] + (j + 0.5) * dy, area = dx * dy
        const along = (s: (typeof parts)[number]) => Math.min(s.hi, Math.max(s.lo, (x - s.g.a[0]) * s.d[0] + (y - s.g.a[1]) * s.d[1]))
        parts.forEach((s, n) => { const u = along(s); near[n] = Math.hypot(s.g.a[0] + u * s.d[0] - x, s.g.a[1] + u * s.d[1] - y) })
        // Nearest first; supports at one place (a wall above and one below) go to the first of them.
        const nearest = (skip?: Set<number>) => { let b = -1; for (let n = 0; n < near.length; n++) if (!skip?.has(n) && (b < 0 || near[n] < near[b] - tol)) b = n; return b }
        const first = nearest()
        if (first < 0) { lost += area; continue }
        let best = first
        const blocked = new Set<number>()
        while (best >= 0) {
          const s = parts[best], u = along(s)
          if (!leavesFloor([x, y], [s.g.a[0] + u * s.d[0], s.g.a[1] + u * s.d[1]], edges, tol)) break
          blocked.add(best); best = nearest(blocked)
        }
        // As near to another support elsewhere (on a corner's 45° line): shared equally, so a symmetric bay loads its sides alike.
        const at = (n: number): V2 => { const s = parts[n], u = along(s); return [s.g.a[0] + u * s.d[0], s.g.a[1] + u * s.d[1]] }
        const to = [best < 0 ? first : best]
        if (best >= 0) for (let n = 0; n < near.length; n++) {
          if (Math.abs(near[n] - near[best]) > tol || blocked.has(n)) continue
          const q = at(n)
          if (to.every((o) => { const c = at(o); return Math.hypot(c[0] - q[0], c[1] - q[1]) > tol }) && !leavesFloor([x, y], q, edges, tol)) to.push(n)
        }
        for (const n of to) {
          const s = parts[n], u = along(s) - s.lo, L = s.hi - s.lo
          const w = Math.min(L, Math.abs(s.d[0]) * dx + Math.abs(s.d[1]) * dy), lo = Math.min(L - w, Math.max(0, u - w / 2))
          for (let b = Math.min(s.bins.length - 1, Math.floor(lo / s.step)); b < s.bins.length && b * s.step < lo + w; b++) {
            const part = Math.min(lo + w, (b + 1) * s.step) - Math.max(lo, b * s.step)
            if (part > 0) s.bins[b] += (area * part) / (w * to.length)
          }
        }
      }
    }
  }
  const segments: TributaryLoad[] = []
  for (const s of parts) {
    const w: [number, number][] = []
    s.bins.forEach((f, b) => {
      if (!f) return
      const lo = s.lo + b * s.step, hi = lo + s.step, q = f / s.step, last = w[w.length - 1]
      if (last && Math.abs(last[0] - lo) < tol && Math.abs(last[1] - q) <= 1e-9 * q) { last[0] = hi; return }
      if (last && lo - last[0] > tol) w.push([last[0], 0], [lo, 0])
      w.push([lo, q], [hi, q])
    })
    if (w.length) segments.push({ a: s.g.a, b: s.g.b, w })
  }
  return { segments, total, lost }
}

/** Whether a plan point is on the floor (loops: outline, then openings), its edges included. */
function onFloor(p: V2, loops: V2[][], tol: number): boolean {
  let inside = false
  for (const l of loops) for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length], ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)) : 0
    if (Math.hypot(a[0] + t * ex - p[0], a[1] + t * ey - p[1]) <= tol) return true
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) * ex) / ey) inside = !inside
  }
  return inside
}

/** Whether the straight way from a point on the floor to one on a support crosses an edge of the floor before it gets there. */
function leavesFloor(p: V2, q: V2, edges: [V2, V2][], tol: number): boolean {
  const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy)
  if (L <= tol) return false
  for (const [a, b] of edges) {
    const ex = b[0] - a[0], ey = b[1] - a[1], det = dx * ey - dy * ex
    if (Math.abs(det) <= 1e-12 * L * Math.hypot(ex, ey)) continue
    const ax = a[0] - p[0], ay = a[1] - p[1], t = (ax * ey - ay * ex) / det, s = (ax * dy - ay * dx) / det
    if (t > 0 && t * L < L - 2 * tol && s >= 0 && s <= 1) return true
  }
  return false
}

/** The force of a piecewise linear line load (`w` as [distance, force per length], zero outside) between two distances. */
export function lineLoadIntegral(w: [number, number][], lo: number, hi: number, shape: (s: number) => number = () => 1): number {
  let out = 0
  for (let i = 0; i + 1 < w.length; i++) {
    const [s0, q0] = w[i], [s1, q1] = w[i + 1]
    const a = Math.max(lo, s0), b = Math.min(hi, s1)
    if (!(b > a) || s1 <= s0) continue
    const q = (s: number) => q0 + ((q1 - q0) * (s - s0)) / (s1 - s0)
    const m = (a + b) / 2
    out += ((b - a) / 6) * (q(a) * shape(a) + 4 * q(m) * shape(m) + q(b) * shape(b)) // Simpson: exact for linear load × linear shape
  }
  return out
}
