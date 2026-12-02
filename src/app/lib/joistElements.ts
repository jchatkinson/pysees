import type { ElementEntity, LoadAssignment, Model } from '@/app/types/model'
import { bearings, chordsAt, floorFrame, isFloorAreaLoad, isJoistFloor, joistFloorArgs, joistSection, sAt, type Bearing, type FloorAreaLoadArgs } from '@/app/lib/floors'
import { isStudWall, studWallArgs } from '@/app/lib/studWalls'
import { meshOwner, remapLoads } from '@/app/lib/autoMesh'

/**
 * Joist floors in `elements` mode, made real at compile time (never stored, like a wall's base stations): each joist line across the
 * outline becomes elastic beam-columns at the joist's lumber section, with nodes where it crosses the walls and beams it bears on and
 * the walls standing on it. A joist node is held in plan, in torsion and about Z (the diaphragm's job, not the joist's): it keeps only
 * its vertical translation and bending rotation, and at a bearing it is tied vertically (`equalDOF` 3) to the wall's top-plate node
 * there (a top station added between studs when there is none: an attach point, its load reaching the studs either side by the lever
 * rule; a wall whose plate has no EI is tied to its nearest node instead, with a warning), or to the beam's node there (a beam crossed
 * between its nodes is split there, its pieces carrying `meshOf` as auto-meshed members do). Joists are continuous over their end supports
 * into cantilevers; `simple` floors hinge at the interior supports (a node each side). The floor's area loads become `beamUniform` loads,
 * w × the joist's tributary width. Joists along X or Y have their torsion fixed at every node; a skewed joist's torsion is no global DOF,
 * so each joist chain (between hinges) gets one short arm across it at its first support, its tip tied vertically to the same support:
 * the arm's bending holds the chain's twist and nothing else. Generated elements carry `args.joistOf` (the floor id) and a label; arms
 * also `joistArm`.
 */
export interface JoistElements { model: Model; problems: { severity: 'error' | 'warning'; message: string }[]; joists: number[] }

const cache = new WeakMap<Model, JoistElements>()
type P2 = [number, number]

export const isGeneratedJoist = (e: ElementEntity) => typeof e.args.joistOf === 'number'

/** Joist line offsets across a floor (t from `lo` to `hi`): one every `spacing` from `lo`, and one at `hi` when the last falls short of it
 * by a quarter spacing or more (as `floorJoists` draws them). */
export function joistLineOffsets(lo: number, hi: number, spacing: number): number[] {
  const out: number[] = []
  if (!(spacing > 0) || !(hi > lo)) return out
  for (let t = lo; t < hi - 1e-9 * (hi - lo); t += spacing) out.push(t)
  if (hi - out[out.length - 1] >= 0.25 * spacing) out.push(hi)
  return out
}

export function withJoistElements(model: Model): JoistElements {
  const hit = cache.get(model)
  if (hit) return hit
  const floors = [...model.elements.values()].filter((e) => isJoistFloor(e.eleType) && joistFloorArgs(e.args).joists === 'elements').sort((a, b) => a.id - b.id)
  const out: JoistElements = { model, problems: [], joists: [] }
  if (!floors.length) { cache.set(model, out); return out }
  const nodes = new Map(model.nodes), elements = new Map(model.elements), fixes = new Map(model.fixes), mps = new Map(model.mpConstraints), transfs = new Map(model.geomTransfs)
  const nextIds = { ...model.nextIds }
  const beamStations = new Map<number, { x: number; node: number }[]>() // beams crossed by joists: where, and the node there
  const loadsByFloor = new Map<number, Map<number, { eleTags: number[]; wz: number }[]>>() // floor → pattern → loads
  let transfTag = [...transfs.values()].find((t) => t.transfType === 'Linear' && Array.isArray(t.args.vecxz) && (t.args.vecxz as number[]).map(Number).join() === '0,0,1')?.id
  const problem = (severity: 'error' | 'warning', message: string) => out.problems.push({ severity, message })

  for (const floor of floors) {
    const ctx = `Joist floor ${floor.id}${joistFloorArgs(floor.args).label ? ` (${joistFloorArgs(floor.args).label})` : ''}`
    const a = joistFloorArgs(floor.args), f = floorFrame(model, floor), size = joistSection(model, a)
    if (model.config?.ndm !== 3) { problem('error', `${ctx}: joist elements need a 3D model`); continue }
    if (!f || !size || !(a.spacing > 0)) { problem('error', `${ctx}: joist elements need an outline, a joist section (a size, or a custom one's depth, width, EI and EA) and a spacing`); continue }
    const alongX = Math.abs(f.d[0]) > 1 - 1e-9, alongY = Math.abs(f.d[1]) > 1 - 1e-9, skew = !alongX && !alongY
    // Held: torsion (rotation about the joist; by an arm per chain when skewed), and in plan (translations, rotation about Z) by the level's
    // rigid diaphragm when there is one (the joist nodes join it), else by supports. Free: vertical and bending about the cross axis.
    const diaphragm = [...mps.values()].find((m) => m.kind === 'rigidDiaphragm' && Number(m.args.perpDirn) === 3 && Math.abs((model.nodes.get(Number(m.args.rNodeTag))?.coords[2] ?? NaN) - (f?.z ?? NaN)) <= 1e-6 * Math.max(1, Math.abs(f?.z ?? 0)))
    const torsion = skew ? [] : [alongX ? 4 : 5], held = diaphragm ? torsion : [1, 2, ...torsion, 6]
    const joined: number[] = [], tied = new Set<number>()
    // An equivalent rectangle b × d with E = EA / bd and Iy = EI / E: exact EA and EI for lumber and typed sections alike.
    const { b, d } = size, E = size.ea / (b * d)
    if (!(E > 0) || !(size.ei > 0)) { problem('error', `${ctx}: joist grade has no E`); continue }
    if (transfTag === undefined) { transfTag = nextIds.geomTransf++; transfs.set(transfTag, { id: transfTag, transfType: 'Linear', args: { transfTag, vecxz: [0, 0, 1] } }) }
    // Local z is up (vecxz = Z), so gravity bends about local y: Iy is the joist's strong axis.
    const section = { A: b * d, E, G: E / 16, J: (Math.max(b, d) * Math.min(b, d) ** 3 / 3) * (1 - 0.63 * Math.min(b, d) / Math.max(b, d)), Iy: size.ei / E, Iz: d * b ** 3 / 12, transfTag }

    const ss = f.st.map((p) => p[0]), ts = f.st.map((p) => p[1]), lo = Math.min(...ts), hi = Math.max(...ts)
    const extent = Math.max(Math.max(...ss) - Math.min(...ss), hi - lo, 1), tol = 1e-6 * extent, zTol = Math.max(tol, 1e-6 * Math.abs(f.z))
    const supports = bearings(model, f, zTol)
    const above = wallsAbove(model, f, zTol)
    // Joist lines at the spacing from the lowest edge (and the far edge when the last falls short of it by a quarter spacing or more).
    // A line through only a vertex of the outline (the first and last at a skew) is no joist: dropped, its neighbour takes its band.
    const dt = 1e-7 * extent, minPiece = 1e-3 * a.spacing
    const piecesAt = (t: number) => mergeIntervals([...(t - dt > lo ? chordsAt(f.st, t - dt) : []), ...(t + dt < hi ? chordsAt(f.st, t + dt) : [])]).filter(([s0, s1]) => s1 - s0 > minPiece)
    const lines = joistLineOffsets(lo, hi, a.spacing).filter((t) => piecesAt(t).length)
    const plan = (s: number, t: number): number[] => [s * f.d[0] + t * f.n[0], s * f.d[1] + t * f.n[1], f.z]
    const patterns = new Map<number, number>() // pattern → total area load
    for (const [pid, p] of model.patterns) for (const c of p.children) if (isFloorAreaLoad(c) && c.args.floor === floor.id) patterns.set(pid, (patterns.get(pid) ?? 0) + (c.args as unknown as FloorAreaLoadArgs).loads.reduce((sum, l) => sum + l.w, 0))
    const loads = new Map<number, { eleTags: number[]; wz: number }[]>()
    let unsupported = 0, offStud = 0, farthest = 0, count = 0, standsOn = 0, lost = 0
    const corners = [...new Set(ts)]
    lines.forEach((t, k) => {
      // The joist's tributary band, cut at outline corners so each piece has one set of chords (as `floorStrips` does).
      const tl = k > 0 ? (lines[k - 1] + t) / 2 : lo, tr = k + 1 < lines.length ? (t + lines[k + 1]) / 2 : hi, eps = 1e-9 * extent
      const cuts = [tl, ...corners.filter((c) => c > tl + eps && c < tr - eps), tr].sort((p, q) => p - q)
      // Each band chord's area goes to the joist where they overlap, scaled up by chord / overlap: at a skew the band is longer than the
      // joist on the side where the outline widens. A chord the joist doesn't reach (a concave outline) loses its load.
      const linePieces = piecesAt(t)
      const bands = cuts.slice(1).map((u1, i) => ({ width: u1 - cuts[i], chords: chordsAt(f.st, (cuts[i] + u1) / 2).map(([c0, c1]) => {
        const ov = linePieces.reduce((sum, [s0, s1]) => sum + Math.max(0, Math.min(c1, s1) - Math.max(c0, s0)), 0)
        if (!(ov > 0)) lost += (u1 - cuts[i]) * (c1 - c0)
        return [c0, c1, ov > 0 ? (c1 - c0) / ov : 0] as const
      }) }))
      // The joist runs over the outline on both sides of its line (a line on a step of the outline spans the wider side).
      for (const [s0, s1] of linePieces) {
        const on = (b: Bearing) => { const s = sAt(b, t); return s >= s0 - tol && s <= s1 + tol && t >= Math.min(b.ta, b.tb) - tol && t <= Math.max(b.ta, b.tb) + tol }
        const bear = supports.filter(on).map((b) => ({ b, s: Math.min(Math.max(sAt(b, t), s0), s1) })).sort((p, q) => p.s - q.s)
        const levels = [...new Set(bear.map((x) => x.s))].filter((x, i, l) => i === 0 || x - l[i - 1] > tol)
        if (levels.length < 2) { unsupported++; continue }
        // Stations: the ends, the supports, and where walls above stand on the line.
        const standing = above.flatMap((w) => w.at(t, tol)).filter((s) => s > s0 - tol && s < s1 + tol)
        if (standing.some((s) => !levels.some((l) => Math.abs(l - s) <= tol))) standsOn++
        // Band chord ends too, so each element lies wholly inside or outside every band (a band that stops short of a support).
        const chordEnds = bands.flatMap((x) => x.chords.flatMap(([c0, c1]) => [c0, c1])).filter((s) => s > s0 + tol && s < s1 - tol)
        const stations = [s0, s1, ...levels, ...chordEnds, ...standing.map((s) => Math.min(Math.max(s, s0), s1))].sort((p, q) => p - q).filter((x, i, l) => i === 0 || x - l[i - 1] > tol)
        const hinge = (s: number) => a.continuity === 'simple' && s > levels[0] + tol && s < levels[levels.length - 1] - tol && levels.some((l) => Math.abs(l - s) <= tol)
        const ids: number[] = [], eleTags: number[] = [], spans: P2[] = []
        const newNode = (s: number) => { const id = nextIds.node++; nodes.set(id, { id, coords: plan(s, t) }); if (held.length) fixes.set(id, { nodeId: id, dofs: held }); joined.push(id); return id }
        let prev = -1, chain = 0
        const line = ++count, chainOf = new Map<number, number>(), armed = new Set<number>()
        // A skewed chain's torsion arm: across the joist from `at`, the tip tied vertically to the support `r` that `at` is tied to.
        const arm = (at: number, r: number, s: number) => {
          const tip = nextIds.node++, id = nextIds.element++, len = 0.1 * a.spacing
          nodes.set(tip, { id: tip, coords: plan(s, t + len) })
          elements.set(id, { id, eleType: 'ElasticBeamColumn', nodes: [at, tip], args: { ...section, joistOf: floor.id, joistArm: true, label: `${ctx} joist ${line} torsion arm` } })
          const c = nextIds.mpConstraint++
          mps.set(c, { id: c, kind: 'equalDOF', args: { rNodeTag: r, cNodeTag: tip, dofs: [3] } })
        }
        stations.forEach((s, i) => {
          const left = newNode(s), right = hinge(s) ? newNode(s) : left
          chainOf.set(left, chain)
          if (right !== left) chainOf.set(right, ++chain)
          ids.push(left)
          if (i > 0) {
            const id = nextIds.element++
            elements.set(id, { id, eleType: 'ElasticBeamColumn', nodes: [prev, left], args: { ...section, joistOf: floor.id, label: `${ctx} joist ${line}` } })
            eleTags.push(id); out.joists.push(id); spans.push([stations[i - 1], s])
          }
          // Tie each node at a support to what it bears on there (both sides of a hinge).
          for (const x of bear.filter((x) => Math.abs(x.s - s) <= tol)) {
            const r = supportNode({ nodes, elements, fixes, mpConstraints: mps, nextIds }, x.b, t, beamStations)
            if (r.off > 1e-3 * a.spacing) { offStud++; farthest = Math.max(farthest, r.off) }
            // Once per joist node: adjacent pieces of a split beam meet at one node, and a node takes one vertical tie.
            for (const c of new Set([left, right])) {
              if (tied.has(c)) continue
              tied.add(c); const id = nextIds.mpConstraint++; mps.set(id, { id, kind: 'equalDOF', args: { rNodeTag: r.node, cNodeTag: c, dofs: [3] } })
              const ch = chainOf.get(c)!
              if (skew && !armed.has(ch)) { armed.add(ch); arm(c, r.node, s) }
            }
          }
          prev = right
        })
        // Each element carries the bands whose chords hold its midpoint; elements with the same width share one load.
        const byWidth = new Map<number, number[]>()
        spans.forEach(([p, q], i) => {
          const m = (p + q) / 2, width = bands.reduce((sum, b) => sum + b.chords.reduce((w, [c0, c1, k]) => w + (m >= c0 && m <= c1 ? b.width * k : 0), 0), 0)
          if (width > 0) byWidth.set(width, [...(byWidth.get(width) ?? []), eleTags[i]])
        })
        for (const [pid, w] of patterns) { const list = loads.get(pid) ?? []; for (const [width, tags] of byWidth) list.push({ eleTags: tags, wz: -w * width }); loads.set(pid, list) }
      }
    })
    loadsByFloor.set(floor.id, loads)
    if (diaphragm) { const now = mps.get(diaphragm.id)!, prev = (now.args.cNodeTags as number[]) ?? []; mps.set(now.id, { ...now, args: { ...now.args, cNodeTags: [...prev, ...joined] } }) }
    if (unsupported) problem('error', `${ctx}: ${unsupported} joist line piece${unsupported > 1 ? 's' : ''} bear${unsupported > 1 ? '' : 's'} on fewer than two walls or beams, so ${unsupported > 1 ? 'their' : 'its'} load would be lost; add a wall or beam under ${unsupported > 1 ? 'them' : 'it'} or cut the outline back`)
    if (lost > 1e-9 * extent * extent) problem('error', `${ctx}: ${Number(lost.toPrecision(3))} of floor area lies beyond the ends of the joists beside it, so its load would be lost; draw the outline so each joist reaches it, or use Static joists`)
    if (offStud) problem('warning', `${ctx}: ${offStud} joist bearing${offStud > 1 ? 's' : ''} fall between studs on walls whose top plate has no EI and ${offStud > 1 ? 'are' : 'is'} tied to the nearest top-plate node (up to ${Number(farthest.toPrecision(3))} away); give the walls lumber framing or align the joists with the studs`)
    if (standsOn && !diaphragm) problem('warning', `${ctx}: walls stand on ${standsOn} joist${standsOn > 1 ? 's' : ''} away from their supports; the joist nodes are held in plan, so those walls' lateral load goes to ground there, not through the walls below`)
  }

  // Beams crossed between their nodes: split at the crossings (the first piece keeps the beam's id), their loads moved to the pieces.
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
  const patterns = remapLoads(new Map(model.patterns), pieces)
  for (const [pid, p] of patterns) {
    if (!p.children.some((c) => isFloorAreaLoad(c) && loadsByFloor.has(Number(c.args.floor)))) continue
    const children: LoadAssignment[] = []
    for (const c of p.children) {
      const floorLoads = isFloorAreaLoad(c) ? loadsByFloor.get(Number(c.args.floor)) : undefined
      if (!floorLoads) { children.push(c); continue }
      // Once per floor and pattern: every joist's uniform load.
      if (children.some((x) => x.args.joistLoadOf === c.args.floor)) continue
      for (const l of floorLoads.get(pid) ?? []) if (l.eleTags.length) children.push({ kind: 'eleLoad', args: { eleTags: l.eleTags, wy: 0, wz: l.wz, wx: 0, joistLoadOf: c.args.floor } })
    }
    patterns.set(pid, { ...p, children })
  }
  out.model = { ...model, nodes, elements, fixes, mpConstraints: mps, geomTransfs: transfs, patterns, nextIds }
  cache.set(model, out)
  return out
}

function mergeIntervals(list: P2[]): P2[] {
  const out: P2[] = []
  for (const [a, b] of [...list].sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** The node a joist bears on at line `t`: a beam's node there (one made between its nodes, recorded in `beamStations` to split the beam
 * by), or a wall's top-plate node there. Between the wall's top nodes it adds a
 * top station (an attach point, which Carapace carries to the studs either side by the lever rule) when the plate has an EI (`Beam`, or
 * `topEi` with `Direct`), held in plan as its nearest top node is (its X/Y supports and rigid diaphragm); otherwise the nearest top node
 * and how far off it is. */
function supportNode(m: Pick<Model, 'nodes' | 'elements' | 'fixes' | 'mpConstraints' | 'nextIds'>, b: Bearing, t: number, beamStations: Map<number, { x: number; node: number }[]>): { node: number; off: number } {
  const { nodes, elements, fixes, mpConstraints, nextIds } = m
  const x = (t - b.ta) / b.across
  if (b.beam) {
    const { element, i, j } = b.beam, tol = 1e-6 * Math.max(b.L, 1)
    const st = beamStations.get(element) ?? [{ x: 0, node: i }, { x: b.L, node: j }]
    beamStations.set(element, st)
    const hit = st.find((p) => Math.abs(p.x - x) <= tol)
    if (hit) return { node: hit.node, off: 0 }
    const pi = nodes.get(i)!.coords, pj = nodes.get(j)!.coords, u = x / b.L, id = nextIds.node++
    nodes.set(id, { id, coords: pi.map((v, k) => Number((v + ((pj[k] ?? 0) - v) * u).toPrecision(12))) })
    st.push({ x, node: id })
    return { node: id, off: 0 }
  }
  const e = elements.get(b.wall!)!, wa = studWallArgs(e.args), st = wa.stations ?? []
  // Wall-local x runs from its top start (nodes[3]) along the bearing's direction; a reversed bearing measures from the other end.
  const tops: { x: number; node: number }[] = [{ x: 0, node: e.nodes[3] }, { x: b.L, node: e.nodes[2] }, ...st.flatMap((s, i) => (s.chord === 'top' ? [{ x: s.x, node: e.nodes[4 + i] }] : []))]
  let best = tops[0]
  for (const p of tops) if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p
  const off = Math.abs(best.x - x), lay = wa.layout, p3 = nodes.get(e.nodes[3])?.coords, p2 = nodes.get(e.nodes[2])?.coords
  if (off <= 1e-6 * Math.max(b.L, 1) || !lay || !p3 || !p2 || !(lay.topDistribution === 'beam' || (lay.topEi ?? 0) > 0)) return { node: best.node, off }
  const id = nextIds.node++, u = x / b.L
  nodes.set(id, { id, coords: p3.map((v, k) => Number((v + ((p2[k] ?? 0) - v) * u).toPrecision(12))) })
  elements.set(e.id, { ...e, nodes: [...e.nodes, id], args: { ...e.args, stations: [...st, { chord: 'top', x: Number(x.toPrecision(12)) }] } })
  const plan = (fixes.get(best.node)?.dofs ?? []).filter((d) => d === 1 || d === 2)
  if (plan.length) fixes.set(id, { nodeId: id, dofs: plan })
  for (const c of mpConstraints.values()) {
    const cs = (c.args.cNodeTags as number[] | undefined) ?? []
    if (c.kind === 'rigidDiaphragm' && (cs.includes(best.node) || Number(c.args.rNodeTag) === best.node)) mpConstraints.set(c.id, { ...c, args: { ...c.args, cNodeTags: [...cs, id] } })
  }
  return { node: id, off: 0 }
}

/** Stud walls whose base is at the floor's level: where each crosses (or, running along it, stands on) a joist line `t`. */
function wallsAbove(model: Model, f: NonNullable<ReturnType<typeof floorFrame>>, tol: number): { at: (t: number, tol: number) => number[] }[] {
  const out: { at: (t: number, tol: number) => number[] }[] = []
  const st = (c: number[]): P2 => [c[0] * f.d[0] + (c[1] ?? 0) * f.d[1], c[0] * f.n[0] + (c[1] ?? 0) * f.n[1]]
  // Wall tops at the floor's level that run along the joists, as [s0, s1] on their line t.
  const along: { t: number; s: P2 }[] = []
  for (const w of model.elements.values()) {
    if (!isStudWall(w.eleType)) continue
    const pa = model.nodes.get(w.nodes[3])?.coords, pb = model.nodes.get(w.nodes[2])?.coords
    if (!pa || !pb || Math.abs((pa[2] ?? 0) - f.z) > tol || Math.abs((pb[2] ?? 0) - f.z) > tol) continue
    const [sa, ta] = st(pa), [sb, tb] = st(pb)
    if (Math.abs(tb - ta) <= tol) along.push({ t: ta, s: [Math.min(sa, sb), Math.max(sa, sb)] })
  }
  const belowAlong = (t: number) => along.filter((x) => Math.abs(x.t - t) <= tol).map((x) => x.s)
  for (const w of model.elements.values()) {
    if (!isStudWall(w.eleType)) continue
    const pa = model.nodes.get(w.nodes[0])?.coords, pb = model.nodes.get(w.nodes[1])?.coords
    if (!pa || !pb || Math.abs((pa[2] ?? 0) - f.z) > tol || Math.abs((pb[2] ?? 0) - f.z) > tol) continue
    const [sa, ta] = st(pa), [sb, tb] = st(pb)
    if (Math.abs(tb - ta) > tol) out.push({ at: (t, e) => (t >= Math.min(ta, tb) - e && t <= Math.max(ta, tb) + e ? [sa + ((t - ta) / (tb - ta)) * (sb - sa)] : []) })
    else {
      // Along the joists: on the line it stands on, a station under each of its bottom nodes, except where a wall below carries it (a
      // wall top along the same line), so a joist over a wall doesn't take the wall above off it.
      const bottoms = [w.nodes[0], w.nodes[1], ...(studWallArgs(w.args).stations ?? []).flatMap((s, i) => (s.chord === 'bottom' ? [w.nodes[4 + i]] : []))]
      const tops = belowAlong(ta)
      const xs = bottoms.map((n) => model.nodes.get(n)?.coords).filter((c): c is number[] => !!c).map((c) => st(c)[0]).filter((s) => !tops.some(([s0, s1]) => s > s0 + tol && s < s1 - tol))
      out.push({ at: (t, e) => (Math.abs(t - ta) <= e ? xs : []) })
    }
  }
  return out
}
