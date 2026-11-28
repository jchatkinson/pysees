import { create } from 'zustand'
import type { ThreeEvent } from '@react-three/fiber'
import { useAppStore } from '@/app/store/useAppStore'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { Model } from '@/app/types/model'
import { isStudWall, studWallArgs, studWallFrame } from '@/app/lib/studWalls'
import { readWallMembers } from '@/app/lib/studBuilding'
import { wallPierForces } from '@/app/lib/studWallPierForces'
import { memberName } from '@/app/lib/studWallTakedown'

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

type Cat = 'force' | 'moment' | 'length'
/** A hover tooltip as small tables: each section a header row and value rows (the last cell a unit). */
export interface HoverTable { title: string; sections: { head: string[]; rows: string[][]; note?: string }[] }

/** End-force label to its quantity: `Ni` → N, `Vyi` → Vy, `Fxj` → Fx; null when it isn't an i/j end value. */
const quantityOf = (label: string) => (/^[A-Z][a-z]?[ij]$/.test(label) ? label.slice(0, -1) : null)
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
  const force = layout.columns.force.get(id)
  if (!force) return null
  const value = (l: string) => { const k = force.labels.indexOf(l); return k < 0 ? NaN : row[force.offset + k] }
  const quantities = [...new Set(force.labels.map(quantityOf).filter((q): q is string => !!q))]
  const peak = (m: boolean) => Math.max(0, ...quantities.filter((q) => isMoment(q) === m).flatMap((q) => [value(`${q}i`), value(`${q}j`)]).filter(Number.isFinite).map(Math.abs))
  const tol = { force: 1e-9 * peak(false), moment: 1e-9 * peak(true) }
  const rows = quantities.flatMap((q) => {
    const cat = isMoment(q) ? 'moment' : 'force', [a, b] = [value(`${q}i`), value(`${q}j`)]
    const zero = (v: number) => !Number.isFinite(v) || Math.abs(v) <= tol[cat]
    return zero(a) && zero(b) ? [] : [[q, zero(a) ? '0' : fmt(cat, a), zero(b) ? '0' : fmt(cat, b), unit(cat)]]
  })
  const dropped = quantities.length - rows.length
  return { title: typeof el.args.label === 'string' ? el.args.label : `${el.eleType} ${id}`, sections: [{ head: ['', 'End i', 'End j', ''], rows, ...(dropped ? { note: rows.length ? `${quantities.filter((q) => !rows.some((r) => r[0] === q)).join(', ')} zero` : 'All end forces zero' } : {}) }] }
}
