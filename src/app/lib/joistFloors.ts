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
/** One floor's Carapace row before node indices: its spec, support lines and standing nodes (model node ids), and its joist lines
 * (Carapace reports one result per piece, in this order). */
export interface JoistFloorRow { floor: number; spec: Omit<JoistFloorSpec, 'supports' | 'standing'>; supports: number[][]; standing: number[]; lines: JoistLine[]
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
    out.floors.push({ floor: floor.id, spec, supports: rows as number[][], standing, lines, bearers })
    pendingBeams.push(rows)
  }
  for (const rows of pendingBeams) rows.forEach((r, k) => { if (typeof r === 'number') rows[k] = [...beamStations.get(r)!].sort((p, q) => p.x - q.x).map((p) => p.node) })
  // Each floor checked by Carapace as its decode will build it, so its problems (a strip on fewer than two supports, load lost past
  // the joists' ends, a standing node off a joist line) come with the floor's id before a run.
  out.floors = out.floors.filter((row) => {
    const reason = carapaceWasmSync().checkJoistFloor(checkInput(row, nodes))
    const label = joistFloorArgs(model.elements.get(row.floor)!.args).label
    if (reason) problem('error', `Joist floor ${row.floor}${label ? ` (${label})` : ''}: ${reason}`)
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
function checkInput(row: JoistFloorRow, nodes: Model['nodes'], standing = true) {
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
  const lines = carapaceWasmSync().joistFloorTakedown(checkInput(row, jf.model.nodes, false)).lines as number[][]
  lines.forEach((l, k) => { const sum = l.reduce((a, b) => a + b, 0); if (Math.abs(sum) > 0) takedown.set(row.bearers[k], (takedown.get(row.bearers[k]) ?? 0) + sum) })
  return { problems, joists: row.lines.reduce((n, l) => n + l.pieces.length, 0), takedown }
}

/** A wall's top nodes in order along it, from its top start (`nodes[3]`, x = 0) to its top end (`nodes[2]`). */
function wallTop(model: Model, wall: number): number[] {
  const e = model.elements.get(wall)!, a = studWallArgs(e.args)
  const tops = [{ x: 0, node: e.nodes[3] }, { x: a.layout?.length ?? Infinity, node: e.nodes[2] }, ...a.stations.flatMap((s, i) => (s.chord === 'top' ? [{ x: s.x, node: e.nodes[4 + i] }] : []))]
  return tops.sort((p, q) => p.x - q.x).map((p) => p.node)
}

/** The columns of a floor's `joists` recorder: the joist count, then per piece (`lines` order) its offset across the joists, largest
 * sagging and hogging moment, largest shear and deflection relative to its supports. */
export const JOIST_QUANTITIES = ['t', 'maxMoment', 'minMoment', 'maxShear', 'maxDeflection'] as const
export function joistLabels(row: Pick<JoistFloorRow, 'lines'>): string[] {
  const n = row.lines.reduce((sum, l) => sum + l.pieces.length, 0)
  return ['joists', ...Array.from({ length: n }, (_, k) => JOIST_QUANTITIES.map((q) => `j${k + 1}.${q}`)).flat()]
}

/** One joist piece's results at a step: where it lies in plan and its extremes (moments sagging positive, deflection downward). */
export interface JoistResult { a: P2; b: P2; t: number; maxMoment: number; minMoment: number; maxShear: number; maxDeflection: number }
/** A floor's joists from its recorded row, paired with their plan ends (`lines`), or [] when the row doesn't match. */
export function readJoists(lines: JoistLine[], labels: string[], at: (k: number) => number): JoistResult[] {
  const c = labels.indexOf('joists'), ends = lines.flatMap((l) => l.pieces)
  if (c < 0 || at(c) !== ends.length) return []
  return ends.map(([a, b], k) => { const o = c + 1 + 5 * k; return { a, b, t: at(o), maxMoment: at(o + 1), minMoment: at(o + 2), maxShear: at(o + 3), maxDeflection: at(o + 4) } })
}
