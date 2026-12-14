import type { ElementEntity, Model } from '@/app/types/model'
import type { JoistFloorSpec } from '@/app/types/carapaceInputV1'
import { bearings, floorFrame, isJoistFloor, joistFloorArgs, joistSection, sAt } from '@/app/lib/floors'
import { isStudWall, studWallArgs } from '@/app/lib/studWalls'
import { meshOwner, remapLoads } from '@/app/lib/autoMesh'
import { carapaceWasmSync } from '@/app/lib/carapace/wasm'

/**
 * Joist floors in the analysis model: each is one Carapace `JoistFloor` element (`docs/plans/joist-floor-element.md` in Carapace), which
 * lays out the joists, solves them (Static: rigid supports, the hand calculation; Elements: condensed joist beams that settle with
 * their supports) and loads its nodes. It connects through nodes only, so this derives, at compile time and never stored:
 * - its **support lines**: every stud wall top or beam at the floor's level crossing the joists (`bearings`), as the line's nodes in
 *   order (a wall's top corners and top stations, which PySees draws at every stud; a beam's nodes);
 * - **beams split** where joist lines cross them between nodes (pieces carry `meshOf`, loads move to them), so a beam carries the
 *   joists as point loads and its moment is right;
 * - in Elements mode, a **standing node** wherever a stud wall stands on a joist line away from a support (on Carapace's own joist
 *   lines, `joistLines`), held in plan by the level's rigid diaphragm or else by supports; the wall bears on it (`wallBaseNodes` reads
 *   the floor's `standing` arg).
 */
/** A joist line at offset `t` across the joists: its pieces' ends in plan `[x, y]`, as Carapace lays them out. */
export interface JoistLine { t: number; pieces: [P2, P2][] }
/** A joist piece as Carapace frames it (`joistFloorFraming`): its line `t`, plan ends and segments (between its stations, chains in
 * order; each with its tributary width `w`, its load per unit pressure), in the order its recorder reports them. */
export interface JoistPiece { t: number; a: P2; b: P2; segs: { a: P2; b: P2; w: number }[]
  /** Its stations that bear on support lines (indices into the row's `supports`): where, and the segments before and after it in its
   * chain (none at a chain's ends; a hinge over a support is two stations, one per chain). */
  bearings: { at: P2; lines: number[]; before: number | null; after: number | null }[] }
/** One floor's Carapace row before node indices: its spec, support lines and standing nodes (model node ids), its joist lines, and
 * (once Carapace has checked it) its joist pieces as framed. */
export interface JoistFloorRow { floor: number; spec: Omit<JoistFloorSpec, 'supports' | 'standing'>; supports: number[][]; standing: number[]; lines: JoistLine[]; joists: JoistPiece[]
  /** The wall or beam (authored id) each support line belongs to. */
  bearers: number[] }
export interface JoistFloorModel { model: Model; floors: JoistFloorRow[]; problems: { severity: 'error' | 'warning'; message: string }[] }

const cache = new WeakMap<Model, JoistFloorModel>()
type P2 = [number, number]

/** The joist floor's standing nodes (Elements mode, derived), for `wallBaseNodes`. */
export const floorStanding = (e: ElementEntity): number[] => (Array.isArray(e.args.standing) ? (e.args.standing as number[]) : [])

export function withJoistFloors(model: Model): JoistFloorModel {
  const hit = cache.get(model)
  if (hit) return hit
  const floors = [...model.elements.values()].filter((e) => isJoistFloor(e.eleType)).sort((a, b) => a.id - b.id)
  const out: JoistFloorModel = { model, floors: [], problems: [] }
  if (!floors.length) { cache.set(model, out); return out }
  const nodes = new Map(model.nodes), elements = new Map(model.elements), fixes = new Map(model.fixes), mps = new Map(model.mpConstraints)
  const nextIds = { ...model.nextIds }
  const beamStations = new Map<number, { x: number; node: number }[]>()
  const problem = (severity: 'error' | 'warning', message: string) => out.problems.push({ severity, message })
  const pendingBeams: (number[] | number)[][] = []

  for (const floor of floors) {
    const a = joistFloorArgs(floor.args), ctx = `Joist floor ${floor.id}${a.label ? ` (${a.label})` : ''}`
    if (model.config?.ndm !== 3) { problem('error', `${ctx}: joist floors need a 3D model`); continue }
    const f = floorFrame(model, floor)
    if (!f) { problem('error', `${ctx}: needs at least three nodes`); continue }
    const elementsMode = a.joists === 'elements', size = joistSection(model, a)
    if (elementsMode && !size) { problem('error', `${ctx}: Elements joists need a joist section (a size, or a custom one's depth, width, EI and EA)`); continue }
    const spec: JoistFloorRow['spec'] = {
      up: 2, outline: floor.nodes.map((id) => { const c = model.nodes.get(id)!.coords; return [c[0], c[1] ?? 0] as P2 }), level: f.z,
      angle: a.angle, spacing: a.spacing, ei: size?.ei ?? 0, continuity: a.continuity, joists: elementsMode ? 'elements' : 'static',
    }
    let lines: JoistLine[]
    try { lines = carapaceWasmSync().joistLines({ ...spec, supports: [] }).lines as JoistLine[] }
    catch (e) { problem('error', `${ctx}: ${(e as { reason?: string }).reason ?? String(e)}`); continue }
    const ss = f.st.map((p) => p[0]), ts = f.st.map((p) => p[1])
    const extent = Math.max(Math.max(...ss) - Math.min(...ss), Math.max(...ts) - Math.min(...ts), 1), tol = 1e-6 * extent
    const zTol = Math.max(tol, 1e-6 * Math.abs(f.z))
    const st = (p: number[]): P2 => [p[0] * f.d[0] + (p[1] ?? 0) * f.d[1], p[0] * f.n[0] + (p[1] ?? 0) * f.n[1]]
    const plan = (s: number, t: number) => [s * f.d[0] + t * f.n[0], s * f.d[1] + t * f.n[1], f.z]
    const supports = bearings(model, f, zTol)
    const rows: (number[] | number)[] = [] // a wall's top nodes, or a beam's id (its node chain, filled in once every floor has split it)
    const bearers = supports.map((b) => b.wall ?? b.beam!.element)
    for (const b of supports) {
      if (b.wall !== undefined) rows.push(wallTop(model, b.wall))
      else {
        // Split the beam where joist lines cross it between its nodes.
        const { element, i, j } = b.beam!, st0 = beamStations.get(element) ?? [{ x: 0, node: i }, { x: b.L, node: j }]
        beamStations.set(element, st0)
        for (const { t } of lines) {
          if (t < Math.min(b.ta, b.tb) - tol || t > Math.max(b.ta, b.tb) + tol) continue
          const x = (t - b.ta) / b.across
          if (x <= tol || x >= b.L - tol || st0.some((p) => Math.abs(p.x - x) <= tol)) continue
          const pi = model.nodes.get(i)!.coords, pj = model.nodes.get(j)!.coords, u = x / b.L, id = nextIds.node++
          nodes.set(id, { id, coords: pi.map((v, k) => Number((v + ((pj[k] ?? 0) - v) * u).toPrecision(12))) })
          st0.push({ x, node: id })
        }
        rows.push(element)
      }
    }
    // Walls standing on joist lines away from a support (Elements only).
    const standing: number[] = []
    if (elementsMode) {
      const diaphragm = [...mps.values()].find((m) => m.kind === 'rigidDiaphragm' && Number(m.args.perpDirn) === 3 && Math.abs((model.nodes.get(Number(m.args.rNodeTag))?.coords[2] ?? NaN) - f.z) <= zTol)
      const atSupport = (s: number, t: number) => supports.some((b) => t >= Math.min(b.ta, b.tb) - tol && t <= Math.max(b.ta, b.tb) + tol && Math.abs(sAt(b, t) - s) <= tol)
      // Wall tops at this level running along the joists ([s0, s1] on their line): a wall standing over one bears on it, not the joist.
      const along: { t: number; s: P2 }[] = []
      for (const w of model.elements.values()) {
        if (!isStudWall(w.eleType)) continue
        const pa = model.nodes.get(w.nodes[3])?.coords, pb = model.nodes.get(w.nodes[2])?.coords
        if (!pa || !pb || Math.abs((pa[2] ?? 0) - f.z) > zTol || Math.abs((pb[2] ?? 0) - f.z) > zTol) continue
        const [sa, ta] = st(pa), [sb, tb] = st(pb)
        if (Math.abs(tb - ta) <= tol) along.push({ t: ta, s: [Math.min(sa, sb), Math.max(sa, sb)] })
      }
      const overWall = (s: number, t: number) => along.some((x) => Math.abs(x.t - t) <= tol && s >= x.s[0] - tol && s <= x.s[1] + tol)
      const onPiece = (s: number, line: { pieces: [P2, P2][] }) => line.pieces.some(([p, q]) => { const [s0, s1] = [st(p)[0], st(q)[0]].sort((x, y) => x - y); return s >= s0 - tol && s <= s1 + tol })
      for (const w of model.elements.values()) {
        if (!isStudWall(w.eleType)) continue
        const pa = model.nodes.get(w.nodes[0])?.coords, pb = model.nodes.get(w.nodes[1])?.coords
        if (!pa || !pb || Math.abs((pa[2] ?? 0) - f.z) > zTol || Math.abs((pb[2] ?? 0) - f.z) > zTol) continue
        const [sa, ta] = st(pa), [sb, tb] = st(pb)
        const points: P2[] = []
        for (const line of lines) {
          if (Math.abs(tb - ta) > tol) {
            if (line.t >= Math.min(ta, tb) - tol && line.t <= Math.max(ta, tb) + tol) points.push([sa + ((line.t - ta) / (tb - ta)) * (sb - sa), line.t])
          } else if (Math.abs(line.t - ta) <= tol) {
            // Along the joists, on this line: under each bottom node, except where a wall below runs along the same line.
            const bottoms = [w.nodes[0], w.nodes[1], ...studWallArgs(w.args).stations.flatMap((s, i) => (s.chord === 'bottom' ? [w.nodes[4 + i]] : []))]
            for (const n of bottoms) { const c = model.nodes.get(n)?.coords; if (c) points.push([st(c)[0], line.t]) }
          }
        }
        for (const [s, t] of points) {
          const line = lines.find((l) => Math.abs(l.t - t) <= tol)!
          if (atSupport(s, t) || overWall(s, t) || !onPiece(s, line)) continue
          const p = plan(s, line.t)
          if (standing.some((id) => nodes.get(id)!.coords.every((v, k) => Math.abs(v - p[k]) <= tol))) continue
          const id = nextIds.node++
          nodes.set(id, { id, coords: p })
          if (diaphragm) { const now = mps.get(diaphragm.id)!; mps.set(now.id, { ...now, args: { ...now.args, cNodeTags: [...((now.args.cNodeTags as number[]) ?? []), id] } }) }
          else fixes.set(id, { nodeId: id, dofs: [1, 2] })
          standing.push(id)
        }
      }
      if (standing.length && !diaphragm) problem('warning', `${ctx}: walls stand on the joists away from their supports at ${standing.length} point${standing.length > 1 ? 's' : ''}; with no rigid diaphragm at this level those points are held in plan, so the walls' lateral load goes to ground there`)
    }
    elements.set(floor.id, { ...floor, args: { ...floor.args, standing } })
    out.floors.push({ floor: floor.id, spec, supports: rows as number[][], standing, lines, bearers, joists: [] })
    pendingBeams.push(rows)
  }
  for (const rows of pendingBeams) rows.forEach((r, k) => { if (typeof r === 'number') rows[k] = [...beamStations.get(r)!].sort((p, q) => p.x - q.x).map((p) => p.node) })
  // Each floor checked by Carapace as its decode will build it, so its problems (a strip on fewer than two supports, load lost past
  // the joists' ends, a standing node off a joist line) come with the floor's id before a run.
  out.floors = out.floors.filter((row) => {
    const reason = carapaceWasmSync().checkJoistFloor(floorCheckInput(row, nodes))
    const label = joistFloorArgs(model.elements.get(row.floor)!.args).label
    if (reason) problem('error', `Joist floor ${row.floor}${label ? ` (${label})` : ''}: ${reason}`)
    else row.joists = carapaceWasmSync().joistFloorFraming(floorCheckInput(row, nodes)).pieces.map((p) => {
      const segs = p.chains.flatMap((c) => c.xy.slice(1).map((b, i) => ({ a: c.xy[i] as P2, b: b as P2, w: c.q[i] as number })))
      const bearings: JoistPiece['bearings'] = []
      let first = 0
      for (const c of p.chains) {
        const n = c.xy.length - 1
        c.xy.forEach((at, i) => { if (c.bears[i]?.length) bearings.push({ at: at as P2, lines: [...c.bears[i]], before: i > 0 ? first + i - 1 : null, after: i < n ? first + i : null }) })
        first += n
      }
      return { t: p.t, a: segs[0].a, b: segs[segs.length - 1].b, segs, bearings }
    })
    return !reason
  })

  // Beams crossed by joists: split at the crossings (the first piece keeps the beam's id), their loads moved to the pieces; the support
  // line of each is its whole chain of nodes.
  const pieces = new Map<number, number[]>()
  for (const [id, st] of beamStations) {
    if (st.length < 3) continue
    const e = elements.get(id)!, chain = [...st].sort((p, q) => p.x - q.x), ids: number[] = []
    for (let k = 0; k + 1 < chain.length; k++) {
      const pid = k === 0 ? id : nextIds.element++
      elements.set(pid, { ...e, id: pid, nodes: [chain[k].node, chain[k + 1].node], args: k === 0 ? e.args : { ...e.args, meshOf: meshOwner(e) } })
      ids.push(pid)
    }
    pieces.set(id, ids)
  }
  out.model = { ...model, nodes, elements, fixes, mpConstraints: mps, patterns: pieces.size ? remapLoads(new Map(model.patterns), pieces) : model.patterns, nextIds }
  cache.set(model, out)
  return out
}

/** A floor row as Carapace's `checkJoistFloor` / `joistFloorTakedown` take it: node indices into the coordinates of the nodes it uses. */
export function floorCheckInput(row: JoistFloorRow, nodes: Model['nodes'], standing = true) {
  const ids = [...new Set([...row.supports.flat(), ...(standing ? row.standing : [])])], at = new Map(ids.map((id, i) => [id, i]))
  const coords = ids.map((id) => { const c = nodes.get(id)!.coords; return [c[0], c[1] ?? 0, c[2] ?? 0] as [number, number, number] })
  return { floor: { ...row.spec, supports: row.supports.map((l) => l.map((id) => at.get(id)!)), standing: standing ? row.standing.map((id) => at.get(id)!) : [] }, coords }
}

/** A floor as the compiler sends it, before a run: its problems, joist count, and each wall's or beam's share of the load on rigid
 * supports per unit pressure (Carapace's `joistFloorTakedown`, the reactions a Static floor applies; downward positive), by authored id. */
export function joistFloorBearing(model: Model, floorId: number): { problems: JoistFloorModel['problems']; joists: number; takedown: Map<number, number> } {
  const jf = withJoistFloors(model), row = jf.floors.find((f) => f.floor === floorId)
  const problems = jf.problems.filter((p) => p.message.startsWith(`Joist floor ${floorId}:`) || p.message.startsWith(`Joist floor ${floorId} (`))
  const takedown = new Map<number, number>()
  if (!row) return { problems, joists: 0, takedown }
  const lines = carapaceWasmSync().joistFloorTakedown(floorCheckInput(row, jf.model.nodes, false)).lines as number[][]
  lines.forEach((l, k) => { const sum = l.reduce((a, b) => a + b, 0); if (Math.abs(sum) > 0) takedown.set(row.bearers[k], (takedown.get(row.bearers[k]) ?? 0) + sum) })
  return { problems, joists: row.lines.reduce((n, l) => n + l.pieces.length, 0), takedown }
}

/** A wall's top nodes in order along it, from its top start (`nodes[3]`, x = 0) to its top end (`nodes[2]`). */
function wallTop(model: Model, wall: number): number[] {
  const e = model.elements.get(wall)!, a = studWallArgs(e.args)
  const tops = [{ x: 0, node: e.nodes[3] }, { x: a.layout?.length ?? Infinity, node: e.nodes[2] }, ...(a.stations ?? []).flatMap((s, i) => (s.chord === 'top' ? [{ x: s.x, node: e.nodes[4 + i] }] : []))]
  return tops.sort((p, q) => p.x - q.x).map((p) => p.node)
}

/** The columns of a floor's `joists` recorder: per joist piece (`joists` order) its largest sagging and hogging moment, largest shear
 * and deflection relative to its supports (for scaling: extremes do not superpose), then per segment its moment and shear at its start
 * and its load per length (these superpose, so a combination or a case-only row reads right). */
export function joistLabels(row: Pick<JoistFloorRow, 'joists'>): string[] {
  return row.joists.flatMap((p, k) => [...['maxMoment', 'minMoment', 'maxShear', 'maxDeflection'].map((q) => `j${k + 1}.${q}`), ...p.segs.flatMap((_, n) => ['m', 'v', 'q'].map((q) => `j${k + 1}.s${n + 1}.${q}`))])
}

/** A joist segment's results: plan ends, length, tributary width, moment (sagging positive) and shear at its start, load per length;
 * the moment along it is `m + v·x − q x²/2`, the shear `v − q x`. */
export interface JoistSegmentResult { a: P2; b: P2; len: number; w: number; m: number; v: number; q: number }
/** One joist piece's results at a step: where it lies, its segments, and its extremes (from the segments; the deflection as recorded,
 * downward relative to its supports). */
export interface JoistResult { a: P2; b: P2; t: number; segs: JoistSegmentResult[]; maxMoment: number; minMoment: number; maxShear: number; maxDeflection: number }
export const segmentMoment = (g: Pick<JoistSegmentResult, 'm' | 'v' | 'q'>, x: number) => g.m + g.v * x - (g.q * x * x) / 2
/** Where the moment can peak along a segment: its ends and, under load, where the shear is zero. */
export function momentStations(g: JoistSegmentResult): number[] {
  const x = g.q !== 0 ? g.v / g.q : NaN
  return x > 0 && x < g.len ? [0, x, g.len] : [0, g.len]
}
/** A floor's joists from its recorded row, or [] when the row doesn't match its pieces. */
export function readJoists(pieces: JoistPiece[], labels: string[], at: (k: number) => number): JoistResult[] {
  if (labels.length !== pieces.reduce((n, p) => n + 4 + 3 * p.segs.length, 0)) return []
  let o = 0
  return pieces.map((p) => {
    const maxDeflection = at(o + 3)
    o += 4
    const segs = p.segs.map(({ a, b, w }) => { const g = { a, b, w, len: Math.hypot(b[0] - a[0], b[1] - a[1]), m: at(o), v: at(o + 1), q: at(o + 2) }; o += 3; return g })
    const moments = segs.flatMap((g) => momentStations(g).map((x) => segmentMoment(g, x))), shears = segs.flatMap((g) => [g.v, g.v - g.q * g.len].map(Math.abs))
    return { a: p.a, b: p.b, t: p.t, segs, maxMoment: Math.max(...moments), minMoment: Math.min(...moments), maxShear: Math.max(...shears), maxDeflection }
  })
}

/** A segment's values seen from its end nearest `s0` along unit direction `d`: moment, shear and load in the forward direction. */
function forward(g: JoistSegmentResult, d: P2, s0: number): Pick<JoistSegmentResult, 'm' | 'v' | 'q'> {
  const sa = g.a[0] * d[0] + g.a[1] * d[1], sb = g.b[0] * d[0] + g.b[1] * d[1], sign = sb >= sa ? 1 : -1, x = (s0 - sa) * sign
  return { m: segmentMoment(g, x), v: sign * (g.v - g.q * x), q: g.q }
}

/**
 * The diagrams a floor draws, each a chain of segments: `members` every joist as recorded; `segments` one per distinct framing (joists
 * whose segments have the same lengths, so the shorter joists at an opening get their own), per unit width segment by segment (their sum
 * over their tributary widths), drawn along the group's middle joist; `overall` the whole floor per unit width, the sum of the joists
 * crossing a section over their widths at each point along the joist direction, drawn along the floor's centreline. Between two
 * consecutive segment ends the joists crossing a section don't change, so the sum stays a parabola and draws like a segment.
 */
export function joistDiagrams(js: JoistResult[], mode: 'overall' | 'segments' | 'members'): JoistSegmentResult[][] {
  const live = js.filter((j) => j.segs.length)
  if (mode === 'members' || !live.length) return live.map((j) => j.segs)
  if (mode === 'segments') {
    const longest = Math.max(...live.flatMap((j) => j.segs.map((g) => g.len))), tol = 1e-4 * longest
    const groups = new Map<string, JoistResult[]>()
    for (const j of live) { const key = j.segs.map((g) => Math.round(g.len / tol)).join(','); groups.set(key, [...(groups.get(key) ?? []), j]) }
    return [...groups.values()].map((g) => {
      const mid = [...g].sort((p, q) => p.t - q.t)[g.length >> 1]
      return mid.segs.map((s, n) => perWidth(g.map((j) => j.segs[n]), { ...s }))
    })
  }
  // The joist direction and its normal, from the first joist; stations along it where any segment ends.
  const j0 = live[0], len0 = Math.hypot(j0.b[0] - j0.a[0], j0.b[1] - j0.a[1]), d: P2 = [(j0.b[0] - j0.a[0]) / len0, (j0.b[1] - j0.a[1]) / len0], n: P2 = [-d[1], d[0]]
  const along = (p: P2) => p[0] * d[0] + p[1] * d[1], across = (p: P2) => p[0] * n[0] + p[1] * n[1]
  const segs = live.flatMap((j) => j.segs).map((g) => ({ g, lo: Math.min(along(g.a), along(g.b)), hi: Math.max(along(g.a), along(g.b)) }))
  const lo = Math.min(...segs.map((s) => s.lo)), hi = Math.max(...segs.map((s) => s.hi)), tol = 1e-6 * (hi - lo)
  const stations = [...new Set(segs.flatMap((s) => [s.lo, s.hi]))].sort((a, b) => a - b).filter((s, k, all) => k === 0 || s - all[k - 1] > tol)
  const ts = live.map((j) => across(j.a)), t = (Math.min(...ts) + Math.max(...ts)) / 2, at = (s: number): P2 => [d[0] * s + n[0] * t, d[1] * s + n[1] * t]
  const out: JoistSegmentResult[] = []
  for (let k = 0; k + 1 < stations.length; k++) {
    const [s0, s1] = [stations[k], stations[k + 1]], mid = (s0 + s1) / 2, crossing = segs.filter((s) => s.lo < mid && s.hi > mid)
    if (!crossing.length) continue
    out.push(perWidth(crossing.map((s) => ({ ...forward(s.g, d, s0), w: s.g.w })), { a: at(s0), b: at(s1), len: s1 - s0 }))
  }
  return [out]
}
/** Segments side by side as one per unit width: their moments, shears and loads summed over their summed widths. */
function perWidth(gs: Pick<JoistSegmentResult, 'm' | 'v' | 'q' | 'w'>[], at: Pick<JoistSegmentResult, 'a' | 'b' | 'len'>): JoistSegmentResult {
  const w = gs.reduce((a, g) => a + g.w, 0), sum = (f: (g: (typeof gs)[number]) => number) => (w > 0 ? gs.reduce((a, g) => a + f(g), 0) / w : 0)
  return { ...at, w, m: sum((g) => g.m), v: sum((g) => g.v), q: sum((g) => g.q) }
}

/** A joist's bearing reaction on a support line (upward on the joist, so the load it delivers): where, the line (a station on several
 * lines shares its reaction equally) and the joist's tributary width there. */
export interface JoistBearing { line: number; at: P2; r: number; w: number }
/** Each joist's reactions at its bearings: the jump in shear across the station (`v` after minus `v − q·len` before), so a wall standing
 * on the joist (a point load at a station that bears on nothing) is left out. */
export function joistBearings(pieces: JoistPiece[], js: JoistResult[]): JoistBearing[] {
  if (pieces.length !== js.length) return []
  return pieces.flatMap((p, k) => p.bearings.flatMap((b) => {
    const g = js[k].segs, after = b.after === null ? 0 : g[b.after].v, before = b.before === null ? 0 : g[b.before].v - g[b.before].q * g[b.before].len
    const w = p.segs[b.after ?? b.before!].w, r = (after - before) / b.lines.length
    return b.lines.map((line) => ({ line, at: b.at, r, w }))
  }))
}
