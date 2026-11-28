import type { ElementEntity, Model } from '@/app/types/model'
import type { WallMemberForce } from '@/app/lib/studBuilding'
import { isStudWall, studWallArgs, studWallFrame } from '@/app/lib/studWalls'

/** One storey of a wall line: the walls whose bottom is at `z` (several side by side on the line count as one storey). */
export interface TakedownStorey { z: number; walls: number[]; label: string }
/** One vertical line of members at `x` along the line (from the given wall's start): per storey, the summed axial force at the members'
 * bottoms (compression positive, as in a hand takedown) and their kinds, or null where that storey has no member there. */
export interface TakedownLine { x: number; cells: ({ force: number; kinds: string } | null)[] }

const KIND = { stud: '', jack: 'J', cripple: 'C' } as const

/** A member's kind as people name it: an end post, a post of `plies`, a stud, a jack or a cripple. */
export function memberName(e: ElementEntity, m: WallMemberForce): string {
  const { layout, framing } = studWallArgs(e.args), L = layout.length
  if (m.kind === 'jack') return 'Jack'
  if (m.kind === 'cripple') return 'Cripple'
  if (m.x <= 1e-9 * L || m.x >= L * (1 - 1e-9)) return framing ? `End post (${framing.endPlies}-ply)` : 'End post'
  const post = framing?.posts?.find((p) => Math.abs(p.x - m.x) <= 1e-6 * L)
  return post ? `Post (${post.plies}-ply)` : 'Stud'
}

/**
 * The takedown along a wall line: every stud wall on `wall`'s line in plan and joined to it along the line (overlapping or abutting, at any
 * storey; walls on the same line with a gap between them are separate lines), grouped by storey
 * (top storey first) and its members by position along the line (members at one position, such as a king stud and its jack, are summed).
 * `members(id)` reads a wall's member forces at the shown step. Positions and levels match within 1e-4 of the wall's size.
 */
export function wallLineTakedown(model: Pick<Model, 'nodes' | 'elements'>, wall: ElementEntity, members: (id: number) => WallMemberForce[]): { storeys: TakedownStorey[]; lines: TakedownLine[] } {
  const f = studWallFrame(model, wall)
  if (!f) return { storeys: [], lines: [] }
  const tol = 1e-4 * Math.max(f.L, f.H)
  const along = (p: number[]) => (p[0] - f.o[0]) * f.ex[0] + (p[1] - f.o[1]) * f.ex[1]
  const off = (p: number[]) => Math.abs((p[0] - f.o[0]) * f.ex[1] - (p[1] - f.o[1]) * f.ex[0])
  const candidates = [...model.elements.values()].flatMap((e) => {
    const g = isStudWall(e.eleType) ? studWallFrame(model, e) : null
    if (!g || off(g.o) > tol || off([g.o[0] + g.ex[0] * g.L, g.o[1] + g.ex[1] * g.L]) > tol || Math.abs(g.ex[2]) >= 1e-9) return []
    const a = along(g.o), b = a + Math.sign(g.ex[0] * f.ex[0] + g.ex[1] * f.ex[1]) * g.L
    return [{ e, lo: Math.min(a, b), hi: Math.max(a, b) }]
  })
  // The walls joined to this one along the line, at any storey: overlapping or abutting it, or a wall that does.
  let lo = 0, hi = f.L, onLine: ElementEntity[] = [], grew = true
  while (grew) {
    onLine = candidates.filter((c) => c.lo <= hi + tol && c.hi >= lo - tol).map((c) => c.e)
    const span = candidates.filter((c) => onLine.includes(c.e)), nlo = Math.min(lo, ...span.map((c) => c.lo)), nhi = Math.max(hi, ...span.map((c) => c.hi))
    grew = nlo < lo - tol || nhi > hi + tol; lo = nlo; hi = nhi
  }
  const zs = [...new Set(onLine.map((e) => Math.round(studWallFrame(model, e)!.o[2] / tol) * tol))].sort((a, b) => b - a)
  const storeys: TakedownStorey[] = zs.map((z) => {
    const walls = onLine.filter((e) => Math.abs(studWallFrame(model, e)!.o[2] - z) <= tol)
    return { z, walls: walls.map((e) => e.id), label: walls.map((e) => studWallArgs(e.args).label ?? `Wall ${e.id}`).join(' + ') }
  })
  const rows = new Map<number, TakedownLine>()
  storeys.forEach((s, k) => {
    for (const id of s.walls) {
      const e = model.elements.get(id)!, g = studWallFrame(model, e)!
      const dir = Math.sign(g.ex[0] * f.ex[0] + g.ex[1] * f.ex[1]) || 1
      for (const m of members(id)) {
        const x = Math.round((along(g.o) + dir * m.x) / tol) * tol
        const row = rows.get(x) ?? { x, cells: storeys.map(() => null) }
        const c = row.cells[k] ?? { force: 0, kinds: '' }
        row.cells[k] = { force: c.force - m.bottom, kinds: [...new Set([...c.kinds, ...KIND[m.kind]])].join('') }
        rows.set(x, row)
      }
    }
  })
  return { storeys, lines: [...rows.values()].sort((a, b) => a.x - b.x) }
}
