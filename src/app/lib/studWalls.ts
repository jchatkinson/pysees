import type { FloorTransferSpec, WallChordSpec, WallLayoutSpec, WallShearLawSpec } from '@/app/carapace/wasm/carapace_wasm'
import type { ModelWrite } from '@/app/lib/modelWrite'
import type { ElementEntity, Model } from '@/app/types/model'
import { wallPiers } from '@/app/lib/studBuilding'
import { ModelDraft } from '@/app/lib/modelWrite'
import { applyFraming, guessFraming, lumberScale, type OpeningFraming, type WallFraming } from '@/app/lib/lumber'

/** A `studWall` element's args: its layout and, for each node after the four corners, the chord and wall-local x of that station. */
export interface StudWallArgs { label?: string; layout: WallLayoutSpec; stations: { chord: WallChordSpec; x: number }[]; /** Members as lumber (PySees only; the layout's EA / EI are computed from it). */ framing?: WallFraming }
/** A `floorLoad` pattern child: a one-way floor whose reactions load its support walls (Carapace's `floorLoads` row, walls by element id). */
export interface FloorLoadArgs extends Omit<FloorTransferSpec, 'pattern' | 'supports'> { supports: (Omit<FloorTransferSpec['supports'][number], 'wall'> & { wall: number })[] }

export const isStudWall = (eleType: string) => eleType === 'studWall'
export const studWallArgs = (args: Record<string, unknown>) => args as unknown as StudWallArgs

// ── Editing a wall ───────────────────────────────────────────────────────────

type V3 = [number, number, number]
const xyz = (c: number[]): V3 => [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]

/** A wall's frame from its corner nodes: origin c0, unit x (c0→c1), unit y (c0→c3), length and top height (to the exterior top row). */
export function studWallFrame(model: Pick<Model, 'nodes'>, e: ElementEntity): { o: V3; ex: V3; ey: V3; L: number; H: number } | null {
  const c = e.nodes.slice(0, 4).map((id) => model.nodes.get(id)?.coords)
  if (c.length < 4 || c.some((p) => !p)) return null
  const [p0, p1, , p3] = c.map((p) => xyz(p!))
  const dx = p1.map((v, k) => v - p0[k]), dy = p3.map((v, k) => v - p0[k])
  const L = Math.hypot(...dx), H = Math.hypot(...dy)
  return L > 0 && H > 0 ? { o: p0, ex: dx.map((v) => v / L) as V3, ey: dy.map((v) => v / H) as V3, L, H } : null
}

/** Pier ends (the king studs either side of every full-height run), where hold-downs go. */
export const pierEnds = (layout: WallLayoutSpec) => wallPiers(layout).flatMap((p) => [p.start, p.end])

/** Whether a node is used by anything other than the given element: another element, a constraint, a support, a mass or a nodal load. */
function usedElsewhere(model: Model, node: number, except: number): boolean {
  for (const e of model.elements.values()) if (e.id !== except && e.nodes.includes(node)) return true
  for (const c of model.mpConstraints.values()) {
    const a = c.args
    if (Number(a.rNodeTag) === node || Number(a.cNodeTag) === node || ((a.cNodeTags as number[] | undefined) ?? []).map(Number).includes(node)) return true
  }
  if (model.fixes.has(node) || model.masses.has(node)) return true
  for (const p of model.patterns.values()) for (const ch of p.children) if (ch.kind !== 'eleLoad' && ch.kind !== 'floorLoad' && Number(ch.args.nodeTag) === node) return true
  return false
}

/** Layout problems Carapace would reject, in words (empty when the layout is usable for a wall of length `L`). */
export function studWallLayoutProblems(layout: WallLayoutSpec, L: number): string[] {
  const out: string[] = []
  const tol = 1e-9 * L
  const xs = layout.studs.map((s) => s.x)
  if (xs.some((x) => x < -tol || x > L + tol)) out.push('Every stud must lie on the wall (0 ≤ x ≤ length).')
  if (!xs.some((x) => Math.abs(x) <= tol) || !xs.some((x) => Math.abs(x - L) <= tol)) out.push('The wall needs end studs at x = 0 and x = length.')
  if (layout.studs.some((s) => !(s.ea > 0))) out.push('Stud EA must be positive.')
  for (const o of layout.openings ?? []) {
    if (!(o.x0 < o.x1) || o.x0 < -tol || o.x1 > L + tol) out.push(`Opening ${o.x0}–${o.x1} must have x0 < x1 within the wall.`)
    if (!(o.headHeight > 0) || o.headHeight > layout.height) out.push(`Opening ${o.x0}–${o.x1}: the head must be above the base and no higher than the framing.`)
    if (![o.x0, o.x1].every((x) => xs.some((s) => Math.abs(s - x) <= tol))) out.push(`Opening ${o.x0}–${o.x1} needs studs at both edges.`)
  }
  const open = [...(layout.openings ?? [])].sort((a, b) => a.x0 - b.x0)
  for (let i = 0; i + 1 < open.length; i++) if (open[i + 1].x0 < open[i].x1 - tol) out.push('Openings must not overlap.')
  if (!wallPiers(layout).length) out.push('The wall has no full-height pier (two full-height studs not separated by an opening).')
  const law = layout.sheathing?.law
  if (law?.kind === 'linear' && !(law.ga > 0)) out.push('Sheathing Ga must be positive.')
  if (law?.kind === 'o86' && !(law.bv > 0 && law.nailSpacing > 0 && law.nailDiameter > 0)) out.push('O86 sheathing needs positive Bv, nail spacing and nail diameter.')
  return out
}

/**
 * Give a wall a new layout (same length and heights) and rebuild its chord stations: the top row has a station at every stud and pier end,
 * the bottom chord one at every pier end plus any existing bottom station something else still uses (a link to the wall below).
 * Stations at an unchanged x keep their node; new ones get new nodes (never merged with a neighbour's coincident node); dropped station
 * nodes are deleted unless something else uses them (`kept`). New pier ends get no hold-down (see `unanchoredPierEnds`).
 */
export function rebuildStudWall(model: Model, id: number, layout: WallLayoutSpec, framing?: WallFraming): { model: Model; kept: number[]; added: number[] } {
  const e = model.elements.get(id)
  const f = e && studWallFrame(model, e)
  if (!e || !f) return { model, kept: [], added: [] }
  const a = studWallArgs(e.args)
  const L = f.L, tol = 1e-9 * L
  const inner = (xs: number[]) => [...xs].sort((p, q) => p - q).filter((x, i, s) => x > tol && x < L - tol && (i === 0 || x - s[i - 1] > tol))
  const old = a.stations.map((s, i) => ({ ...s, node: e.nodes[4 + i] }))
  const tops = inner([...layout.studs.map((s) => s.x), ...pierEnds(layout)])
  // A bearing wall's pier ends are held down inside the element: bottom stations only where something else still uses one.
  const bottoms = inner([...(layout.bearing ? [] : pierEnds(layout)), ...old.filter((s) => s.chord === 'bottom' && usedElsewhere(model, s.node, id)).map((s) => s.x)])
  const draft = new ModelDraft(model)
  let m = model
  const added: number[] = []
  const stationNode = (chord: WallChordSpec, x: number) => {
    const hit = old.find((s) => s.chord === chord && Math.abs(s.x - x) <= tol)
    if (hit) return hit.node
    const node = m.nextIds.node
    const y = chord === 'top' ? f.H : 0
    m = draft.apply({ kind: 'node', entity: { id: node, coords: [0, 1, 2].slice(0, model.config?.ndm ?? 3).map((k) => Number((f.o[k] + f.ex[k] * x + f.ey[k] * y).toPrecision(12))) } }).model
    added.push(node)
    return node
  }
  const stations = [...tops.map((x) => ({ chord: 'top' as const, x })), ...bottoms.map((x) => ({ chord: 'bottom' as const, x }))]
  const nodes = [...e.nodes.slice(0, 4), ...stations.map((s) => stationNode(s.chord, s.x))]
  const args: StudWallArgs = { ...a, layout, stations, ...(framing ? { framing } : {}) }
  m = draft.apply({ kind: 'element', entity: { ...e, nodes, args: args as unknown as Record<string, unknown> } }).model
  const kept: number[] = []
  for (const s of old) {
    if (nodes.includes(s.node)) continue
    if (usedElsewhere(m, s.node, id)) { kept.push(s.node); continue }
    const next = new Map(m.nodes); next.delete(s.node); m = { ...m, nodes: next }
  }
  return { model: m, kept, added }
}

/**
 * What a bearing wall (`layout.bearing`) stands on, found from the model each time it is compiled or exported (docs: Carapace
 * `docs/stud-wall-bearing.md`): the nodes on its bottom line (plan offset and elevation within tolerance, any x) that are supports
 * (a fix restraining the vertical), the top row of another stud wall (corners and top stations) or a node of a beam-column or truss. It keeps
 * those within the wall and the nearest one beyond each end; where several meet at one point it keeps only those of walls in its own
 * plane when there are any (walls are designed as independent planes, so a corner doesn't bear on the perpendicular wall). `error` when an end has nothing at or beyond it; `gaps` lists spans between
 * consecutive base positions longer than three stud spaces with a stud or jack inside, unless both ends are supports (the bearing treats
 * the sandwich as rigid across them). The viewport also draws a bearing wall's bottom through these nodes (fixes left out).
 */
export function wallBaseNodes(model: Pick<Model, 'nodes' | 'elements' | 'fixes'>, e: ElementEntity): { nodes: { x: number; node: number }[]; error?: string; gaps: [number, number][] } {
  const f = studWallFrame(model, e)
  const a = studWallArgs(e.args)
  if (!f || !a.layout) return { nodes: [], error: 'has missing corner nodes', gaps: [] }
  const tol = 1e-6 * Math.max(1, f.L, f.H)
  const own = new Set(e.nodes)
  const candidates = new Set<number>(), fixed = new Set<number>(), inPlane = new Set<number>()
  for (const [id, fix] of model.fixes) if (fix.dofs.includes(3)) { candidates.add(id); fixed.add(id) }
  for (const w of model.elements.values()) {
    if (w.id === e.id) continue
    if (isStudWall(w.eleType)) {
      const wa = studWallArgs(w.args), wf = studWallFrame(model, w), same = !!wf && Math.abs(wf.ex[0] * f.ex[0] + wf.ex[1] * f.ex[1] + wf.ex[2] * f.ex[2]) > 1 - 1e-9
      ;[w.nodes[2], w.nodes[3], ...wa.stations.flatMap((s, i) => (s.chord === 'top' ? [w.nodes[4 + i]] : []))].forEach((n) => { candidates.add(n); if (same) inPlane.add(n) })
    }
    else if (/BeamColumn$/i.test(w.eleType) || /^truss$/i.test(w.eleType)) w.nodes.forEach((n) => candidates.add(n))
    else if (w.eleType === 'joistFloor' && Array.isArray(w.args.standing)) (w.args.standing as number[]).forEach((n) => candidates.add(n)) // derived, `lib/joistFloors.ts`
  }
  const on: { x: number; node: number }[] = []
  for (const id of candidates) {
    const c = model.nodes.get(id)?.coords
    if (!c || own.has(id)) continue
    const r = xyz(c).map((v, k) => v - f.o[k])
    const x = r[0] * f.ex[0] + r[1] * f.ex[1] + r[2] * f.ex[2], y = r[0] * f.ey[0] + r[1] * f.ey[1] + r[2] * f.ey[2]
    const off = Math.hypot(...r.map((v, k) => v - f.ex[k] * x - f.ey[k] * y))
    if (Math.abs(y) <= tol && off <= tol) on.push({ x: Math.abs(x) <= tol ? 0 : Math.abs(x - f.L) <= tol ? f.L : x, node: id })
  }
  on.sort((p, q) => p.x - q.x || p.node - q.node)
  // Walls are designed as independent planes: where several nodes meet at one point (two walls' corners, a beam on a corner), a wall
  // bears only on the wall below in its own plane when there is one there, not on a perpendicular wall's corner.
  for (let i = on.length - 1; i >= 0; i--) if (!inPlane.has(on[i].node) && on.some((q) => q !== on[i] && Math.abs(q.x - on[i].x) <= tol && inPlane.has(q.node))) on.splice(i, 1)
  const inside = on.filter((p) => p.x >= -tol && p.x <= f.L + tol)
  const before = on.filter((p) => p.x < -tol), after = on.filter((p) => p.x > f.L + tol)
  const nodes = [...(inside.some((p) => p.x <= tol) || !before.length ? [] : before.filter((p) => p.x === before[before.length - 1].x)), ...inside, ...(inside.some((p) => p.x >= f.L - tol) || !after.length ? [] : after.filter((p) => p.x === after[0].x))]
  const where = a.label ? ` (${a.label})` : ''
  if (!nodes.length || nodes[0].x > tol || nodes[nodes.length - 1].x < f.L - tol) {
    const span = nodes.length ? `x = ${Number(nodes[0].x.toPrecision(6))} to ${Number(nodes[nodes.length - 1].x.toPrecision(6))}` : 'nowhere'
    return { nodes, error: `stands on nothing along part of its length${where}: a support, the top of a wall or a beam is under it only ${span} of 0 to ${Number(f.L.toPrecision(6))}`, gaps: [] }
  }
  const xs = [...new Set(a.layout.studs.map((s) => s.x))].sort((p, q) => p - q)
  const spaces = xs.slice(1).map((x, i) => x - xs[i]).sort((p, q) => p - q)
  const typical = spaces[Math.floor(spaces.length / 2)] ?? f.L
  const bearing = [...xs.filter((x) => !(a.layout.openings ?? []).some((o) => x > o.x0 && x < o.x1)), ...(a.layout.openings ?? []).flatMap((o) => [o.x0, o.x1])]
  const gaps: [number, number][] = []
  for (let i = 0; i + 1 < nodes.length; i++) {
    const [x0, x1] = [nodes[i].x, nodes[i + 1].x]
    // Between two supports the ground is rigid, so the interpolation is exact.
    const support = (x: number) => nodes.some((n) => Math.abs(n.x - x) <= tol && fixed.has(n.node))
    if (x1 - x0 > 3 * typical + tol && !(support(x0) && support(x1)) && bearing.some((x) => x > x0 + tol && x < x1 - tol)) gaps.push([x0, x1])
  }
  return { nodes, gaps }
}

/** Pier ends of a wall with no hold-down: the bottom node there (a corner or a station) is used by nothing but the wall, so uplift is free. */
export function unanchoredPierEnds(model: Model, e: ElementEntity): number[] {
  const f = studWallFrame(model, e)
  if (!f || studWallArgs(e.args).layout?.bearing?.holdDown) return []
  const a = studWallArgs(e.args), tol = 1e-9 * f.L
  const bottomAt = (x: number) => (Math.abs(x) <= tol ? e.nodes[0] : Math.abs(x - f.L) <= tol ? e.nodes[1] : e.nodes[4 + a.stations.findIndex((s) => s.chord === 'bottom' && Math.abs(s.x - x) <= tol)])
  return pierEnds(a.layout).filter((x) => { const n = bottomAt(x); return n === undefined || !usedElsewhere(model, n, e.id) })
}

// ── Drawing walls ────────────────────────────────────────────────────────────

/** A linear `Anchorage` (no slack) with this tension and bearing stiffness: an identical existing one, else a new one written to `batch`. */
export function holdDownMaterial(batch: { model: Model; writeRaw: (w: ModelWrite) => void }, h: { tension: number; k: number }): number {
  const found = [...batch.model.materials.values()].find((m) => m.matType === 'Anchorage' && m.args.tension === h.tension && Number(m.args.slack ?? 0) === 0 && m.args.bearing === 'linear' && m.args.k === h.k)
  if (found) return found.id
  const id = batch.model.nextIds.material
  batch.writeRaw({ kind: 'material', entity: { id, kind: 'uniaxial', matType: 'Anchorage', args: { matTag: id, matType: 'Anchorage', tension: h.tension, slack: 0, bearing: 'linear', k: h.k }, usage: 'force-deformation' } })
  return id
}

/** An opening for `drawStudWall`, in wall-local x; a window's `sill` is drawing-only. Lumber defaults: (2) 2x10 header, double jacks. */
export interface DrawnOpening { x0: number; x1: number; head: number; door: boolean; sill?: number; header?: string; headerPlies?: number; jackPlies?: number }

/** What the wall tool draws: a layout recipe (regular studs from the start corner) plus the hold-down material at pier ends. */
export interface StudWallTemplate {
  spacing: number; studEa: number; endEa: number
  topEa: number; topEi?: number; topDistribution: 'beam' | 'direct'; bottomEa: number; bottomEi: number
  law: WallShearLawSpec
  /** Floor zone at the top (depth taken out of the storey height), or none. */
  floor?: { depth: number; ga: number; rimEa: number }
  /** `Anchorage` material id for hold-downs at pier ends; none leaves them unanchored (unless `holdDown` is set). */
  anchorage?: number
  /** A hold-down (tension stiffness, bearing stiffness `k`; optional `slack`, and `qr` for O86 crushing in place of linear bearing) when
   * `anchorage` isn't set: the wall then bears on whatever is below it (`layout.bearing`: `k` per stud vertically and along the wall, the
   * hold-down at pier ends, all inside the element; no links). The linked path below uses only `tension` and `k`. */
  holdDown?: { tension: number; k: number; slack?: number; qr?: number }
  /** Members as lumber (no openings); when set, a drawn wall's EAs come from it. */
  framing?: WallFraming
}

/** A wall's recipe, for drawing more like it: its most common stud spacing, its EAs, chords, sheathing, floor zone and hold-down material. */
export function studWallTemplateOf(model: Model, e: ElementEntity): StudWallTemplate | null {
  const l = studWallArgs(e.args).layout
  if (!l?.studs.length) return null
  const xs = l.studs.map((s) => s.x).sort((a, b) => a - b)
  const gaps = xs.slice(1).map((x, i) => Number((x - xs[i]).toPrecision(9)))
  const spacing = [...gaps.reduce((m, g) => m.set(g, (m.get(g) ?? 0) + 1), new Map<number, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? l.length
  const interior = l.studs.filter((s) => s.x > 0 && s.x < l.length)
  const studEa = [...interior.reduce((m, s) => m.set(s.ea, (m.get(s.ea) ?? 0) + 1), new Map<number, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? l.studs[0].ea
  // The hold-down: the wall's own bearing law, else an Anchorage material on a zero-length at one of the wall's bottom nodes.
  let anchorage: number | undefined
  const hd = l.bearing?.holdDown
  const holdDown = hd && l.bearing ? { tension: hd.tension, k: l.bearing.kv, ...(hd.slack ? { slack: hd.slack } : {}), ...(hd.bearing.kind === 'o86Crush' ? { qr: hd.bearing.qr } : {}) } : undefined
  for (const z of model.elements.values()) {
    if (holdDown) break
    if (z.eleType !== 'zeroLength' || !z.nodes.some((n) => n === e.nodes[0] || n === e.nodes[1])) continue
    anchorage = ((z.args.mat as number[] | undefined) ?? []).map(Number).find((m) => model.materials.get(m)?.matType === 'Anchorage')
    if (anchorage !== undefined) break
  }
  return {
    spacing, studEa, endEa: l.studs.find((s) => s.x === 0)?.ea ?? studEa, topEa: l.topEa, topEi: l.topEi, topDistribution: l.topDistribution, bottomEa: l.bottomEa, bottomEi: l.bottomEi,
    law: l.sheathing?.law ?? { kind: 'linear', ga: 1 }, floor: l.floor ? { ...l.floor } : undefined, anchorage, ...(holdDown ? { holdDown } : {}),
    framing: { ...(studWallArgs(e.args).framing ?? guessFraming(l, lumberScale(model.config?.units, l.height), model.config?.units ? !['in', 'ft'].includes(model.config.units.length) : true)), posts: undefined, openings: [] },
  }
}

/** A plain layout (no openings) for a wall `length` long with `height` of framing: studs from the start corner at the template's spacing. */
export function templateLayout(t: StudWallTemplate, length: number, height: number): WallLayoutSpec {
  const xs = [0]
  for (let x = t.spacing; x < length - 1e-6 * length; x += t.spacing) xs.push(Number(x.toPrecision(12)))
  xs.push(length)
  return {
    length, height, studs: xs.map((x) => ({ x, ea: x === 0 || x === length ? t.endEa : t.studEa })), topEa: t.topEa, topEi: t.topEi, topDistribution: t.topDistribution,
    bottomEa: t.bottomEa, bottomEi: t.bottomEi, openings: [], sheathing: { law: t.law }, foundation: false, ...(t.floor ? { floor: { ...t.floor } } : {}),
  }
}

/**
 * Draw one stud wall in plan from `a` to `b` (z ignored), spanning `z0` to `z1`, on its own corner and station nodes (walls never share nodes).
 * With a `holdDown` (and no `anchorage` material) the wall bears on what is below it: `layout.bearing` holds the stud bearing and the
 * hold-down law, the compiler finds the nodes it stands on (`wallBaseNodes`), and on the lowest level the wall gets supports at its two ends.
 * With an `anchorage` material it is linked as before: at each pier end a zero-length with the anchorage vertically and an equalDOF along
 * the wall to the top node of a stud wall (or a beam-column's node) right below, or on the lowest level to a new fixed ground node.
 * Returns the wall's id, or null when it has no length or height.
 * `extra` adds openings (framed from the template's lumber, which it then needs), studs at given x (e.g. under the pier ends of a wall
 * above) and posts (stud packs of some plies at given x, e.g. under a beam; they need the lumber too).
 */
export function drawStudWall(batch: { model: Model; writeRaw: (w: ModelWrite) => void }, a: number[], b: number[], z0: number, z1: number, t: StudWallTemplate, label?: string, extra?: { openings?: DrawnOpening[]; studs?: number[]; posts?: { x: number; plies: number }[] }): number | null {
  const dx = b[0] - a[0], dy = (b[1] ?? 0) - (a[1] ?? 0), L = Number(Math.hypot(dx, dy).toPrecision(12)), Htop = z1 - z0
  const depth = t.floor?.depth ?? 0
  if (!(L > 0) || !(Htop - depth > 0)) return null
  const ex = [dx / L, dy / L]
  const plain = templateLayout(t, L, Htop - depth)
  const ops = (extra?.openings ?? []).filter((o) => o.x0 >= 0 && o.x1 <= L && o.x1 > o.x0)
  if (ops.length && !t.framing) throw new Error('drawStudWall: openings need the template\'s lumber framing')
  const posts = (extra?.posts ?? []).filter((p) => p.x > 0 && p.x < L)
  if (posts.length && !t.framing) throw new Error('drawStudWall: posts need the template\'s lumber framing')
  if (ops.length || extra?.studs?.length || posts.length) {
    const xs = [...plain.studs.map((s) => s.x), ...ops.flatMap((o) => [o.x0, o.x1]), ...[...(extra?.studs ?? []), ...posts.map((p) => p.x)].filter((x) => x > 0 && x < L)].sort((p, q) => p - q)
    plain.studs = xs.filter((x, i) => i === 0 || x - xs[i - 1] > 1e-9 * L).map((x) => ({ x, ea: x === 0 || x === L ? t.endEa : t.studEa }))
    plain.openings = ops.map((o) => ({ x0: o.x0, x1: o.x1, headHeight: o.head, headerEi: 0, jackEa: 0, door: o.door }))
  }
  const framing = t.framing && { ...t.framing, ...(posts.length ? { posts } : {}), openings: ops.map((o): OpeningFraming => ({ header: o.header ?? '2x10', headerPlies: o.headerPlies ?? 2, jackPlies: o.jackPlies ?? 2, ...(o.sill !== undefined && !o.door ? { sill: o.sill } : {}) })) }
  const framed = framing ? applyFraming(plain, framing, lumberScale(batch.model.config?.units, Htop)) : plain
  // With a hold-down and no anchorage material, the wall bears on what is below it (Carapace `bearing`): no links, no pier-end stations.
  const bearing = t.anchorage === undefined && t.holdDown
  const layout: WallLayoutSpec = bearing ? { ...framed, bearing: { kv: bearing.k, kh: bearing.k, holdDown: { tension: bearing.tension, slack: bearing.slack ?? 0, bearing: bearing.qr ? { kind: 'o86Crush', qr: bearing.qr } : { kind: 'linear', k: bearing.k } } } } : framed
  const at = (x: number, z: number) => [a[0] + ex[0] * x, (a[1] ?? 0) + ex[1] * x, z].map((v) => Number(v.toPrecision(12)))
  const newNode = (p: number[]) => { const id = batch.model.nextIds.node; batch.writeRaw({ kind: 'node', entity: { id, coords: p } }); return id }
  // Top nodes of existing walls (and their planes), looked up before this wall adds its own; beam-column nodes too (a wall on a beam or
  // a cantilevered joist).
  const tol = 1e-6 * Math.max(1, L, Math.abs(z1))
  const tops: { node: number; p: number[] }[] = []
  for (const w of batch.model.elements.values()) {
    if (/BeamColumn$/i.test(w.eleType)) { for (const id of w.nodes) { const c = batch.model.nodes.get(id)?.coords; if (c) tops.push({ node: id, p: c }) } continue }
    if (!isStudWall(w.eleType)) continue
    const wa = studWallArgs(w.args)
    const ids = [w.nodes[2], w.nodes[3], ...wa.stations.flatMap((s, i) => (s.chord === 'top' ? [w.nodes[4 + i]] : []))]
    for (const id of ids) { const c = batch.model.nodes.get(id)?.coords; if (c) tops.push({ node: id, p: c }) }
  }
  const lowest = Math.min(z0, ...[...batch.model.nodes.values()].map((n) => n.coords[2] ?? 0))
  const corners = [newNode(at(0, z0)), newNode(at(L, z0)), newNode(at(L, z1)), newNode(at(0, z1))]
  const inner = (xs: number[]) => [...new Set(xs)].sort((p, q) => p - q).filter((x) => x > 1e-9 * L && x < L - 1e-9 * L)
  const ends = pierEnds(layout)
  const stations = [...inner([...layout.studs.map((s) => s.x), ...ends]).map((x) => ({ chord: 'top' as const, x })), ...(bearing ? [] : inner(ends).map((x) => ({ chord: 'bottom' as const, x })))]
  const stationNodes = stations.map((s) => newNode(at(s.x, s.chord === 'top' ? z1 : z0)))
  const id = batch.model.nextIds.element
  const args: StudWallArgs = { ...(label ? { label } : {}), layout, stations, ...(framing ? { framing } : {}) }
  batch.writeRaw({ kind: 'element', entity: { id, eleType: 'studWall', nodes: [...corners, ...stationNodes], args: args as unknown as Record<string, unknown> } })
  if (bearing) {
    // On the lowest level it stands on two supports at its ends (an existing support at the point is reused); above, on whatever the
    // compiler finds under it (`wallBaseNodes`).
    if (z0 > lowest + tol) return id
    for (const x of [0, L]) {
      const p = at(x, z0)
      const found = [...batch.model.fixes.values()].find((f) => f.dofs.includes(3) && batch.model.nodes.get(f.nodeId)?.coords.every((v, k) => Math.abs(v - (p[k] ?? 0)) <= tol))
      if (!found) batch.writeRaw({ kind: 'fix', entity: { nodeId: newNode(p), dofs: [1, 2, 3, 4, 5, 6] } })
    }
    return id
  }
  const anchorage = t.anchorage ?? (t.holdDown && holdDownMaterial(batch, t.holdDown))
  if (anchorage === undefined || !batch.model.materials.has(anchorage)) return id
  const bottomAt = (x: number) => (x <= 1e-9 * L ? corners[0] : x >= L - 1e-9 * L ? corners[1] : stationNodes[stations.findIndex((s) => s.chord === 'bottom' && Math.abs(s.x - x) <= 1e-9 * L)])
  const planDofs = [1, 2] // both plan translations: the wall's base moves with the floor below
  let stiff: number | undefined
  for (const x of ends) {
    const node = bottomAt(x), p = at(x, z0)
    const below = tops.find((q) => q.p.every((v, k) => Math.abs(v - (p[k] ?? 0)) <= tol))
    if (below) {
      batch.writeRaw({ kind: 'element', entity: { id: batch.model.nextIds.element, eleType: 'zeroLength', nodes: [below.node, node], args: { mat: [anchorage], dir: [3] } } })
      batch.writeRaw({ kind: 'mpConstraint', entity: { id: batch.model.nextIds.mpConstraint, kind: 'equalDOF', args: { rNodeTag: below.node, cNodeTag: node, dofs: planDofs } } })
    } else if (z0 <= lowest + tol) {
      if (stiff === undefined) {
        stiff = [...batch.model.materials.values()].find((m) => m.matType === 'Elastic' && Number(m.args.e ?? m.args.E) === 1e12)?.id
        if (stiff === undefined) { stiff = batch.model.nextIds.material; batch.writeRaw({ kind: 'material', entity: { id: stiff, kind: 'uniaxial', matType: 'Elastic', args: { matTag: stiff, matType: 'Elastic', e: 1e12 }, usage: 'force-deformation' } }) }
      }
      const ground = newNode(p)
      batch.writeRaw({ kind: 'fix', entity: { nodeId: ground, dofs: [1, 2, 3, 4, 5, 6] } })
      batch.writeRaw({ kind: 'element', entity: { id: batch.model.nextIds.element, eleType: 'zeroLength', nodes: [ground, node], args: { mat: [stiff, stiff, anchorage], dir: [1, 2, 3] } } })
    }
  }
  return id
}
