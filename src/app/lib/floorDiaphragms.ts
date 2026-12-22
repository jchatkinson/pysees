import type { ElementEntity, LoadAssignment, Model, NodeEntity } from '@/app/types/model'
import type { MeshProblem } from '@/app/lib/autoMesh'

type V3 = [number, number, number]

const cache = new WeakMap<Model, { model: Model; problems: MeshProblem[] }>()
const loadCache = new WeakMap<Model, { model: Model; problems: MeshProblem[] }>()

/** The diaphragm name of a floor area (`args.diaphragm`; a "diaphragm and mass only" floor without one is in D1), or undefined. */
export const floorDiaphragmOf = (args: Record<string, unknown>) => (typeof args.diaphragm === 'string' && args.diaphragm ? args.diaphragm : args.diaphragmOnly === true ? 'D1' : undefined)

/**
 * Floor diaphragms: a floor area with `args.diaphragm` (a name) holds every node of its mesh, and the nodes in its `args.diaphragmNodes`,
 * in one rigid diaphragm with the other floors of that name at its elevation, as ETABS constrains every joint of a diaphragm's floor.
 * `authored` is the model as drawn (its areas), `meshed` the analysis model so far (their mesh pieces, `args.meshOf`). Each diaphragm's
 * nodes are its mesh's, or `held` for a floor without shells (`withDiaphragmFloors`). The
 * retained node is a new node at the centroid of its nodes with its out-of-plane DOFs fixed; `withDiaphragmMass` later moves it to the
 * centre of mass. Nodes restrained in plane or already in another constraint are left out. Cached per meshed model.
 */
export function withFloorDiaphragms(authored: Model, meshed: Model, held: Map<number, number[]> = new Map()): { model: Model; problems: MeshProblem[] } {
  const hit = cache.get(meshed)
  if (hit) return hit
  const out = build(authored, meshed, held)
  cache.set(meshed, out)
  return out
}

function build(authored: Model, meshed: Model, held: Map<number, number[]>): { model: Model; problems: MeshProblem[] } {
  const floors = [...authored.elements.values()].filter((e) => e.eleType === 'area' && floorDiaphragmOf(e.args) && (e.args.diaphragmOnly !== true || held.has(e.id)))
  if (!floors.length || meshed.config?.ndm !== 3) return { model: meshed, problems: [] }
  const problems: MeshProblem[] = []
  const pieces = new Map<number, number[]>()
  for (const e of meshed.elements.values()) {
    const owner = e.args.meshOf !== undefined ? Number(e.args.meshOf) : e.id
    if (!floors.some((f) => f.id === owner)) continue
    pieces.set(owner, [...(pieces.get(owner) ?? []), ...e.nodes])
  }
  const constrained = new Set<number>()
  for (const c of meshed.mpConstraints.values()) for (const v of Object.values(c.args)) {
    if (typeof v === 'number') constrained.add(v)
    else if (Array.isArray(v)) v.forEach((n) => typeof n === 'number' && constrained.add(n))
  }
  const z = (n: number) => meshed.nodes.get(n)?.coords[2] ?? NaN
  const groups = new Map<string, { name: string; z: number; nodes: Set<number> }>()
  for (const f of floors) {
    const zf = z(f.nodes[0])
    const tol = 1e-6 * Math.max(1, Math.abs(zf))
    const key = `${floorDiaphragmOf(f.args)}@${zf.toPrecision(9)}`
    const g = groups.get(key) ?? { name: floorDiaphragmOf(f.args)!, z: zf, nodes: new Set<number>() }
    for (const n of [...(held.get(f.id) ?? pieces.get(f.id) ?? f.nodes), ...((f.args.diaphragmNodes as number[] | undefined) ?? [])]) if (Math.abs(z(n) - zf) <= tol) g.nodes.add(n)
    groups.set(key, g)
  }
  const nodes = new Map(meshed.nodes), fixes = new Map(meshed.fixes), mpConstraints = new Map(meshed.mpConstraints)
  let nextNode = meshed.nextIds.node, nextC = meshed.nextIds.mpConstraint
  for (const id of meshed.nodes.keys()) if (id >= nextNode) nextNode = id + 1 // a loop: Math.max(...ids) overflows on a large mesh
  for (const id of meshed.mpConstraints.keys()) if (id >= nextC) nextC = id + 1
  let leftOut = 0
  for (const g of groups.values()) {
    const ids = [...g.nodes].filter((n) => {
      const out = constrained.has(n) || meshed.fixes.get(n)?.dofs.some((d) => d === 1 || d === 2 || d === 6)
      if (out) leftOut++
      return !out
    })
    if (ids.length < 2) { problems.push({ severity: 'warning', message: `Floor diaphragm "${g.name}" at ${g.z} has fewer than two free nodes; no diaphragm.` }); continue }
    const c: V3 = [0, 1, 2].map((k) => ids.reduce((s, n) => s + nodes.get(n)!.coords[k], 0) / ids.length) as V3
    const r = nextNode++
    nodes.set(r, { id: r, coords: [c[0], c[1], g.z] })
    fixes.set(r, { nodeId: r, dofs: [3, 4, 5] })
    const id = nextC++
    mpConstraints.set(id, { id, kind: 'rigidDiaphragm', args: { perpDirn: 3, rNodeTag: r, cNodeTags: ids, floor: g.name } })
  }
  if (leftOut) problems.push({ severity: 'warning', message: `Floor diaphragms: ${leftOut} node${leftOut > 1 ? 's' : ''} restrained in plane or already constrained left out.` })
  return { model: { ...meshed, nodes, fixes, mpConstraints, nextIds: { ...meshed.nextIds, node: nextNode, mpConstraint: nextC } }, problems }
}

/**
 * Where a story load is drawn on the authored model (the centre of mass is known only when the model runs): the point it acts at when it
 * has one (`at`), else the middle of the diaphragm floors' corners at its node's elevation, else the node.
 */
export function storyLoadPoint(args: Record<string, unknown>, nodes: ReadonlyMap<number, NodeEntity>, floors: Iterable<ElementEntity>): number[] | null {
  if (Array.isArray(args.at)) return args.at as number[]
  const n = Number(args.nodeTag), at = nodes.get(n)?.coords
  if (!at) return null
  const list = [...floors].filter((f) => f.eleType === 'area' && floorDiaphragmOf(f.args))
  const own = list.find((f) => f.nodes.includes(n))
  if (!own) return at
  const z = (f: ElementEntity) => nodes.get(f.nodes[0])?.coords[2] ?? NaN
  const corners = [...new Set(list.filter((f) => floorDiaphragmOf(f.args) === floorDiaphragmOf(own.args) && Math.abs(z(f) - z(own)) <= 1e-6 * Math.max(1, Math.abs(z(own)))).flatMap((f) => f.nodes))]
    .map((id) => nodes.get(id)?.coords).filter((c): c is number[] => !!c)
  return [0, 1, 2].map((k) => corners.reduce((s, c) => s + (c[k] ?? 0), 0) / corners.length)
}

/** The rigid diaphragm holding a node (as retained or constrained node), by its retained node. */
function retainedOf(model: Model, node: number): number | undefined {
  for (const c of model.mpConstraints.values()) {
    if (c.kind !== 'rigidDiaphragm') continue
    if (Number(c.args.rNodeTag) === node || ((c.args.cNodeTags as number[] | undefined) ?? []).map(Number).includes(node)) return Number(c.args.rNodeTag)
  }
  return undefined
}

/**
 * Story loads on diaphragms (`diaphragmLoad`: `nodeTag` names any node of the diaphragm; `fx`, `fy`, `mz`; optional `at`, the point the
 * force acts at): each becomes a nodal load on the diaphragm's retained node, which `withDiaphragmMass` has put at the centre of mass, with
 * the moment of its lever arm when `at` is given. The resolved load rides on the child as `args.nodal: [[node, fx, fy, fz, mx, my, mz]]`.
 * A node in no diaphragm takes the load itself (warned). Run last. Cached per model.
 */
export function withDiaphragmLoads(model: Model): { model: Model; problems: MeshProblem[] } {
  const hit = loadCache.get(model)
  if (hit) return hit
  const problems: MeshProblem[] = []
  let changed = false, alone = 0
  const patterns = new Map(model.patterns)
  for (const [id, p] of model.patterns) {
    if (!p.children.some((c) => c.kind === 'diaphragmLoad')) continue
    changed = true
    patterns.set(id, { ...p, children: p.children.map((c): LoadAssignment => {
      if (c.kind !== 'diaphragmLoad') return c
      const n = Number(c.args.nodeTag), r = retainedOf(model, n) ?? n
      if (r === n && retainedOf(model, n) === undefined) alone++
      const fx = Number(c.args.fx) || 0, fy = Number(c.args.fy) || 0
      let mz = Number(c.args.mz) || 0
      const at = c.args.at as number[] | undefined, q = model.nodes.get(r)?.coords
      if (at && q) mz += (at[0] - q[0]) * fy - (at[1] - q[1]) * fx
      return { ...c, args: { ...c.args, nodal: [[r, fx, fy, 0, 0, 0, mz]] } }
    }) })
  }
  if (alone) problems.push({ severity: 'warning', message: `${alone} story load${alone > 1 ? 's name a node' : ' names a node'} in no diaphragm; applied at that node.` })
  const out = changed ? { model: { ...model, patterns }, problems } : { model, problems }
  loadCache.set(model, out)
  return out
}
