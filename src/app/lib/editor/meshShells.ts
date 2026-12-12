import type { ElementEntity, Model } from '@/app/types/model'
import { isShell } from '@/app/lib/commands/tables'
import type { TriElement } from '@/app/lib/areas'
import { carapaceWasmSync } from '@/app/lib/carapace/wasm'
import { DrawBatch, coordsOf, mergeTolerance } from './draw'
import { remapEleLoads } from './edit'

export interface MeshOptions {
  /** `divide`: each shell into `n` × `n`; `size`: edges divided so no element side exceeds `size`. */
  mode: 'divide' | 'size'
  n: number
  size: number
  /** `quad`: ShellMITC4; `tri`: triangles, each quad split along its shorter diagonal. A triangle source is split into quads first. */
  shape: 'quad' | 'tri'
  /** The triangles' element: ASDShellT3 (default) or ShellDKGT. */
  triElement?: TriElement
  /** Put a node wherever another element meets the shell (nodes on it, members crossing or lying in it) and split those members there. */
  connect: boolean
}

export interface MeshResult { model: Model; elements: number[]; meshed: number; splitMembers: number; hanging: number }

/**
 * Re-mesh the selected shells. The geometry is Carapace's `subdivideShells` (`carapace-areamesh`, a port of what was here, with parity
 * fixtures): each quad a bilinear patch, a triangle first split into three quads; structured divisions (uniform, or with `connect` through
 * every point where another element meets the shell) carried across shared edges so neighbouring meshed shells share their nodes; in `size`
 * mode the larger count across shared edges. Here: ids (the first part keeps the source's id), the source's args, element loads moved to the
 * parts, and with `connect` two-node members split at the new nodes. `hanging` counts new nodes inside an edge of a shell that doesn't use
 * them (unselected neighbours).
 */
export function meshShells(model: Model, elementIds: number[], opt: MeshOptions): MeshResult {
  const has = (e: ElementEntity) => e.nodes.every((n) => model.nodes.has(n))
  const sources = elementIds.map((id) => model.elements.get(id)).filter((e): e is ElementEntity => !!e && isShell(e.eleType) && has(e))
  if (!sources.length) return { model, elements: [], meshed: 0, splitMembers: 0, hanging: 0 }
  const selected = new Set(sources.map((e) => e.id))
  const nodeIds = [...model.nodes.keys()], nodeIdx = new Map(nodeIds.map((id, i) => [id, i])), first = model.nextIds.node
  const others = [...model.elements.values()].filter((e) => !selected.has(e.id) && has(e))
  const members = others.filter((e) => e.nodes.length === 2)
  const ndm = model.config?.ndm ?? 3
  const out = carapaceWasmSync().subdivideShells({
    points: nodeIds.map((id) => coordsOf(model.nodes.get(id)!)),
    shells: sources.map((e) => e.nodes.map((n) => nodeIdx.get(n)!)),
    members: members.map((e) => [nodeIdx.get(e.nodes[0])!, nodeIdx.get(e.nodes[1])!]),
    others: others.filter((e) => isShell(e.eleType)).map((e) => e.nodes.map((n) => nodeIdx.get(n)!)),
    mode: opt.mode, n: opt.n, size: opt.size, shape: opt.shape, connect: opt.connect, ndm,
    tolerance: mergeTolerance(model) * 10, mergeTolerance: mergeTolerance(model),
  })
  const nodeId = (i: number) => (i < nodeIds.length ? nodeIds[i] : first + i - nodeIds.length)

  const b = new DrawBatch(model)
  for (const c of out.nodes) b.writeRaw({ kind: 'node', entity: { id: b.model.nextIds.node, coords: c.slice(0, ndm) } })
  const parts = new Map<number, number[]>()
  for (const part of out.elements) {
    const src = sources[part.shell], ids = parts.get(src.id)
    const id = ids ? b.model.nextIds.element : src.id
    b.writeRaw({ kind: 'element', entity: { id, eleType: part.corners.length === 4 ? 'ShellMITC4' : opt.triElement ?? 'ASDShellT3', nodes: part.corners.map(nodeId), args: { ...src.args } } })
    parts.set(src.id, [...(ids ?? []), id])
  }
  let m = b.model
  for (const [src, ids] of parts) m = remapEleLoads(m, src, ids)

  for (const s of out.splits) {
    const cur = m.elements.get(members[s.member].id)!, chain = s.chain.map(nodeId)
    const bb = new DrawBatch(m), ids: number[] = []
    for (let k = 0; k + 1 < chain.length; k++) {
      const id = k === 0 ? cur.id : bb.model.nextIds.element
      bb.writeRaw({ kind: 'element', entity: { ...cur, id, nodes: [chain[k], chain[k + 1]], args: { ...cur.args } } })
      ids.push(id)
    }
    m = remapEleLoads(bb.model, cur.id, ids)
  }
  return { model: m, elements: [...parts.values()].flat(), meshed: sources.length, splitMembers: out.splits.length, hanging: out.hanging }
}
