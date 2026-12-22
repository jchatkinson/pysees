import { create } from 'zustand'
import type { ThreeEvent } from '@react-three/fiber'
import { useAppStore } from '@/app/store/useAppStore'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { Model } from '@/app/types/model'
import { isStudWall, studWallArgs, studWallFrame } from '@/app/lib/studWalls'
import { readWallMembers } from '@/app/lib/studBuilding'
import { wallPierForces } from '@/app/lib/studWallPierForces'
import { memberName } from '@/app/lib/studWallTakedown'
import { isShell } from '@/app/lib/commands/tables'
import { SHELL_RESULTANTS } from '@/app/lib/carapace/compileInputV1'
import { shellGaussValues } from '@/app/lib/shellContour'
import type { ElementEntity } from '@/app/types/model'
import { PIER_FORCES } from '@/app/lib/wallPiers'

export type Point = [number, number, number]
/** The element under the pointer while results are shown, and where. */
export const useResultHover = create<{ hover: { id: number; point: Point } | null }>(() => ({ hover: null }))

/** Whether hovering shows results: a run's steps are on screen (not a mode shape) and no drawing tool is active. */
export const useHoverable = () => useAppStore((s) => !!s.resultsView.runId && s.resultsView.type !== 'none' && s.resultsView.type !== 'mode' && s.activeTool === 'select')

/** Pointer handlers for a pickable result object; `idOf` maps the hit to an element id (or null). */
export function hoverHandlers(idOf: (e: ThreeEvent<PointerEvent>) => number | null | undefined) {
  return {
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      const id = idOf(e)
      if (id == null) return
      e.stopPropagation()
      useResultHover.setState({ hover: { id, point: e.point.toArray() as Point } })
    },
    onPointerOut: () => useResultHover.setState({ hover: null }),
  }
}

type Cat = 'force' | 'moment' | 'length' | 'stress' | 'forcePerLength'
/** A hover tooltip as small tables: each section a header row and value rows (the last cell a unit). */
export interface HoverTable { title: string; sections: { head: string[]; rows: string[][]; note?: string }[] }

/** End-force label to its quantity: `Ni` → N, `Vyi` → Vy, `Fxj` → Fx; null when it isn't an i/j end value. */
const quantityOf = (label: string) => (/^[A-Z][a-z]?[ij]$/.test(label) ? label.slice(0, -1) : null)
/** How the views name an end-force quantity: local x, y and z are axes 1, 2 and 3. */
const SHOWN: Record<string, string> = { N: 'P', Vy: 'V2', Vz: 'V3', My: 'M2', Mz: 'M3' }
const shownAs = (q: string) => SHOWN[q] ?? q
const isMoment = (q: string) => /^[MT]/.test(q)

/**
 * The tooltip for element `id` at world point `point` (`fmt` formats a model value in display units, `unit` gives a category's symbol).
 * A beam or truss: one row per quantity, i and j ends side by side, rows that are round-off at both ends (below 1e-9 of the element's
 * largest force or moment) left out. A stud wall: its whole-wall P, V, M at base and top, then the members nearest the pointer.
 */
export function hoverTable(model: Pick<Model, 'nodes' | 'elements'>, layout: RunLayout, row: Float64Array, id: number, point: Point, fmt: (cat: Cat, v: number) => string, unit: (cat: Cat) => string): HoverTable | null {
  const el = model.elements.get(id)
  if (!el) return null
  const wall = layout.columns.studWall.get(id)
  if (isStudWall(el.eleType) && wall) {
    const { label, layout: wl } = studWallArgs(el.args), at = (k: number) => row[wall.offset + k]
    const out: HoverTable = { title: label ?? `Stud wall ${id}`, sections: [] }
    const [p] = wallPierForces(wl, wall.labels, at, 'wall')
    if (p) out.sections.push({ head: ['Wall', 'Base', 'Top', ''], rows: [['P', fmt('force', p.p[0]), fmt('force', p.p[1]), unit('force')], ['V', fmt('force', p.v), fmt('force', p.v), unit('force')], ['M', fmt('moment', p.m[0]), fmt('moment', p.m[1]), unit('moment')]] })
    // The framing members nearest the pointer along the wall (a king stud and its jack share a position).
    const f = studWallFrame(model, el), members = readWallMembers(wall.labels, at)
    if (f && members.length) {
      const x = [0, 1, 2].reduce((s, k) => s + (point[k] - f.o[k]) * f.ex[k], 0)
      const m = members.reduce((b, c) => (Math.abs(c.x - x) < Math.abs(b.x - x) ? c : b))
      out.sections.push({ head: [`x = ${fmt('length', m.x)} ${unit('length')}`.trim(), 'Bottom', 'Top', ''], rows: members.filter((c) => Math.abs(c.x - m.x) <= 1e-6 * f.L).map((c) => [memberName(el, c), fmt('force', c.bottom), fmt('force', c.top), unit('force')]) })
    }
    return out
  }
  if (isShell(el.eleType)) return shellHover(model, layout, row, el, point, fmt, unit)
  const force = layout.columns.force.get(id)
  if (!force) return null
  const value = (l: string) => { const k = force.labels.indexOf(l); return k < 0 ? NaN : row[force.offset + k] }
  const quantities = [...new Set(force.labels.map(quantityOf).filter((q): q is string => !!q))]
  const peak = (m: boolean) => Math.max(0, ...quantities.filter((q) => isMoment(q) === m).flatMap((q) => [value(`${q}i`), value(`${q}j`)]).filter(Number.isFinite).map(Math.abs))
  const tol = { force: 1e-9 * peak(false), moment: 1e-9 * peak(true) }
  const rows = quantities.flatMap((q) => {
    const cat = isMoment(q) ? 'moment' : 'force', [a, b] = [value(`${q}i`), value(`${q}j`)]
    const zero = (v: number) => !Number.isFinite(v) || Math.abs(v) <= tol[cat]
    return zero(a) && zero(b) ? [] : [[shownAs(q), zero(a) ? '0' : fmt(cat, a), zero(b) ? '0' : fmt(cat, b), unit(cat)]]
  })
  const dropped = quantities.length - rows.length
  return { title: typeof el.args.label === 'string' ? el.args.label : `${el.eleType} ${id}`, sections: [{ head: ['', 'End i', 'End j', ''], rows, ...(dropped ? { note: rows.length ? `${quantities.filter((q) => !rows.some((r) => r[0] === shownAs(q))).map(shownAs).join(', ')} zero` : 'All end forces zero' } : {}) }] }
}

/** A wall's integrated forces at its bottom and top (`pierReader`'s 12 values), with a member force shown. */
export function wallHover(name: string, values: ArrayLike<number>, fmt: (cat: Cat, v: number) => string, unit: (cat: Cat) => string): HoverTable {
  return { title: `Wall ${name}`, sections: [{ head: ['', 'Bottom', 'Top', ''], rows: PIER_FORCES.map((f, k) => { const cat = k < 3 ? 'force' : 'moment'; return [f, fmt(cat, values[k]), fmt(cat, values[6 + k]), unit(cat)] }) }] }
}

/**
 * A shell (on its own or a piece of an area object): at the mesh node nearest the pointer, its displacement and, on soil springs, the
 * bearing pressure there (the spring's ground reaction along its axis over its tributary area); then the shell's stress resultants at
 * its centre (the mean of its Gauss points), per unit length in its local axes.
 */
function shellHover(model: Pick<Model, 'nodes' | 'elements'>, layout: RunLayout, row: Float64Array, el: ElementEntity, point: Point, fmt: (cat: Cat, v: number) => string, unit: (cat: Cat) => string): HoverTable {
  const owner = typeof el.args.meshOf === 'number' ? model.elements.get(el.args.meshOf) : undefined
  const ownerName = owner ? (typeof owner.args.label === 'string' ? `${owner.args.label} (area ${owner.id})` : `Area ${owner.id}`) : null
  const out: HoverTable = { title: ownerName ? `${ownerName} · shell ${el.id}` : `${el.eleType} ${el.id}`, sections: [] }
  const near = el.nodes.map((n) => ({ n, c: model.nodes.get(n)?.coords ?? [] })).reduce((b, x) => (dist(x.c, point) < dist(b.c, point) ? x : b))
  const disp = layout.columns.disp.get(near.n)
  const rows: string[][] = []
  if (disp) {
    const d = (l: string) => { const k = disp.labels.indexOf(l); return k < 0 ? NaN : row[disp.offset + k] }
    const u = ['dx', 'dy', 'dz'].map(d)
    ;(['X', 'Y', 'Z'] as const).forEach((a, k) => { if (Number.isFinite(u[k])) rows.push([`U${a.toLowerCase()}`, fmt('length', u[k]), unit('length')]) })
    if (u.every(Number.isFinite)) rows.push(['|U|', fmt('length', Math.hypot(...u)), unit('length')])
  }
  for (const e of model.elements.values()) {
    const b = e.args.bearing as { node: number; ground: number; area: number; axis: number[] } | undefined
    if (!b || b.node !== near.n) continue
    const r = layout.columns.reaction.get(b.ground)
    if (!r) continue
    const f = ['Fx', 'Fy', 'Fz'].reduce((sum, l, k) => { const c = r.labels.indexOf(l); return sum + (c < 0 ? 0 : row[r.offset + c] * b.axis[k]) }, 0)
    rows.push(['Bearing', fmt('stress', f / b.area), unit('stress')])
  }
  if (rows.length) out.sections.push({ head: [`Node ${near.n}`, '', ''], rows })
  const shell = layout.columns.shell.get(el.id)
  if (shell) {
    const mean = (r: number) => { const g = shellGaussValues(row, shell, r); return g.reduce((a, v) => a + v, 0) / g.length }
    // A moment per length reads as a force in any length unit (kN·m/m = kN), so it formats as a force under a moment-per-length label.
    const moment = `${unit('moment')}/${unit('length')}`.replace(/^\/$/, '')
    out.sections.push({ head: ['Centre', '', ''], rows: SHELL_RESULTANTS.map((q, r) => (q.startsWith('M') ? [q, fmt('force', mean(r)), moment] : [q, fmt('forcePerLength', mean(r)), unit('forcePerLength')])), note: 'local axes, per unit length' })
  }
  return out
}
const dist = (a: number[], b: Point) => Math.hypot((a[0] ?? 0) - b[0], (a[1] ?? 0) - b[1], (a[2] ?? 0) - b[2])
