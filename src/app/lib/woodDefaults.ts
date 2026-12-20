import type { BaseUnits, Category } from '@/app/lib/units/units'
import type { StudWallTemplate } from '@/app/lib/studWalls'
import type { JoistFloorArgs } from '@/app/lib/floors'
import { CUSTOM, framingStiffness, lumberScale, type WallFraming } from '@/app/lib/lumber'

// The wood-frame drawing tools' starting values (the stud-wall and floor tools, and the agent's draw_walls / draw_floors).

export type WallField = 'spacing' | 'ga' | 'depth' | 'floorGa' | 'tension' | 'bearing'
export const WALL_FIELDS: [WallField, string, Category, boolean?][] = [
  ['spacing', 'Stud spacing', 'length'], ['ga', 'Sheathing Ga', 'forcePerLength'], ['depth', 'Floor depth', 'length', true], ['floorGa', 'Floor Ga', 'forcePerLength', true],
  ['tension', 'Hold-down k', 'forcePerLength'], ['bearing', 'Bearing k', 'forcePerLength'],
]
export interface WallLumber { grade: string; e?: number; stud: string; endPlies: number; topPlies: number; bottomPlies: number }

/**
 * A starting wall in model units: 2x6 studs at 16 in (406 mm), 3-ply end posts, double top plate, Ga 2 kN/mm (about 7/16 in OSB), a 254 mm
 * floor zone with the stud-building template's band Ga, and its hold-down (15 kN/mm, bearing 1000 kN/mm).
 */
export function defaultWall(units: BaseUnits | undefined): { values: Record<WallField, number>; lumber: WallLumber } {
  const s = lumberScale(units, 2400), fpl = s.mm * s.mpa // N/mm in model force per length
  const imperial = ['in', 'ft'].includes(units?.length ?? '')
  return {
    values: { spacing: (imperial ? 16 * 25.4 : 406) * s.mm, ga: 2000 * fpl, depth: 254 * s.mm, floorGa: 10000 * fpl, tension: 15000 * fpl, bearing: 1e6 * fpl },
    lumber: { grade: imperial ? 'nds-spf' : 'o86-spf', stud: '2x6', endPlies: 3, topPlies: 2, bottomPlies: 1 },
  }
}

/** The tool's wall template from field values; null when a member stiffness comes out non-positive. */
export function wallTemplateFrom(v: Record<WallField, number>, l: WallLumber, units: BaseUnits | undefined): StudWallTemplate | null {
  const depth = v.depth > 0 ? v.depth : 0
  const custom = l.grade === CUSTOM ? { e: l.e ?? NaN } : {}
  const framing: WallFraming = {
    grade: l.grade, ...custom, stud: l.stud, endPlies: l.endPlies, topPlies: l.topPlies, bottomPlies: l.bottomPlies,
    headerGrade: l.grade, ...(l.grade === CUSTOM ? { headerE: l.e ?? NaN } : {}), openings: [], ...(depth ? { rim: { size: 'rim32', plies: 1, grade: l.grade, ...custom } } : {}),
  }
  // A unitless model is taken as N–mm here; drawing re-derives from the storey height.
  const k = framingStiffness(framing, lumberScale(units, 2400), depth || undefined)
  if (![k.studEa, k.endEa, k.topEa, k.bottomEa].every((x) => x > 0)) return null
  return {
    spacing: v.spacing, studEa: k.studEa, endEa: k.endEa, topEa: k.topEa, topEi: k.topEi, topDistribution: 'beam', bottomEa: k.bottomEa, bottomEi: k.bottomEi,
    law: { kind: 'linear', ga: v.ga }, ...(depth ? { floor: { depth, ga: v.floorGa, rimEa: k.rimEa ?? 0 } } : {}), holdDown: { tension: v.tension, k: v.bearing }, framing,
  }
}


/** A starting joist floor in model units: 2x10 S-P-F at 16 in (406 mm), simple spans, a 19 mm subfloor. */
export function defaultFloor(units: BaseUnits | undefined): JoistFloorArgs {
  const mm = lumberScale(units, 2400).mm, imperial = ['in', 'ft'].includes(units?.length ?? '')
  return { angle: 0, spacing: Number((406 * mm).toPrecision(6)), joist: { grade: imperial ? 'nds-spf' : 'o86-spf', size: '2x10', plies: 1 }, continuity: 'simple', subfloor: Number((19 * mm).toPrecision(6)) }
}
