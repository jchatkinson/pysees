import type { ProjectState } from '@/app/lib/ops/types'
import { planElevation } from '@/app/lib/editor/viewSlice'
import { isStudWall, studWallArgs, studWallTemplateOf, type StudWallTemplate } from '@/app/lib/studWalls'
import { setOpening } from '@/app/lib/studWallOpenings'
import { applyFraming, GRADES, CUSTOM, lumberScale, SIZES, type WallFraming } from '@/app/lib/lumber'
import { isFloorAreaLoad, isJoistFloor, joistFloorArgs, type FloorAreaLoadArgs, type JoistFloorArgs } from '@/app/lib/floors'
import { defaultFloor, defaultWall, wallTemplateFrom, type WallLumber } from '@/app/lib/woodDefaults'
import type { Model } from '@/app/types/model'
import { S, fail, levelIndex, point, qty, unitsOf } from '../args'
import { opOut } from './build'
import type { AnyTool, Args } from '../types'
import { r6, resolveTarget, TARGET_SCHEMA } from '../args'
import { frameAt, resultsOf } from './results'
import { wallPierForces } from '@/app/lib/studWallPierForces'
import { wallLineTakedown } from '@/app/lib/studWallTakedown'
import { PIER_FORCES, PIER_VALUES, pierReader, wallPiers } from '@/app/lib/wallPiers'
import { mapSource } from '@/app/lib/resultsStorage/useResultFrame'
import { readWallMembers } from '@/app/lib/studBuilding'

const PLAN_POINT = { description: 'A plan point: [x, y] (model units or strings with units) or { grid: ["A", "1"], offset?: [dx, dy] }' }
const GRADE_KEYS = [...GRADES.map((g) => g.key), CUSTOM]
const SIZE_KEYS = SIZES.map((s) => s.key)

/** A plan point at elevation z. */
function planPoint(p: ProjectState, v: unknown, z: number, name: string): [number, number, number] {
  if (Array.isArray(v)) {
    if (v.length !== 2) fail(`${name}: a plan point is [x, y].`)
    return [qty(p.model, v[0], 'length', `${name}[0]`), qty(p.model, v[1], 'length', `${name}[1]`), z]
  }
  const q = point(p, v, name)
  return [q[0], q[1], z]
}

/** The story a level tops: its elevation and the one below (the base for the first). */
function story(p: ProjectState, level: unknown) {
  const i = levelIndex(p.layout.levels, level)
  return { i, top: planElevation(p.layout.levels, i), base: i === 0 ? 0 : planElevation(p.layout.levels, i - 1) }
}

const copies = (p: ProjectState, from: number, copyTo?: string[]) => (copyTo?.length ? { story: { from, to: [...new Set([from, ...copyTo.map((l) => levelIndex(p.layout.levels, l))])] } } : {})

function wallOf(m: Model, id: number) {
  const e = m.elements.get(id)
  if (!e || !isStudWall(e.eleType)) fail(`No stud wall ${id}.`)
  return e!
}

export const WOOD_TOOLS: AnyTool[] = [
  {
    name: 'draw_walls',
    description: 'Stud walls (wood light frame, Carapace-only; OpenSees export approximates them as shells) along plan lines, each spanning the story below level. A wall type: like an existing wall, or the default (2x6 S-P-F at 16 in, 3-ply ends, double top plate, Ga 2 kN/mm, 15 kN/mm hold-downs) with any of these changed. copyTo repeats on other levels.',
    input: S.obj({
      level: S.str('The level the walls reach (they stand on the level below, or the base)'),
      walls: S.arr(S.obj({ from: PLAN_POINT, to: PLAN_POINT }, ['from', 'to'])),
      like: S.int('Copy the type of this existing wall'),
      studSpacing: S.qty('stud spacing'), sheathingGa: S.qty('sheathing shear stiffness Ga (force per length)'), holdDownK: S.qty('hold-down tension stiffness (force per length)'), bearingK: S.qty('bearing stiffness'),
      floorDepth: S.qty('floor zone depth at the top (0 for none)'), floorGa: S.qty('floor zone Ga'),
      lumber: S.obj({ grade: S.str('Lumber grade', GRADE_KEYS), e: S.qty('E for a custom grade'), stud: S.str('Stud size', SIZE_KEYS), endPlies: S.int(), topPlies: S.int(), bottomPlies: S.int() }),
      copyTo: S.arr(S.str(), 'Other levels to repeat on'),
    }, ['level', 'walls']),
    run: (a: Args, h) => {
      const p = h.project(), m = p.model
      if (m.config?.ndm !== 3) fail('Stud walls need a 3D model.')
      let t: StudWallTemplate | null
      if (a.like !== undefined) t = studWallTemplateOf(m, wallOf(m, a.like)) ?? fail(`Wall ${a.like} has no type to copy.`)
      else {
        const d = defaultWall(m.config?.units), L = (v: unknown, n: string) => qty(m, v, 'length', n), F = (v: unknown, n: string) => qty(m, v, 'forcePerLength', n)
        const values = { ...d.values, ...(a.studSpacing !== undefined ? { spacing: L(a.studSpacing, 'studSpacing') } : {}), ...(a.sheathingGa !== undefined ? { ga: F(a.sheathingGa, 'sheathingGa') } : {}),
          ...(a.holdDownK !== undefined ? { tension: F(a.holdDownK, 'holdDownK') } : {}), ...(a.bearingK !== undefined ? { bearing: F(a.bearingK, 'bearingK') } : {}),
          ...(a.floorDepth !== undefined ? { depth: L(a.floorDepth, 'floorDepth') } : {}), ...(a.floorGa !== undefined ? { floorGa: F(a.floorGa, 'floorGa') } : {}) }
        const lumber: WallLumber = { ...d.lumber, ...(a.lumber ?? {}), ...(a.lumber?.e !== undefined ? { e: qty(m, a.lumber.e, 'stress', 'lumber.e') } : {}) }
        t = wallTemplateFrom(values, lumber, m.config?.units) ?? fail('That wall type has a member with no stiffness: check the lumber.')
      }
      const s = story(p, a.level), created: number[] = []
      for (const [i, w] of (a.walls as { from: unknown; to: unknown }[]).entries()) {
        const r = h.op('draw.studWall', { template: t!, a: planPoint(p, w.from, s.top, `walls[${i}].from`), b: planPoint(p, w.to, s.top, `walls[${i}].to`), base: s.base, ...copies(p, s.i, a.copyTo) })
        if (r.diagnostics?.some((d) => d.severity === 'error')) return { error: `walls[${i}]: ${r.diagnostics.map((d) => d.message).join(' ')}${created.length ? ` (walls ${created.join(', ')} were drawn)` : ''}` }
        created.push(...(r.output ?? []))
      }
      return { data: { walls: created, units: unitsOf(m) } }
    },
  },
  {
    name: 'edit_wall',
    description: 'A stud wall\'s openings: add a window or door (left edge x0 from the wall\'s start, width, head height, sill for a window; header lumber), move one (index with new x0/width/head/sill), or remove one (index). Studs go at the new edges and every member stiffness comes from the framing again. get on the wall element shows its layout.',
    input: S.obj({
      wall: S.int('Stud wall element id'), action: S.str(undefined, ['add', 'move', 'remove']), index: S.int('Opening index (move, remove)'),
      x0: S.qty('opening left edge from the wall start'), width: S.qty('opening width'), head: S.qty('head height above the base'), sill: S.qty('window sill height'), door: S.bool(),
      header: S.str('Header size', SIZE_KEYS), headerPlies: S.int(), jackPlies: S.int(),
    }, ['wall', 'action']),
    run: (a: Args, h) => {
      const m = h.project().model, e = wallOf(m, a.wall), w = studWallArgs(e.args)
      const l = w.layout, scale = lumberScale(m.config?.units, l.height), L = (v: unknown, n: string) => qty(m, v, 'length', n)
      const framing: WallFraming = w.framing ?? fail(`Wall ${a.wall} has no lumber framing: edit its openings in the wall card.`)
      const openings = l.openings ?? []
      if (a.action === 'remove') {
        const i = a.index ?? fail('Give index.')
        if (i < 0 || i >= openings.length) fail(`index: 0..${openings.length - 1}.`)
        const layout = applyFraming({ ...l, openings: openings.filter((_, k) => k !== i) }, { ...framing, openings: framing.openings.filter((_, k) => k !== i) }, scale)
        return opOut(h.op('wall.update', { id: e.id, layout, framing: { ...framing, openings: framing.openings.filter((_, k) => k !== i) } }))
      }
      const old = a.action === 'move' ? openings[a.index ?? fail('Give index.')] ?? fail(`No opening ${a.index}.`) : null
      const x0 = a.x0 !== undefined ? L(a.x0, 'x0') : old?.x0 ?? fail('Give x0.'), x1 = x0 + (a.width !== undefined ? L(a.width, 'width') : old ? old.x1 - old.x0 : fail('Give width.'))
      const door = a.door ?? old?.door ?? false, head = a.head !== undefined ? L(a.head, 'head') : old?.headHeight ?? fail('Give head.')
      const sill = door ? 0 : a.sill !== undefined ? L(a.sill, 'sill') : framing.openings[a.index ?? -1]?.sill ?? 0.5 * l.height
      if (!(x0 > 0 && x1 < l.length && x1 > x0)) fail(`The opening must lie inside the wall (0 < x0 < x0 + width < ${l.length}).`)
      if (!(head > sill && head < l.height)) fail(`head must be above the sill and below the wall height ${l.height}.`)
      let lay = l, fr = framing, i = a.index
      if (a.action === 'add') {
        i = openings.length
        lay = { ...l, openings: [...openings, { x0, x1, headHeight: head, headerEi: 0, jackEa: 0, door }] }
        fr = { ...framing, openings: [...framing.openings, { header: a.header ?? '2x10', headerPlies: a.headerPlies ?? 2, jackPlies: a.jackPlies ?? 1, ...(door ? {} : { sill }) }] }
      } else if (a.header || a.headerPlies || a.jackPlies) fr = { ...framing, openings: framing.openings.map((o, k) => (k === i ? { ...o, ...(a.header ? { header: a.header } : {}), ...(a.headerPlies ? { headerPlies: a.headerPlies } : {}), ...(a.jackPlies ? { jackPlies: a.jackPlies } : {}) } : o)) }
      const next = setOpening(lay, fr, i, { x0, x1, head, sill, door }, scale)
      return opOut(h.op('wall.update', { id: e.id, layout: next.layout, framing: next.framing }), { openings: next.layout.openings?.length ?? 0 })
    },
  },
  {
    name: 'draw_floors',
    description: 'Joist floors (Carapace-only) through plan outlines at a level: joists at a direction and spacing bear on the walls and beams under their ends. A floor type: like an existing floor or the default (2x10 S-P-F at 16 in, simple spans, 19 mm subfloor) with any of these changed. Loads go on with floor_load.',
    input: S.obj({
      level: S.str('The level the floors are on'), outlines: S.arr(S.arr(PLAN_POINT), 'Each floor\'s outline, three or more plan points'),
      like: S.int('Copy an existing floor'), angle: S.num('Joist direction, degrees from +X'), spacing: S.qty('joist spacing'),
      joist: S.obj({ grade: S.str(undefined, GRADE_KEYS), size: S.str('Lumber size or I-joist key'), plies: S.int() }), continuity: S.str(undefined, ['simple', 'continuous']),
      subfloor: S.qty('subfloor thickness'), joists: S.str('static: reactions on rigid supports; elements: joist stiffness too', ['static', 'elements']), label: S.str(), copyTo: S.arr(S.str()),
    }, ['level', 'outlines']),
    run: (a: Args, h) => {
      const p = h.project(), m = p.model
      if (m.config?.ndm !== 3) fail('Joist floors need a 3D model.')
      const base: JoistFloorArgs = a.like !== undefined ? (() => { const e = m.elements.get(a.like); if (!e || !isJoistFloor(e.eleType)) fail(`No joist floor ${a.like}.`); const { label: _l, ...rest } = joistFloorArgs(e!.args); void _l; return rest })() : defaultFloor(m.config?.units)
      const t: JoistFloorArgs = { ...base, ...(a.angle !== undefined ? { angle: a.angle } : {}), ...(a.spacing !== undefined ? { spacing: qty(m, a.spacing, 'length', 'spacing') } : {}),
        ...(a.joist ? { joist: { ...base.joist, ...a.joist } } : {}), ...(a.continuity ? { continuity: a.continuity } : {}), ...(a.subfloor !== undefined ? { subfloor: qty(m, a.subfloor, 'length', 'subfloor') } : {}),
        ...(a.joists ? { joists: a.joists } : {}), ...(a.label ? { label: a.label } : {}) }
      const s = story(p, a.level), created: number[] = []
      for (const [i, o] of (a.outlines as unknown[][]).entries()) {
        const r = h.op('draw.floor', { template: t, points: o.map((q, k) => planPoint(p, q, s.top, `outlines[${i}][${k}]`)), ...copies(p, s.i, a.copyTo) })
        if (r.diagnostics?.some((d) => d.severity === 'error')) return { error: `outlines[${i}]: ${r.diagnostics.map((d) => d.message).join(' ')}` }
        created.push(...(r.output ?? []))
      }
      return { data: { floors: created } }
    },
  },
  {
    name: 'floor_load',
    description: 'An area load (force per area, downward positive as the floor card shows it) on joist floors in a pattern; 0 removes it. Other patterns\' loads on the floor are kept.',
    input: S.obj({ floors: S.arr(S.int()), pattern: S.int(), load: S.qty('area load') }, ['floors', 'pattern', 'load']),
    run: (a: { floors: number[]; pattern: number; load: unknown }, h) => {
      const m = h.project().model, w = qty(m, a.load, 'stress', 'load')
      if (!m.patterns.has(a.pattern)) fail(`No pattern ${a.pattern}.`)
      for (const id of a.floors) {
        const cur = h.project().model, e = cur.elements.get(id)
        if (!e || !isJoistFloor(e.eleType)) fail(`No joist floor ${id}.`)
        const loads: Record<number, number | undefined> = {}
        for (const pat of cur.patterns.values()) { const c = pat.children.find((ch) => isFloorAreaLoad(ch) && ch.args.floor === id); if (c) loads[pat.id] = (c.args as unknown as FloorAreaLoadArgs).loads.reduce((s, l) => s + l.w, 0) }
        loads[a.pattern] = w || undefined
        const r = h.op('floor.update', { id, args: joistFloorArgs(e!.args), loads })
        if (r.diagnostics?.some((d) => d.severity === 'error')) return opOut(r)
      }
      return { data: { floors: a.floors, pattern: a.pattern, load: w, units: unitsOf(m) } }
    },
  },
  {
    name: 'wall_forces', readOnly: true,
    description: 'Wall forces at a case and step (or a combination). piers: each area wall\'s integrated P, V2, V3, T, M2, M3 at its bottom and top (the force the part above applies to the part below, P tension positive, about the edge\'s centroid; axis 1 up, 2 along the wall, 3 square to it); walls with the same label on a story act as one, and a response spectrum\'s modes are summed over the wall before they are combined. walls: stud wall results, as the Wood frame results show them: each wall\'s whole-wall pier forces at the base and top of the framing (P tension positive, V, M about the centroid), each segment between openings (width, shear flow q, base moment, chord or hold-down forces M/jd, tension positive), and with takedown: true the gravity takedown along the wall\'s line (force at each member position per storey, compression positive; members marks a position whose force includes a jack stud J or cripple C).',
    input: S.obj({ target: TARGET_SCHEMA, takedown: S.bool('Also the takedown along each wall\'s line'), case: S.str(), step: S.int(), caseOnly: S.bool(), combo: S.str() }),
    run: async (a: Args, h) => {
      const { res } = await resultsOf(h), f = await frameAt(res, a, h.project()), m = res.model
      const sel = a.target ? new Set(resolveTarget({ ...h.project(), model: m }, h.selection().scene, a.target).elements) : null
      const targeted = a.target ? new Set(resolveTarget(h.project(), h.selection().scene, a.target).elements) : null
      const walls = [...m.elements.values()].filter((e) => isStudWall(e.eleType) && (!sel || sel.has(e.id)))
      const piers = wallPiers(h.project().model, m).filter((p) => !a.target || p.areas.some((id) => targeted!.has(id)))
      if (!walls.length && !piers.length) fail('No walls in the target.')
      const read = piers.length ? (await frameAt({ ...res, ...mapSource(res, pierReader(piers, res.layout)), stageEnds: undefined }, a, h.project())).row.slice(1) : null
      const ends = (n: number) => Object.fromEntries(['bottom', 'top'].map((side, s) => [side, Object.fromEntries(PIER_FORCES.map((f2, k) => [f2, r6(read![PIER_VALUES * n + 6 * s + k])]))]))
      const p3 = (v: number[]) => v.map(r6)
      const rows = walls.flatMap((e): Record<string, unknown>[] => {
        const col = res.layout.columns.studWall.get(e.id)
        if (!col) return [{ wall: e.id, note: 'not recorded' }]
        const at = (k: number) => f.row[col.offset + k], w = studWallArgs(e.args)
        const [whole] = wallPierForces(w.layout, col.labels, at, 'wall'), segs = wallPierForces(w.layout, col.labels, at, 'piers')
        const members = (id: number) => { const c = res.layout.columns.studWall.get(id); return c ? readWallMembers(c.labels, (k) => f.row[c.offset + k]) : [] }
        const td = a.takedown ? wallLineTakedown(m, e, members) : null
        return [{
          wall: e.id, ...(w.label ? { label: w.label } : {}), length: r6(w.layout.length),
          ...(whole ? { whole: { pBase: r6(whole.p[0]), pTop: r6(whole.p[1]), v: r6(whole.v), mBase: r6(whole.m[0]), mTop: r6(whole.m[1]) } } : {}),
          segments: segs.map((s2) => ({ x0: r6(s2.x0), x1: r6(s2.x1), q: r6(s2.v / Math.max(1e-12, s2.x1 - s2.x0)), v: r6(s2.v), mBase: r6(s2.m[0]), chords: s2.chords ? p3(s2.chords) : undefined, pBase: r6(s2.p[0]) })),
          ...(td && td.storeys.length ? { takedown: { storeys: td.storeys.map((st) => st.label), lines: td.lines.map((ln) => ({ x: r6(ln.x), forces: ln.cells.map((c) => (c ? r6(c.force) : null)), ...(ln.cells.some((c) => c?.kinds) ? { members: ln.cells.map((c) => c?.kinds || null) } : {}) })) } } : {}),
        }]
      })
      return { data: { at: { case: f.c.stageId, step: f.step }, units: unitsOf(m), ...(piers.length ? { piers: piers.map((p, n) => ({ name: p.name, areas: p.areas, z: [r6(p.bottom.z), r6(p.top.z)], ...ends(n) })) } : {}), ...(walls.length ? { walls: rows } : {}) } }
    },
  },
]
