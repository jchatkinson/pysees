import type { WallLayoutSpec } from '@/app/carapace/wasm/carapace_wasm'
import { readWallMembers, wallPiers, type WallMemberForce } from '@/app/lib/studBuilding'

/** How the results draw stud walls: ETABS-style piers at the centroid (the whole wall, or each full-height segment between openings), or
 * every framing member's force. */
export type WallResultsMode = 'wall' | 'piers' | 'members'
export const WALL_RESULTS_ITEMS: { value: WallResultsMode; label: string }[] = [
  { value: 'wall', label: 'Piers: whole wall (P, V, M at its centroid)' },
  { value: 'piers', label: 'Piers: segments between openings' },
  { value: 'members', label: 'Members (studs, posts, jacks, cripples; headers in Vz and My)' },
]

/**
 * One pier's resultants in the wall's plane, at its centroid line `xc` (wall-local), at the base and the top of the framing: P (tension
 * positive), V (positive for a +x load at the top, as Carapace's pier `q`) and M (about `xc`, Σ (x − xc)·N, CCW positive). `chords` are a
 * segment's M/jd end-post forces (Carapace's pier chords).
 */
export interface PierForces { x0: number; x1: number; xc: number; p: [number, number]; v: number; m: [number, number]; chords?: [number, number] }

/**
 * Pier resultants of one wall from its recorded columns (`labels`, `at(k)` the value of column k). Whole wall: P and M from every member
 * reaching the base (studs, jacks) and the top (studs, cripples), V the base shear. Segments: Carapace's piers (q·b, base and top moments,
 * chords) with P from their studs. [] when the wall's members aren't recorded.
 */
export function wallPierForces(layout: WallLayoutSpec, labels: string[], at: (k: number) => number, mode: 'wall' | 'piers'): PierForces[] {
  const members = readWallMembers(labels, at)
  if (!members.length) return []
  const get = (label: string) => { const k = labels.indexOf(label); return k < 0 ? NaN : at(k) }
  const L = layout.length, tol = 1e-6 * L
  const sum = (ms: WallMemberForce[], f: (m: WallMemberForce) => number) => ms.reduce((s, m) => s + f(m), 0)
  if (mode === 'wall') {
    const xc = L / 2, base = members.filter((m) => m.kind !== 'cripple'), top = members.filter((m) => m.kind !== 'jack')
    return [{
      x0: 0, x1: L, xc, v: -get('shear'),
      p: [sum(base, (m) => m.bottom), sum(top, (m) => m.top)],
      m: [sum(base, (m) => (m.x - xc) * m.bottom), sum(top, (m) => (m.x - xc) * m.top)],
    }]
  }
  return wallPiers(layout).map((pier, i) => {
    const q = (name: string) => get(`p${i + 1}.${name}`)
    const studs = members.filter((m) => m.kind === 'stud' && m.x >= pier.start - tol && m.x <= pier.end + tol)
    return {
      x0: pier.start, x1: pier.end, xc: (pier.start + pier.end) / 2, v: q('q') * pier.width,
      p: [sum(studs, (m) => m.bottom), sum(studs, (m) => m.top)], m: [q('momentBase'), q('momentTop')], chords: [q('chordLeft'), q('chordRight')],
    }
  })
}
