import { describe, expect, it } from 'vitest'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { studBuildingTemplate } from '@/app/lib/studBuildingTemplate'
import { rebuildStudWall, studWallArgs, studWallLayoutProblems } from '@/app/lib/studWalls'
import { dragOpening, openingBoxes, openingGaps, setOpening, type OpeningBox } from '@/app/lib/studWallOpenings'
import { lumberScale } from '@/app/lib/lumber'
import type { WallLayoutSpec } from '@/app/carapace/wasm/carapace_wasm'
import type { Model } from '@/app/types/model'

// The template's front wall: 8000 long, 2440 of framing, studs at 406 from the start, a 1200 window from 3400 to 4600 with its head at 2100.
const model = modelFromWrites(3, 6, studBuildingTemplate({ storeys: 1 }).writes) as Model
const wall = [...model.elements.values()].find((e) => studWallArgs(e.args).label === 'S1 front')!
const { layout: l, framing: f } = studWallArgs(wall.args)
const scale = lumberScale({ length: 'mm', force: 'N', time: 's' }, l.height)
const boxes = openingBoxes(l, f)
const twoOpenings: WallLayoutSpec = { ...l, openings: [l.openings![0], { ...l.openings![0], x0: 6000, x1: 7000, door: true }] }

describe('dragging stud-wall openings', () => {
  it('reads each opening as a box with its sill', () => {
    expect(boxes).toEqual([{ x0: 3400, x1: 4600, head: 2100, door: false, sill: 2440 / 3 }])
  })

  // A move keeps the size and stays inside the wall and under the framing top; a door moves only along the wall.
  it('moves an opening within its room', () => {
    const b = boxes[0], h = b.head - b.sill
    expect(dragOpening(l, boxes, 0, b, 'move', 500, 100)).toMatchObject({ x0: 3900, x1: 5100, head: 2200, sill: 2200 - h })
    expect(dragOpening(l, boxes, 0, b, 'move', 9000, 9000)).toMatchObject({ x0: 6800, x1: 8000, head: 2440 })
    const low = dragOpening(l, boxes, 0, b, 'move', -9000, -9000)
    expect(low.x0).toBe(0); expect(low.sill).toBeCloseTo(0.02 * 2440, 9)
    const two = openingBoxes(twoOpenings, f)
    expect(dragOpening(twoOpenings, two, 0, two[0], 'move', 2000, 0)).toMatchObject({ x0: 4800, x1: 6000 }) // stops at the door
    expect(dragOpening(twoOpenings, two, 1, two[1], 'move', -300, 500)).toMatchObject({ x0: 5700, head: two[1].head, sill: 0 })
  })

  it('resizes an edge, keeping a minimum size and the framing top', () => {
    const b = boxes[0]
    expect(dragOpening(l, boxes, 0, b, 'left', -400, 0)).toMatchObject({ x0: 3000, x1: 4600 })
    expect(dragOpening(l, boxes, 0, b, 'right', -5000, 0).x1).toBeCloseTo(3400 + 0.02 * 2440, 9)
    expect(dragOpening(l, boxes, 0, b, 'top', 0, 1000).head).toBe(2440)
    expect(dragOpening(l, boxes, 0, b, 'bottom', 0, -300).sill).toBeCloseTo(2440 / 3 - 300, 9)
    // Snapping rounds the moved edge.
    expect(dragOpening(l, boxes, 0, b, 'left', -123, 0, (v) => Math.round(v / 50) * 50).x0).toBe(3300)
  })

  it('gives the clear distances to the wall ends or the next opening, the base and the framing top', () => {
    const two = openingBoxes(twoOpenings, f)
    expect(openingGaps(twoOpenings, two, 0, two[0])).toEqual({ left: [0, 3400], right: [4600, 6000], below: [0, 2440 / 3], above: [2100, 2440] })
    expect(openingGaps(twoOpenings, two, 1, two[1]).below).toBeNull()
  })

  // The old edge studs go unless they sit on the regular spacing; studs go at the new edges; the framing keeps the sill; the wall rebuilds.
  it('writes a moved opening back to the layout and the wall', () => {
    const moved: OpeningBox = { ...boxes[0], x0: 1000, x1: 2000, head: 2000, sill: 900 }
    const r = setOpening(l, f!, 0, moved, scale)
    const xs = r.layout.studs.map((s) => s.x)
    expect(xs).toEqual(expect.arrayContaining([1000, 2000]))
    expect(xs).not.toContain(3400); expect(xs).not.toContain(4600)
    expect(xs.filter((x) => x % 406 === 0)).toEqual(l.studs.map((s) => s.x).filter((x) => x % 406 === 0)) // the regular studs stay
    expect(r.layout.openings![0]).toMatchObject({ x0: 1000, x1: 2000, headHeight: 2000 })
    expect(r.framing.openings[0].sill).toBe(900)
    expect(r.layout.studs.find((s) => s.x === 1000)!.ea).toBe(l.studs[1].ea)
    expect(studWallLayoutProblems(r.layout, l.length)).toEqual([])
    const rebuilt = rebuildStudWall(model, wall.id, r.layout, r.framing).model
    const a = studWallArgs(rebuilt.elements.get(wall.id)!.args)
    expect(a.layout.openings![0].x0).toBe(1000)
    expect(a.stations.filter((s) => s.chord === 'top').map((s) => s.x)).toEqual(expect.arrayContaining([1000, 2000]))
  })
})
