import { segmentsFor, spanEnds, type SceneIndex } from './sceneIndex'

/** The line segments (rows of the index's segment buffers) that make an object's outline, and those inside the mesh an area became when the model ran:
 * edges between two shells of one object. Members, shells drawn as such and any object that was not meshed are all outline. */
export function meshEdges(index: SceneIndex): { outline: Uint32Array; mesh: Uint32Array } {
  const owner = new Map<number, number>()
  for (const [id, pieces] of index.pieces) for (const p of [id, ...pieces]) owner.set(p, id)
  const N = index.nodeIds.length, key = (a: number, b: number) => Math.min(a, b) * N + Math.max(a, b)
  // Per object, the edges one of its shells has, and those a second one shares.
  const once = new Map<number, Set<number>>(), twice = new Map<number, Set<number>>()
  index.elementIds.forEach((id, e) => {
    const o = owner.get(id)
    if (o === undefined || index.elementKind[e] !== 'shell') return
    const rows = index.elementNodes[e]
    let a = once.get(o), b = twice.get(o)
    if (!a || !b) { once.set(o, (a = new Set())); twice.set(o, (b = new Set())) }
    for (let s = 0; s < rows.length; s++) { const k = key(...spanEnds(rows, s)); if (a.has(k)) b.add(k); else a.add(k) }
  })
  const outline: number[] = [], mesh: number[] = []
  index.elementIds.forEach((id, e) => {
    const n = segmentsFor(index.elementKind[e]), shared = index.elementKind[e] === 'shell' ? twice.get(owner.get(id) ?? -1) : undefined
    index.elementSpans[e].forEach((span, k) => {
      const to = shared?.has(key(...spanEnds(index.elementNodes[e], span))) ? mesh : outline
      for (let s = 0; s < n; s++) to.push(index.elementSegmentStart[e] + k * n + s)
    })
  })
  return { outline: Uint32Array.from(outline), mesh: Uint32Array.from(mesh) }
}
