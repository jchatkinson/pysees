import type { Model } from '@/app/types/model'
import type { MeshProblem } from '@/app/lib/autoMesh'

const cache = new WeakMap<Model, { model: Model; problems: MeshProblem[] }>()

/**
 * Carapace keeps a diagonal mass vector, so it cannot hold mass on a rigid-diaphragm node's in-plane DOFs, which sit at a lever arm from the
 * retained node (OpenSees transforms the full mass matrix and accepts it). For each rigid diaphragm whose nodes carry in-plane mass, this
 * moves that mass onto a new retained node at the diaphragm's centre of mass, where the lumped mass is exact: Σm along each in-plane axis
 * and the rotational inertia Σ(I + m·r²) about the normal (the centre is taken per axis, so mass that differs by direction stays exact).
 * The old retained node joins the constrained ones, keeping its supports and loads. Diaphragms whose nodes are in another constraint are
 * left as they are. Cached per model.
 */
export function withDiaphragmMass(model: Model): { model: Model; problems: MeshProblem[] } {
  const hit = cache.get(model)
  if (hit) return hit
  const out = move(model)
  cache.set(model, out)
  return out
}

function move(model: Model): { model: Model; problems: MeshProblem[] } {
  if (model.config?.ndm !== 3 || !model.masses.size) return { model, problems: [] }
  const used = new Map<number, number>()
  for (const c of model.mpConstraints.values()) for (const id of nodesOf(c.args)) used.set(id, (used.get(id) ?? 0) + 1)
  const masses = new Map(model.masses), nodes = new Map(model.nodes), fixes = new Map(model.fixes), constraints = new Map(model.mpConstraints)
  // A loop, not Math.max(...keys): a large mesh has more node ids than a call takes arguments.
  let nextNode = model.nextIds.node, changed = false
  for (const id of model.nodes.keys()) if (id > nextNode) nextNode = id
  nextNode++ // as Math.max(nextIds.node, ...ids) + 1
  for (const c of model.mpConstraints.values()) {
    if (c.kind !== 'rigidDiaphragm') continue
    const perp = Number(c.args.perpDirn) - 1
    if (![0, 1, 2].includes(perp)) continue
    const [a, b] = [0, 1, 2].filter((k) => k !== perp), rot = 3 + perp
    const ids = nodesOf(c.args)
    if (ids.some((id) => (used.get(id) ?? 0) > 1 || !model.nodes.has(id))) continue
    const slaves = ids.filter((id) => id !== Number(c.args.rNodeTag))
    if (!slaves.some((id) => { const v = model.masses.get(id)?.values ?? []; return (v[a] ?? 0) || (v[b] ?? 0) || (v[rot] ?? 0) })) continue
    let ma = 0, mb = 0, ia = 0, ib = 0
    for (const id of ids) {
      const v = model.masses.get(id)?.values ?? [], x = model.nodes.get(id)!.coords
      ma += v[a] ?? 0; mb += v[b] ?? 0; ia += (v[a] ?? 0) * x[b]; ib += (v[b] ?? 0) * x[a]
    }
    // Mass along a moves with rotation through the b offset, and the other way round: each axis' centre is weighted by the other's mass.
    const ca = mb > 0 ? ib / mb : model.nodes.get(ids[0])!.coords[a], cb = ma > 0 ? ia / ma : model.nodes.get(ids[0])!.coords[b]
    let inertia = 0
    for (const id of ids) {
      const v = model.masses.get(id)?.values ?? [], x = model.nodes.get(id)!.coords
      inertia += (v[rot] ?? 0) + (v[a] ?? 0) * (x[b] - cb) ** 2 + (v[b] ?? 0) * (x[a] - ca) ** 2
      if (v.length) masses.set(id, { nodeId: id, values: v.map((m, d) => (d === a || d === b || d === rot ? 0 : m)) })
    }
    const at = [0, 0, 0]
    at[a] = ca; at[b] = cb; at[perp] = model.nodes.get(ids[0])!.coords[perp]
    const id = nextNode++, values = [0, 0, 0, 0, 0, 0]
    values[a] = ma; values[b] = mb; values[rot] = inertia
    nodes.set(id, { id, coords: at })
    masses.set(id, { nodeId: id, values })
    fixes.set(id, { nodeId: id, dofs: [perp + 1, 3 + a + 1, 3 + b + 1].sort((x, y) => x - y) })
    constraints.set(c.id, { ...c, args: { ...c.args, rNodeTag: id, cNodeTags: ids } })
    changed = true
  }
  return changed ? { model: { ...model, nodes, masses, fixes, mpConstraints: constraints, nextIds: { ...model.nextIds, node: nextNode } }, problems: [] } : { model, problems: [] }
}

/** Whether a node carries support reactions: it is restrained, and not a rigid diaphragm's retained node without elements (as `withDiaphragmMass`
 * makes). That node's restraints only remove its out-of-plane DOFs; on its free DOFs a run reports the load applied there, not a reaction. */
export function reactionNode(model: Model): (id: number) => boolean {
  const centres = new Set<number>()
  for (const c of model.mpConstraints.values()) if (c.kind === 'rigidDiaphragm') centres.add(Number(c.args.rNodeTag))
  if (centres.size) for (const e of model.elements.values()) for (const n of e.nodes) centres.delete(n)
  return (id) => !!model.fixes.get(id)?.dofs.length && !centres.has(id)
}

const nodesOf = (args: Record<string, unknown>) => [Number(args.rNodeTag), Number(args.cNodeTag), ...(Array.isArray(args.cNodeTags) ? args.cNodeTags.map(Number) : [])].filter((x) => Number.isFinite(x))
