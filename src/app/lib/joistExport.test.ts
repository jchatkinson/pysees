import { describe, expect, it } from 'vitest'
import { DrawBatch } from '@/app/lib/editor/draw'
import { drawStudWall } from '@/app/lib/studWalls'
import { LOADPATH_STOREY, LOADPATH_UNITS, LOADPATH_WALL } from '@/app/lib/studWallTestTemplate'
import { joistBearings, joistFloorBearing, readJoists, segmentMoment, withJoistFloors } from '@/app/lib/joistFloors'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { exportScript } from '@/app/lib/exportScript'
import { opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'
import { emptyModel, type Model } from '@/app/types/model'
import type { JoistFloorArgs } from '@/app/lib/floors'

// Three 4800 walls along X at y = 0, 4000, 8000 under a floor whose joists run along Y every 400, continuous over the middle wall:
// on rigid supports the walls take 3/8, 10/8 and 3/8 of w × 4000 per unit length.
function threeWalls(): Model {
  const b = new DrawBatch({ ...emptyModel(), config: { ndm: 3, ndf: 6, units: LOADPATH_UNITS } })
  for (const y of [0, 4000, 8000]) drawStudWall(b, [0, y], [4800, y], 0, LOADPATH_STOREY, LOADPATH_WALL, `wall ${y}`)
  const nodes = [[0, 0], [4800, 0], [4800, 8000], [0, 8000]].map(([x, y]) => b.node([x, y, LOADPATH_STOREY]))
  const id = b.model.nextIds.element
  const args: JoistFloorArgs = { label: 'floor', angle: 90, spacing: 400, joist: { grade: 'o86-spf', size: '2x10', plies: 1 }, continuity: 'continuous' }
  b.writeRaw({ kind: 'element', entity: { id, eleType: 'joistFloor', nodes, args: args as unknown as Record<string, unknown> } })
  b.writeRaw({ kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1 } } })
  b.writeRaw({ kind: 'pattern', entity: { id: 1, patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1 }, children: [{ kind: 'floorLoad', args: { floor: id, loads: [{ kind: 'area', w: 0.002 }] } }] } })
  return b.model
}
const history = { commands: [{ type: 'ANALYSIS_BLOCK' as const, blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 1 } }], cursor: 0 }
const wL = 0.002 * 4000 * 4800

describe('joist floors exported to OpenSees as their joists', () => {
  it('writes the joists, their ties and their loads, and Carapace runs the floor', () => {
    const model = threeWalls()
    const shares = [...joistFloorBearing(model, [...model.elements.values()].find((e) => e.eleType === 'joistFloor')!.id).takedown.values()]
    expect(shares.map((v) => v * 0.002 / wL)).toEqual([3 / 8, 10 / 8, 3 / 8].map((v) => expect.closeTo(v, 6)))
    const run = runCarapace(model, history)
    expect(run.error).toBeFalsy()
    // Along an interior joist (400 wide), two equal continuous spans: −wL²/8 over the middle wall, 9wL²/128 at 3L/8, nothing at the ends.
    const plan = run.compile.recorderPlans.find((q) => q.kind === 'joistFloor')!
    const pieces = withJoistFloors(withAnalysisModel(model).model).floors[0].joists
    const j = readJoists(pieces, plan.componentLayout, (k) => run.columns[plan.columnOffset + k].at(-1)!)[6], w = 0.002 * 400, L = 4000
    expect(j.segs).toHaveLength(2)
    expect(j.minMoment / (-w * L * L / 8)).toBeCloseTo(1, 6)
    expect(j.maxMoment / (9 * w * L * L / 128)).toBeCloseTo(1, 6)
    expect(segmentMoment(j.segs[0], 0)).toBeCloseTo(0, 3)
    expect(segmentMoment(j.segs[0], 3 * L / 8) / (9 * w * L * L / 128)).toBeCloseTo(1, 6)
    // Its reactions: 3/8 wL at the ends, 10/8 wL over the middle wall (the jump in shear between its two segments); the floor's add up
    // to the takedown, wall by wall.
    const js = readJoists(pieces, plan.componentLayout, (k) => run.columns[plan.columnOffset + k].at(-1)!), bs = joistBearings(pieces, js)
    expect(bs.filter((b) => b.at[0] === j.a[0]).map((b) => b.r / (w * L)).sort()).toEqual([3 / 8, 3 / 8, 10 / 8].map((v) => expect.closeTo(v, 6)))
    const byLine = new Map<number, number>(); for (const b of bs) byLine.set(b.line, (byLine.get(b.line) ?? 0) + b.r)
    expect([...byLine.values()].map((r) => r / wL)).toEqual([3 / 8, 10 / 8, 3 / 8].map((v) => expect.closeTo(v, 6)))
    const script = exportScript(model, history)
    expect(script).toMatch(/'-beamUniform'/)
    expect(script).toMatch(/ops\.equalDOF\(\d+, \d+, 1, 2, 3\)/)
    expect(script).toMatch(/ops\.system\('UmfPack'\)/)
    expect(script).not.toMatch(/ERROR/)
  })

  // OpenSees runs the export (a Static floor is written as joists like an Elements one); the walls' base reactions add up to the floor
  // load and split close to the rigid-support shares: the exported walls are elastic shells that shorten under load, the middle one
  // most, so the continuous joists shed some of its share (1.223 of 1.25 here).
  it.runIf(opensesAvailable)('runs in OpenSees with the walls taking the continuous-joist shares', () => {
    {
      const out = runOpenSees(`${exportScript(threeWalls(), history)}
ops.reactions()
_by = {}
for _n in ops.getNodeTags():
    _y = round(ops.nodeCoord(_n)[1])
    if abs(ops.nodeCoord(_n)[2]) < 1e-6: _by[_y] = _by.get(_y, 0) + ops.nodeReaction(_n, 3)
print('RZ', _by.get(0, 0), _by.get(4000, 0), _by.get(8000, 0))`)
      expect(out.failures, out.stderr).toEqual([])
      const rz = /RZ (\S+) (\S+) (\S+)/.exec(out.stdout)!.slice(1).map((v) => Number(v) / wL)
      expect(rz.reduce((a, b) => a + b, 0)).toBeCloseTo(2, 6)
      rz.forEach((v, i) => expect(Math.abs(v - [3 / 8, 10 / 8, 3 / 8][i]), `wall ${i}`).toBeLessThan(0.03))
      expect(rz[1], 'the middle wall sheds load as the walls shorten').toBeLessThan(10 / 8)
    }
  }, 120_000)
})
