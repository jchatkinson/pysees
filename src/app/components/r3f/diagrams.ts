import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import { DEFAULT_SCENE_STYLE, rgbOf } from '@/app/lib/sceneStyle'
import type { DiagramLabel, DiagramResult } from './displayBuffers'
import { memberSpan, wallPoint, type SceneIndex, type WallChords } from './sceneIndex'
import { readWallHeaders, readWallMembers, type WallMemberForce } from '@/app/lib/studBuilding'
import { wallPierForces, type WallResultsMode } from '@/app/lib/studWallPierForces'
import { joistBearings, joistDiagrams, readJoists, segmentMoment, type JoistPiece } from '@/app/lib/joistFloors'

/** A joist floor's joist lines at its level (`withJoistFloors`), for drawing its recorded joists. */
export interface JoistFloorLines { id: number; z: number; spacing: number; joists: JoistPiece[] }
/** Pieces each joist segment's diagram is drawn in (the moment is a parabola under load). */
export const JOIST_SEGMENT_STEPS = 8
/** Fill bars a set of joist floors needs in the My and Vz views (an Overall diagram can have up to twice as many segments as its joists). */
export const joistDiagramBars = (floors: Pick<JoistFloorLines, 'joists'>[]) => 2 * (JOIST_SEGMENT_STEPS + 1) * floors.reduce((n, f) => n + f.joists.reduce((k, p) => k + p.segs.length, 0), 0)

/** In 2D `shear` and `moment` are V and M in the plane; in 3D they are Vy and Mz (bending in the local x–y plane), with `shearZ`/`momentY` the x–z plane and `torsion` T. */
export type DiagramKind = 'axial' | 'shear' | 'shearZ' | 'torsion' | 'moment' | 'momentY'

export interface DiagramArrays {
  fill: Float32Array
  fillColor: Float32Array
  lines: Float32Array
}

/** Diagram fill colours (`lib/sceneStyle.ts` positive / negative), as 0–1 RGB. */
export interface DiagramColors { positive: number[]; negative: number[] }
const DEFAULT_COLORS: DiagramColors = { positive: rgbOf(DEFAULT_SCENE_STYLE.colors.positive), negative: rgbOf(DEFAULT_SCENE_STYLE.colors.negative) }

/** Uniform load on a member, force/length in its local axes: `wx` along the member, `wy` (and in 3D `wz`) transverse. */
export interface MemberLoad { wx: number; wy: number }

/**
 * Internal force in one bending plane of a member from its true end forces on the element (local frame, i end:
 * `fx`, `fy`, `mz`, which already include the load's fixed-end effect) and the uniform load it carries, at
 * distance `x` from i. Free body of the part from i to the cut, so these hold for any end-force sign the solver uses:
 *   N = -(fx + wx x)           (tension positive)
 *   V = fy + wy x              (sum of transverse forces left of the cut, up positive)
 *   M = -mz + fy x + wy x^2/2  (sagging positive)
 * With no load these are the linear interpolation of the end forces; with one, V stays linear but M is a parabola
 * (and N linear), which interpolating the end values would miss.
 */
export function sectionForces(fx: number, fy: number, mz: number, load: MemberLoad, x: number): { n: number; v: number; m: number } {
  return { n: -(fx + load.wx * x), v: fy + load.wy * x, m: -mz + fy * x + (load.wy * x * x) / 2 }
}

/** Recorded component names (compileInputV1): the in-plane shear and moment at end i, and the j-end global force of a truss. */
const FORCE_LABELS = {
  2: { vy: 'Vi', mz: 'Mi', truss: ['Nj', 'Vj'] },
  3: { vy: 'Vyi', mz: 'Mzi', truss: ['Fxj', 'Fyj', 'Fzj'] },
}

/**
 * Write N, V, M or T diagrams for every two-node beam-column (and axial for trusses) into `out`, drawn
 * on the undeformed geometry, offset along the member's local y (z for the x–z plane) by value x `scale` (moment on the
 * tension side). Output is compacted: only live triangles / segments are written, and the counts
 * are returned. Elements with no force recorder are skipped.
 * A loaded member's recorded load (`wx`/`wy`/`wz` columns, see `elementLoadLabels`) shapes the diagram between the ends,
 * and a moment diagram also labels its interior extremum (where shear crosses zero).
 */
export function fillDiagram(index: SceneIndex, layout: RunLayout, row: Float64Array, kind: DiagramKind, scale: number, out: DiagramArrays, walls: WallResultsMode = 'wall', floors: JoistFloorLines[] = [], colors: DiagramColors = DEFAULT_COLORS): DiagramResult {
  const POSITIVE_RGB = colors.positive, NEGATIVE_RGB = colors.negative
  const n = index.segmentsPerSpan
  const c = index.nodeCoords
  const names = FORCE_LABELS[index.ndm]
  const labels: DiagramLabel[] = []
  const values = new Float64Array(n + 1)
  let fv = 0 // fill floats written
  let lv = 0 // line floats written

  const vertex = (p: number[], rgb: number[]) => {
    out.fill[fv] = p[0]; out.fill[fv + 1] = p[1]; out.fill[fv + 2] = p[2]
    out.fillColor[fv] = rgb[0]; out.fillColor[fv + 1] = rgb[1]; out.fillColor[fv + 2] = rgb[2]
    fv += 3
  }
  const segment = (p: number[], q: number[]) => {
    out.lines[lv] = p[0]; out.lines[lv + 1] = p[1]; out.lines[lv + 2] = p[2]
    out.lines[lv + 3] = q[0]; out.lines[lv + 4] = q[1]; out.lines[lv + 5] = q[2]
    lv += 6
  }
  // Bending plane the diagram lives in: 'y' bends in local x–y (shear Vy, moment Mz), 'z' in x–z (Vz, My).
  const plane: 'y' | 'z' = kind === 'shearZ' || kind === 'momentY' ? 'z' : 'y'

  index.elementIds.forEach((id, e) => {
    const rows = index.elementNodes[e]
    const entry = layout.columns.force.get(id)
    const elementKind = index.elementKind[e]
    if (!entry || rows.length !== 2 || elementKind === 'other' || (elementKind === 'truss' && kind !== 'axial')) return
    // Along the deformable part (between any rigid end offsets), where the recorded end forces act.
    const span = memberSpan(index, e), p0 = span.a
    const [dx, dy, dz] = span.chord
    const len = span.length
    if (len < 1e-9) return
    const fr = index.elementFrames.subarray(e * 9, e * 9 + 9)
    const f = (label: string) => row[entry.offset + entry.labels.indexOf(label)]
    const has = (label: string) => entry.labels.includes(label)
    const load: MemberLoad = { wx: has('wx') ? f('wx') : 0, wy: has(plane === 'z' ? 'wz' : 'wy') ? f(plane === 'z' ? 'wz' : 'wy') : 0 }
    let interior: { x: number; value: number } | null = null

    if (elementKind === 'truss') {
      // Truss force is recorded in the global frame; axial force is the j-end force along the chord.
      const chord = [dx / len, dy / len, dz / len]
      values.fill(names.truss.reduce((sum, label, k) => sum + f(label) * chord[k], 0))
    } else if (kind === 'torsion') {
      values.fill(-f('Ti'))
    } else {
      // Plane z maps onto the x–y formulas with the shear force Vz and the moment -My (rotation about y is opposite in sense to about z).
      const fx = f('Ni'), fy = plane === 'z' ? f('Vzi') : f(names.vy), mz = plane === 'z' ? -f('Myi') : f(names.mz)
      for (let k = 0; k <= n; k++) {
        const s = sectionForces(fx, fy, mz, load, (k / n) * len)
        values[k] = kind === 'axial' ? s.n : kind === 'shear' || kind === 'shearZ' ? s.v : s.m
      }
      // Moment is extreme where shear is zero; label it when that falls inside the span and beats both ends.
      const xv = load.wy !== 0 ? -fy / load.wy : NaN
      if ((kind === 'moment' || kind === 'momentY') && xv > 1e-9 * len && xv < len * (1 - 1e-9)) {
        const value = sectionForces(fx, fy, mz, load, xv).m
        if (Math.abs(value) > Math.max(Math.abs(values[0]), Math.abs(values[n]))) interior = { x: xv, value }
      }
    }
    // Offset direction: the local axis of the bending plane for N, V and T, toward the tension side (against it, for sagging-positive M) for moment.
    const dir = kind === 'moment' || kind === 'momentY' ? -1 : 1
    const o = plane === 'z' ? 6 : 3
    const ox = fr[o] * dir * scale, oy = fr[o + 1] * dir * scale, oz = fr[o + 2] * dir * scale
    const base = (k: number) => [p0[0] + (k / n) * dx, p0[1] + (k / n) * dy, p0[2] + (k / n) * dz]
    const off = (p: number[], v: number) => [p[0] + v * ox, p[1] + v * oy, p[2] + v * oz]

    for (let k = 0; k < n; k++) {
      const va = values[k], vb = values[k + 1]
      const ba = base(k), bb = base(k + 1)
      const oa = off(ba, va), ob = off(bb, vb)
      segment(oa, ob)
      if (va * vb >= 0) {
        const rgb = (va + vb) >= 0 ? POSITIVE_RGB : NEGATIVE_RGB
        vertex(ba, rgb); vertex(oa, rgb); vertex(bb, rgb)
        vertex(oa, rgb); vertex(ob, rgb); vertex(bb, rgb)
      } else {
        // Sign change inside the span: split at the zero crossing so each side is one correctly coloured triangle.
        const t = va / (va - vb)
        const cz = [ba[0] + t * (bb[0] - ba[0]), ba[1] + t * (bb[1] - ba[1]), ba[2] + t * (bb[2] - ba[2])]
        const ra = va >= 0 ? POSITIVE_RGB : NEGATIVE_RGB
        const rb = vb >= 0 ? POSITIVE_RGB : NEGATIVE_RGB
        vertex(ba, ra); vertex(oa, ra); vertex(cz, ra)
        vertex(cz, rb); vertex(ob, rb); vertex(bb, rb)
      }
    }
    // Close the diagram at both ends.
    segment(base(0), off(base(0), values[0]))
    segment(base(n), off(base(n), values[n]))
    if (interior) labels.push({ position: off(base((interior.x / len) * n), interior.value) as [number, number, number], value: interior.value })
    labels.push({ position: off(base(0), values[0]) as [number, number, number], value: values[0] })
    labels.push({ position: off(base(n), values[n]) as [number, number, number], value: values[n] })
  })

  // Stud walls, in their own plane (offset along the wall). A bar at fraction u of the wall's length between heights v0 and v1 (fractions of
  // its corner height), from its bottom to its top value; `inward` draws |value| on `side` whatever the sign (the colour carries it).
  const wallBar = (w: WallChords, u: number, v0: number, v1: number, bottomValue: number, topValue: number, side: 1 | -1, inward: boolean, label: 'both' | 'bottom' | 'none') => {
    if (!Number.isFinite(bottomValue) || !Number.isFinite(topValue) || fv + 36 > out.fill.length || lv + 18 > out.lines.length) return
    const [r0, r1] = [w.bottom[0].r * 3, w.bottom[w.bottom.length - 1].r * 3]
    const len = Math.hypot(c[r1] - c[r0], c[r1 + 1] - c[r0 + 1], c[r1 + 2] - c[r0 + 2]) || 1
    const ex = [0, 1, 2].map((i) => (c[r1 + i] - c[r0 + i]) / len)
    const bottom = wallPoint(c, w, u, v0) as number[], top = wallPoint(c, w, u, v1) as number[]
    const off = (p: number[], v: number) => p.map((x, i) => x + ex[i] * side * (inward ? Math.abs(v) : v) * scale)
    const ob = off(bottom, bottomValue), ot = off(top, topValue)
    const rgb = (v: number) => (v >= 0 ? POSITIVE_RGB : NEGATIVE_RGB)
    if (bottomValue * topValue >= 0) {
      const col = rgb(bottomValue + topValue)
      vertex(bottom, col); vertex(ob, col); vertex(top, col)
      vertex(ob, col); vertex(ot, col); vertex(top, col)
    } else {
      const t = bottomValue / (bottomValue - topValue), cz = bottom.map((x, i) => x + t * (top[i] - x))
      vertex(bottom, rgb(bottomValue)); vertex(ob, rgb(bottomValue)); vertex(cz, rgb(bottomValue))
      vertex(cz, rgb(topValue)); vertex(ot, rgb(topValue)); vertex(top, rgb(topValue))
    }
    segment(bottom, ob); segment(ob, ot); segment(ot, top)
    if (label !== 'none') labels.push({ position: ob as [number, number, number], value: bottomValue })
    if (label === 'both' && topValue !== bottomValue) labels.push({ position: ot as [number, number, number], value: topValue })
  }

  // A header segment from u0 to u1 (fractions of the wall's length) at height v, offset up the wall by value × `flip` (−1 draws a sagging
  // moment below the header, on its tension side); labels carry the value itself.
  const wallSpan = (w: WallChords, u0: number, u1: number, v: number, a: number, b: number, flip: 1 | -1, label: boolean) => {
    if (!Number.isFinite(a) || !Number.isFinite(b) || fv + 36 > out.fill.length || lv + 18 > out.lines.length) return
    const p0 = wallPoint(c, w, u0, v) as number[], p1 = wallPoint(c, w, u1, v) as number[]
    const lo = wallPoint(c, w, u0, 0) as number[], hi = wallPoint(c, w, u0, 1) as number[]
    const h = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1, up = [0, 1, 2].map((i) => (hi[i] - lo[i]) / h)
    const off = (p: number[], val: number) => p.map((x, i) => x + up[i] * flip * val * scale)
    const oa = off(p0, a), ob = off(p1, b), rgb = (val: number) => (val >= 0 ? POSITIVE_RGB : NEGATIVE_RGB)
    if (a * b >= 0) {
      const col = rgb(a + b)
      vertex(p0, col); vertex(oa, col); vertex(p1, col)
      vertex(oa, col); vertex(ob, col); vertex(p1, col)
    } else {
      const t = a / (a - b), cz = p0.map((x, i) => x + t * (p1[i] - x))
      vertex(p0, rgb(a)); vertex(oa, rgb(a)); vertex(cz, rgb(a))
      vertex(cz, rgb(b)); vertex(ob, rgb(b)); vertex(p1, rgb(b))
    }
    segment(p0, oa); segment(oa, ob); segment(ob, p1)
    if (label) { labels.push({ position: oa as [number, number, number], value: a }); if (b !== a) labels.push({ position: ob as [number, number, number], value: b }) }
  }

  if ((kind === 'shearZ' || kind === 'momentY') && walls === 'members') {
    // Headers: shear or moment (sagging below) along each header segment, between the opening's edges and its cripples. A header bends
    // under gravity like a level beam drawn with vecxz = Z, whose vertical shear and moment are Vz and My, so it shows in those views.
    for (const w of index.studWalls) {
      const entry = layout.columns.studWall.get(index.elementIds[w.e])
      if (!entry) continue
      const hs = readWallHeaders(entry.labels, (k) => row[entry.offset + k]), tol = 1e-6 * w.length
      for (let i = 0; i + 1 < hs.length; i += 2) {
        const a = hs[i], b = hs[i + 1], o = w.openings.find((op) => a.x >= op.x0 - tol && b.x <= op.x1 + tol)
        if (!o) continue
        const [va, vb] = kind === 'shearZ' ? [a.shear, b.shear] : [a.moment, b.moment]
        wallSpan(w.chords, a.x / w.length, b.x / w.length, o.head / w.height, va, vb, kind === 'momentY' ? -1 : 1, true)
      }
    }
  } else if (kind === 'axial' && walls === 'members') {
    // Every framing member's axial force (tension positive) along its own line: full-height studs and posts bottom to top (they differ
    // by the sheathing's shear lag), jacks from the base to the head, cripples from the head to the framing top. Each wall labels only its
    // largest tension and compression.
    for (const w of index.studWalls) {
      const entry = layout.columns.studWall.get(index.elementIds[w.e])
      if (!entry) continue
      const members = readWallMembers(entry.labels, (k) => row[entry.offset + k])
      const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * w.length
      const head = (m: WallMemberForce) => w.openings.find((o) => (m.kind === 'jack' ? near(o.x0, m.x) || near(o.x1, m.x) : m.x > o.x0 && m.x < o.x1))?.head
      const ext = (m: WallMemberForce) => (Math.abs(m.bottom) >= Math.abs(m.top) ? m.bottom : m.top)
      const hi = members.reduce<WallMemberForce | null>((b, m) => (ext(m) > 0 && (!b || ext(m) > ext(b)) ? m : b), null)
      const lo = members.reduce<WallMemberForce | null>((b, m) => (ext(m) < 0 && (!b || ext(m) < ext(b)) ? m : b), null)
      for (const m of members) {
        const h = head(m)
        const [v0, v1] = m.kind === 'stud' || h === undefined ? [0, w.framing] : m.kind === 'jack' ? [0, h / w.height] : [h / w.height, w.framing]
        wallBar(w.chords, m.x / w.length, v0, v1, m.bottom, m.top, 1, false, m === hi || m === lo ? 'bottom' : 'none')
      }
    }
  } else if (kind === 'axial' || ((kind === 'shear' || kind === 'moment') && walls !== 'members')) for (const w of index.studWalls) {
    // Piers, as ETABS draws them (V and M in the wall's own plane, its V2 and M3): P, V or M up the pier's centroid line from its base to the framing top (the whole wall, or each
    // full-height segment between openings). Out-of-plane kinds don't apply.
    const entry = layout.columns.studWall.get(index.elementIds[w.e])
    if (!entry) continue
    for (const p of wallPierForces(w.layout, entry.labels, (k) => row[entry.offset + k], walls === 'piers' ? 'piers' : 'wall')) {
      const [b, t] = kind === 'axial' ? p.p : kind === 'shear' ? [p.v, p.v] : p.m
      wallBar(w.chords, p.xc / w.length, 0, w.framing, b, t, 1, false, 'both')
    }
  }

  const shown = floors.length ? new Set(index.elementIds) : null
  if (kind === 'momentY' || kind === 'shearZ') for (const f of floors) {
    // Joists bend under gravity like level beams (their Vz and My): each segment's moment `m + v·x − q x²/2` (a parabola, drawn in
    // steps through its peak) or shear `v − q x` along it, sagging moment below the floor and hogging above, shear up positive. Members
    // draws every joist, Segments one diagram per distinct joist framing, Overall the whole floor (`joistDiagrams`); the last two per unit
    // width, drawn spacing times as deep so they match a joist's size.
    const entry = layout.columns.joistFloor.get(f.id)
    if (!entry || !shown!.has(f.id)) continue
    const js = readJoists(f.joists, entry.labels, (k) => row[entry.offset + k])
    const value = kind === 'momentY' ? segmentMoment : (g: { v: number; q: number }, x: number) => g.v - g.q * x
    const peak = Math.max(0, ...js.map((j) => (kind === 'momentY' ? Math.max(Math.abs(j.maxMoment), Math.abs(j.minMoment)) : j.maxShear)))
    // Values under 1e-6 of the floor's largest are round-off (a simple span's support moment), drawn as zero.
    const perWidth = walls !== 'members', tidy = (v: number) => (Math.abs(v) > (1e-6 * peak) / (perWidth ? f.spacing : 1) ? v : 0), flip = (kind === 'momentY' ? -1 : 1) * (perWidth ? f.spacing : 1)
    // Members label the floor's governing values once; Segments and Overall each diagram's.
    let hi: { v: number; p: number[] } | null = null, lo: { v: number; p: number[] } | null = null
    const label = () => { for (const x of [hi, lo]) if (x) labels.push({ position: x.p as [number, number, number], value: x.v, ...(perWidth ? { perLength: true } : {}) }); hi = lo = null }
    for (const segs of joistDiagrams(js, walls === 'members' ? 'members' : walls === 'piers' ? 'segments' : 'overall')) {
      for (const g of segs) {
        if (!(g.len > 0)) continue
        const xs = Array.from({ length: JOIST_SEGMENT_STEPS + 1 }, (_, k) => (g.len * k) / JOIST_SEGMENT_STEPS)
        const top = (x: number) => { const r = x / g.len, v = tidy(value(g, x)); return { v, base: [g.a[0] + (g.b[0] - g.a[0]) * r, g.a[1] + (g.b[1] - g.a[1]) * r, f.z], tip: [g.a[0] + (g.b[0] - g.a[0]) * r, g.a[1] + (g.b[1] - g.a[1]) * r, f.z + flip * v * scale] } }
        // The moment's peak inside the segment (zero shear) is a station, so the curve and the label pass through it.
        const x0 = g.q !== 0 ? g.v / g.q : NaN
        if (kind === 'momentY' && x0 > 0 && x0 < g.len) xs.splice(xs.findIndex((x) => x > x0), 0, x0)
        const pts = xs.map(top)
        for (const pt of pts) {
          if (pt.v > 0 && (!hi || pt.v > hi.v)) hi = { v: pt.v, p: pt.tip }
          if (pt.v < 0 && (!lo || pt.v < lo.v)) lo = { v: pt.v, p: pt.tip }
        }
        if (pts.every((pt) => pt.v === 0)) continue
        segment(pts[0].base, pts[0].tip); segment(pts[pts.length - 1].tip, pts[pts.length - 1].base)
        for (let k = 0; k + 1 < pts.length; k++) {
          if (fv + 18 > out.fill.length || lv + 6 > out.lines.length) break
          const [p, q] = [pts[k], pts[k + 1]], col = p.v + q.v >= 0 ? POSITIVE_RGB : NEGATIVE_RGB
          vertex(p.base, col); vertex(p.tip, col); vertex(q.base, col)
          vertex(p.tip, col); vertex(q.tip, col); vertex(q.base, col)
          segment(p.tip, q.tip)
        }
      }
      if (perWidth) label()
    }
    label()
  }

  if (kind === 'axial') for (const f of floors) {
    // What each joist floor delivers to its supports (compression, drawn up from the floor): Members a bar per joist bearing, its reaction,
    // labelled once per floor; Segments and Overall each support line's load per length along it (each joist's reaction over its width),
    // labelled once per line. Joists meeting at a support (two spans, a hinge) add up.
    const entry = layout.columns.joistFloor.get(f.id)
    if (!entry || !shown!.has(f.id)) continue
    const js = readJoists(f.joists, entry.labels, (k) => row[entry.offset + k])
    const byLine = new Map<number, { at: number[]; r: number; w: number }[]>()
    for (const b of joistBearings(f.joists, js)) {
      const pts = byLine.get(b.line) ?? [], same = pts.find((p) => Math.hypot(p.at[0] - b.at[0], p.at[1] - b.at[1]) <= 1e-6 * f.spacing)
      if (same) { same.r += b.r; same.w = Math.max(same.w, b.w) } else pts.push({ at: [b.at[0], b.at[1]], r: b.r, w: b.w })
      byLine.set(b.line, pts)
    }
    const perWidth = walls !== 'members', up = perWidth ? f.spacing : 1
    let lo: { v: number; p: number[] } | null = null
    const label = () => { if (lo) labels.push({ position: lo.p as [number, number, number], value: lo.v, ...(perWidth ? { perLength: true } : {}) }); lo = null }
    for (const pts of byLine.values()) {
      // Along the line: from its first bearing towards the farthest.
      const o = pts[0].at, far = pts.reduce((a, p) => (Math.hypot(p.at[0] - o[0], p.at[1] - o[1]) > Math.hypot(a.at[0] - o[0], a.at[1] - o[1]) ? p : a), pts[0])
      const len = Math.hypot(far.at[0] - o[0], far.at[1] - o[1]), d = len > 0 ? [(far.at[0] - o[0]) / len, (far.at[1] - o[1]) / len] : [1, 0]
      pts.sort((p, q) => (p.at[0] - o[0]) * d[0] + (p.at[1] - o[1]) * d[1] - ((q.at[0] - o[0]) * d[0] + (q.at[1] - o[1]) * d[1]))
      const val = (p: (typeof pts)[number]) => -(perWidth ? p.r / p.w : p.r)
      const point = (at: number[], v: number) => ({ v, base: [at[0], at[1], f.z], tip: [at[0], at[1], f.z - v * up * scale] })
      const quad = (p: ReturnType<typeof point>, q: ReturnType<typeof point>) => {
        if (fv + 18 > out.fill.length || lv + 6 > out.lines.length) return
        const col = p.v + q.v >= 0 ? POSITIVE_RGB : NEGATIVE_RGB
        vertex(p.base, col); vertex(p.tip, col); vertex(q.base, col); vertex(p.tip, col); vertex(q.tip, col); vertex(q.base, col)
        segment(p.tip, q.tip)
      }
      const track = (v: number, tip: number[]) => { if (v < 0 && (!lo || v < lo.v)) lo = { v, p: tip } }
      if (perWidth) {
        const ps = pts.map((p) => point(p.at, val(p)))
        if (ps.every((p) => p.v === 0)) continue
        ps.forEach((p) => track(p.v, p.tip))
        segment(ps[0].base, ps[0].tip); segment(ps[ps.length - 1].tip, ps[ps.length - 1].base)
        for (let k = 0; k + 1 < ps.length; k++) quad(ps[k], ps[k + 1])
        label()
      } else for (const p of pts) {
        // A bar a quarter of the joist's width each side of its bearing.
        const v = val(p), h = p.w / 4, a = point([p.at[0] - d[0] * h, p.at[1] - d[1] * h], v), b = point([p.at[0] + d[0] * h, p.at[1] + d[1] * h], v)
        if (v === 0) continue
        track(v, point(p.at, v).tip)
        segment(a.base, a.tip); segment(b.tip, b.base); quad(a, b)
      }
    }
    label()
  }

  return { fillVertices: fv / 3, lineSegments: lv / 6, labels }
}
