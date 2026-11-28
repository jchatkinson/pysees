import type { StudBuildingParams } from '@/app/types/model'
import { bearingQr, crushStiffness, lumberScale, type LumberScale } from '@/app/lib/lumber'
import type { RecorderSpecWire, StudWallBaseComponent, StudWallQuantity, WallLayoutSpec } from '@/app/types/carapaceInputV1'

const MM: LumberScale = lumberScale({ length: 'mm', force: 'N', time: 's' }, 2440)
/** Plate bearing of the template's 2x6 S-P-F framing (CSA O86:19 6.5.6.2): each stud bears with the crushing curve's initial stiffness, and
 * the 3-ply end posts crush at their own Qr, so a post is stiffer in bearing than a stud. */
export const STUD_BEARING = { stud: Math.round(crushStiffness(bearingQr('o86-spf', '2x6', 1, MM), MM)), post: Math.round(bearingQr('o86-spf', '2x6', 3, MM)) }

export const STUD_BUILDING_DEFAULTS: StudBuildingParams = {
  storeys: 3, length: 8000, width: 6000, wallHeight: 2440, floorDepth: 254, studSpacing: 406, windowWidth: 1200, windowHead: 2100,
  noWindows: false, sheathing: 'o86', diaphragm: 'rigid', steps: 10, lateralShear: 60000, lateralDirection: 'x', lateralType: 'wind', eccentricity: 0,
  holdDownStiffness: 15000, anchorageSlack: 0, crushCapacity: STUD_BEARING.post, bandGa: 10000, bearingStiffness: STUD_BEARING.stud,
  combination: 'unfactored', factors: [1, 1, 1, 1, 0, 0, 0, 0], deadFloor: 0.002, liveFloor: 0.0019, deadRoof: 0.001, snow: 0.002,
}

export interface BuildingPier { start: number; end: number; width: number }
/** Segmented-design piers, as Carapace finds them (stud-wall.md, Piers): each run of full-height studs between
 * openings, from its first to its last stud, with at least two studs. Studs strictly inside an opening are cripples. */
export function wallPiers(layout: WallLayoutSpec): BuildingPier[] {
  const openings = [...(layout.openings ?? [])].sort((a, b) => a.x0 - b.x0)
  const full = layout.studs.map((s) => s.x).filter((x) => !openings.some((o) => x > o.x0 && x < o.x1)).sort((a, b) => a - b)
  const runs: number[][] = [[]]
  for (const x of full) {
    const prev = runs.at(-1)!.at(-1)
    if (prev !== undefined && openings.some((o) => o.x0 >= prev && o.x1 <= x)) runs.push([])
    runs.at(-1)!.push(x)
  }
  return runs.filter((r) => r.length >= 2).map((r) => ({ start: r[0], end: r.at(-1)!, width: r.at(-1)! - r[0] }))
}

export const PIER_QUANTITIES: StudWallQuantity[] = ['q', 'gamma', 'momentBase', 'momentTop', 'chordLeft', 'chordRight']
export const WALL_BASE_COMPONENTS: StudWallBaseComponent[] = ['shear', 'axial', 'moment']
/** A stud wall's recorded columns, in order: its base reaction (shear, axial, moment), then each pier's quantities as `p<n>.<quantity>`.
 * The compiler records exactly this list per `studWall` element and the results table reads it back by label. */
/** A stud-wall framing member's recorded axial force (tension positive): `stud` full height (bottom and top differ by the sheathing's shear
 * lag), `jack` at an opening edge (to the head), `cripple` over a header (bottom = top). `x` along the wall. */
export interface WallMemberForce { kind: 'stud' | 'jack' | 'cripple'; x: number; bottom: number; top: number }

/** Columns of a wall's member forces (Carapace's `memberForce` bulk recorder): the counts of studs, jacks and cripples, then x / bottom / top
 * per member, then the count of header points and x / shear / moment at each. The layout fixes how many: full-height studs (not strictly
 * inside an opening), two jacks per opening, a cripple per stud inside one; a header segment between each opening's edges and cripples,
 * with a point at both of its ends. */
export function studWallMemberLabels(layout: WallLayoutSpec): string[] {
  const tol = 1e-9 * layout.length, openings = layout.openings ?? []
  const inside = layout.studs.filter((s) => openings.some((o) => s.x > o.x0 + tol && s.x < o.x1 - tol)).length
  const n = layout.studs.length - inside + 2 * openings.length + inside, h = 2 * (inside + openings.length)
  return ['members.studs', 'members.jacks', 'members.cripples', ...Array.from({ length: n }, (_, k) => [`m${k + 1}.x`, `m${k + 1}.bottom`, `m${k + 1}.top`]).flat(),
    'members.headers', ...Array.from({ length: h }, (_, k) => [`h${k + 1}.x`, `h${k + 1}.shear`, `h${k + 1}.moment`]).flat()]
}

/** A header point (an end of a header segment, wall-local x): shear (positive up on the left of the cut) and moment (sagging positive). */
export interface WallHeaderForce { x: number; shear: number; moment: number }
/** A wall's header points from its recorded row (pairs: the two ends of each segment, in x order per opening), or [] when not recorded. */
export function readWallHeaders(labels: string[], at: (k: number) => number): WallHeaderForce[] {
  const c = labels.indexOf('members.headers')
  const n = c < 0 ? NaN : at(c)
  if (!Number.isInteger(n) || n < 0 || c + 3 * n >= labels.length) return []
  return Array.from({ length: n }, (_, k) => ({ x: at(c + 1 + 3 * k), shear: at(c + 2 + 3 * k), moment: at(c + 3 + 3 * k) }))
}

/** A wall's members from its recorded row (`labels` its studWall columns, `at(label)` the value), or [] when not recorded. */
export function readWallMembers(labels: string[], at: (k: number) => number): WallMemberForce[] {
  const c = labels.indexOf('members.studs')
  if (c < 0) return []
  const counts = [at(c), at(c + 1), at(c + 2)]
  if (!counts.every((v) => Number.isInteger(v) && v >= 0)) return []
  const out: WallMemberForce[] = []
  counts.forEach((count, kind) => {
    for (let k = 0; k < count; k++) {
      const o = c + 3 + 3 * out.length
      if (o + 2 >= labels.length) return
      out.push({ kind: (['stud', 'jack', 'cripple'] as const)[kind], x: at(o), bottom: at(o + 1), top: at(o + 2) })
    }
  })
  return out
}

export function studWallRecorders(layout: WallLayoutSpec, elementIndex: number): { labels: string[]; specs: RecorderSpecWire[] } {
  const labels: string[] = [], specs: RecorderSpecWire[] = []
  for (const component of WALL_BASE_COMPONENTS) { labels.push(component); specs.push({ response: 'studWallBase', elementKind: 'studWall', elementIndex, component }) }
  wallPiers(layout).forEach((_, pier) => PIER_QUANTITIES.forEach((quantity) => { labels.push(`p${pier + 1}.${quantity}`); specs.push({ response: 'studWallPier', elementKind: 'studWall', elementIndex, pier, quantity }) }))
  return { labels, specs }
}
