import { describe, expect, it } from 'vitest'
import { emptyModel, type Model } from '@/app/types/model'
import { DrawBatch } from '@/app/lib/editor/draw'
import { applyModelWrite } from '@/app/lib/modelWrite'
import { freeReleasedJoints } from '@/app/lib/carapace/compileInputV1'
import { withAutoMesh } from '@/app/lib/autoMesh'

const elastic = (release?: number) => ({ eleType: 'ElasticBeamColumn', args: { A: 0.1, E: 200e9, Iz: 2e-4, ...(release ? { release } : {}) } })

/** A 2D portal: columns 1 (0,0)-(0,3) and 2 (6,0)-(6,3), beam 3 across the top; bases fixed. */
function portal(beamRelease?: number, columnRelease?: number): Model {
  const b = new DrawBatch({ ...emptyModel(), config: { ndm: 2, ndf: 3 } })
  b.member(elastic(columnRelease), [0, 0, 0], [0, 3, 0]); b.member(elastic(columnRelease), [6, 0, 0], [6, 3, 0]); b.member(elastic(beamRelease), [0, 3, 0], [6, 3, 0])
  b.support(1, [1, 2, 3]); b.support(3, [1, 2, 3])
  return b.model
}

describe('released joints', () => {
  it('finds a joint whose rotation nothing holds', () => {
    expect(freeReleasedJoints(portal(3))).toEqual([])
    expect(freeReleasedJoints(portal(3, 2))).toEqual([2, 4])
    const fixed = applyModelWrite(portal(3, 2), { kind: 'fix', entity: { nodeId: 2, dofs: [3] } })
    expect(freeReleasedJoints(fixed)).toEqual([4])
  })
})

describe('auto mesh', () => {
  it('splits a member with offsets and releases into pieces that keep them at the ends', () => {
    let m = portal(3)
    const t = m.geomTransfs.get(Number(m.elements.get(3)!.args.transfTag))!
    m = applyModelWrite(m, { kind: 'geomTransf', entity: { id: 9, transfType: t.transfType, args: { ...t.args, transfTag: 9, dI: [0.2, 0], dJ: [-0.2, 0] } } })
    m = { ...m, elements: new Map(m.elements).set(3, { ...m.elements.get(3)!, args: { ...m.elements.get(3)!.args, transfTag: 9, autoMesh: { atIntersections: false, maxLength: 2 } } }) }
    const r = withAutoMesh(m)
    const pieces = r.pieces.get(3)!.map((id) => r.model.elements.get(id)!)
    expect(pieces.map((e) => e.args.release)).toEqual([1, undefined, 2])
    expect(pieces.map((e) => { const a = r.model.geomTransfs.get(Number(e.args.transfTag))!.args; return [a.dI, a.dJ] })).toEqual([[[0.2, 0], [0, 0]], [undefined, undefined], [[0, 0], [-0.2, 0]]])
  })
})
