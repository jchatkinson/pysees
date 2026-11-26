import type { WallLayoutSpec } from '@/app/carapace/wasm/carapace_wasm'
import { applyFraming, type LumberScale, type WallFraming } from '@/app/lib/lumber'
import { defaultSill } from '@/app/lib/studWallForm'

// Openings of a stud wall edited by dragging (the viewport's opening grips): boxes in wall-local x (along the wall from its start corner)
// and y (up from its base), drag limits, the clear distances shown while dragging, and the layout written back.

/** An opening as drawn: edges, sill (0 for a door) and head, in model length. */
export interface OpeningBox { x0: number; x1: number; sill: number; head: number; door: boolean }
/** What a drag holds: the whole opening, or one of its edges (a door has no bottom edge). */
export type OpeningGrip = 'move' | 'left' | 'right' | 'top' | 'bottom'

/** Each opening's box; a window's sill is its framing's (drawing only), else the form's default. */
export function openingBoxes(l: WallLayoutSpec, f?: WallFraming): OpeningBox[] {
  return (l.openings ?? []).map((o, i) => ({ x0: o.x0, x1: o.x1, head: o.headHeight, door: o.door, sill: o.door ? 0 : (f?.openings[i]?.sill ?? defaultSill(o, l.height)) }))
}

/** The smallest opening width or height a drag leaves: 2 % of the framing height. */
export const minOpening = (l: WallLayoutSpec) => 0.02 * l.height

/** Horizontal room for opening `i`: from the previous opening's right edge (or the wall start) to the next one's left edge (or the wall end). */
export function openingRoom(l: WallLayoutSpec, boxes: OpeningBox[], i: number): [number, number] {
  const b = boxes[i]
  const before = boxes.filter((o, k) => k !== i && o.x1 <= b.x0 + 1e-9 * l.length).map((o) => o.x1)
  const after = boxes.filter((o, k) => k !== i && o.x0 >= b.x1 - 1e-9 * l.length).map((o) => o.x0)
  return [Math.max(0, ...before), Math.min(l.length, ...after)]
}

/**
 * Opening `i` after a drag of (`dx`, `dy`) from `box` (its box when the drag began) by `grip`, kept inside its room, between the base (or a
 * window's positive sill) and the framing top, and no smaller than `minOpening`. `snap` rounds a moved edge (x or y); a move snaps its left
 * edge and its head and keeps the size. A door only moves along the wall.
 */
export function dragOpening(l: WallLayoutSpec, boxes: OpeningBox[], i: number, box: OpeningBox, grip: OpeningGrip, dx: number, dy: number, snap: (v: number, axis: 'x' | 'y') => number = (v) => v): OpeningBox {
  const [lo, hi] = openingRoom(l, boxes, i), H = l.height, m = minOpening(l)
  const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), Math.max(a, b))
  const b = { ...box }
  if (grip === 'move') {
    const w = box.x1 - box.x0
    b.x0 = clamp(snap(box.x0 + dx, 'x'), lo, hi - w); b.x1 = b.x0 + w
    if (!box.door) { const h = box.head - box.sill; b.head = clamp(snap(box.head + dy, 'y'), m + h, H); b.sill = b.head - h }
  } else if (grip === 'left') b.x0 = clamp(snap(box.x0 + dx, 'x'), lo, box.x1 - m)
  else if (grip === 'right') b.x1 = clamp(snap(box.x1 + dx, 'x'), box.x0 + m, hi)
  else if (grip === 'top') b.head = clamp(snap(box.head + dy, 'y'), box.sill + m, H)
  else if (!box.door) b.sill = clamp(snap(box.sill + dy, 'y'), m, box.head - m)
  return b
}

/** The clear distances shown while moving an opening: to the wall start or previous opening, to the next opening or the wall end, below
 * (a window's sill) and above (head to the framing top), each as its two ends. */
export function openingGaps(l: WallLayoutSpec, boxes: OpeningBox[], i: number, box: OpeningBox) {
  const [lo, hi] = openingRoom(l, boxes, i)
  return { left: [lo, box.x0] as const, right: [box.x1, hi] as const, below: box.door ? null : ([0, box.sill] as const), above: [box.head, l.height] as const }
}

/** The most common gap between studs: the wall's regular spacing. */
function studSpacing(l: WallLayoutSpec): number {
  const xs = l.studs.map((s) => s.x).sort((a, b) => a - b)
  const gaps = xs.slice(1).map((x, k) => Number((x - xs[k]).toPrecision(9)))
  return [...gaps.reduce((m, g) => m.set(g, (m.get(g) ?? 0) + 1), new Map<number, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? l.length
}

/**
 * The layout and framing with opening `i` at `box`. Its old edge studs go unless something else needs them (a wall end, another opening's
 * edge, the wall's regular spacing from the start corner), studs go at the new edges, and every EA / EI comes from the framing again. The
 * sill is kept in the framing (drawing only).
 */
export function setOpening(l: WallLayoutSpec, f: WallFraming, i: number, box: OpeningBox, scale: LumberScale): { layout: WallLayoutSpec; framing: WallFraming } {
  const L = l.length, tol = 1e-9 * Math.max(1, L), old = l.openings![i], spacing = studSpacing(l)
  const others = (l.openings ?? []).filter((_, k) => k !== i).flatMap((o) => [o.x0, o.x1])
  const needed = (x: number) => x <= tol || x >= L - tol || others.some((e) => Math.abs(e - x) <= tol) || Math.abs(x / spacing - Math.round(x / spacing)) <= 1e-6
  const xs = l.studs.map((s) => s.x).filter((x) => !((Math.abs(x - old.x0) <= tol || Math.abs(x - old.x1) <= tol) && !needed(x)))
  xs.push(box.x0, box.x1)
  const studs = [...xs].sort((a, b) => a - b).filter((x, k, s) => k === 0 || x - s[k - 1] > tol).map((x) => ({ x, ea: 0 }))
  const openings = l.openings!.map((o, k) => (k === i ? { ...o, x0: box.x0, x1: box.x1, headHeight: box.head } : o))
  const framing: WallFraming = { ...f, openings: f.openings.map((o, k) => (k === i && !box.door ? { ...o, sill: box.sill } : o)) }
  return { layout: applyFraming({ ...l, studs, openings }, framing, scale), framing }
}
