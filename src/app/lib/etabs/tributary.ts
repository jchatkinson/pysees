/**
 * One-way load distribution of a floor (ETABS `ONEWAYLOADDIST`): a unit pressure over the floor runs along the span direction to the
 * nearest support on either side, as simply supported strips, and becomes line loads on the supports. `docs/etabs-import-plan.md`.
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
