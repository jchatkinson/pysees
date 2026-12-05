import type { ElementEntity, Model } from '@/app/types/model'
import { memberFrame, type Vec3 } from '@/app/lib/memberFrame'
import { memberShape } from './memberShape'

const sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0)]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : a }

/**
 * How far the members meeting at `node` reach along `u` (a unit vector from the node into the member): for each other beam-column at the
 * node, not parallel to `u`, the face of its section outline in that direction (the outline's support function along `u` in the member's
 * local y–z plane); the largest of them. 0 when no member there has a section shape.
 */
export function jointReach(model: Model, member: ElementEntity, node: number, u: Vec3): number {
  const ndm = model.config?.ndm === 2 ? 2 : 3
  let reach = 0
  for (const o of model.elements.values()) {
    if (o.id === member.id || o.nodes.length !== 2 || !o.nodes.includes(node) || !/BeamColumn$/i.test(o.eleType)) continue
    const a = model.nodes.get(o.nodes[0])?.coords, b = model.nodes.get(o.nodes[1])?.coords
    if (!a || !b) continue
    const f = memberFrame(a, b, ndm, model.geomTransfs.get(Number(o.args.transfTag))?.args.vecxz)
    if (!f || Math.abs(dot(f.x, u)) > 0.99) continue
    const shape = memberShape(model, o)
    if (!shape) continue
    const uy = dot(u, f.y), uz = dot(u, f.z)
    reach = Math.max(reach, ...shape.outline.outer.map((p) => p.y * uy + p.z * uz))
  }
  return reach
}

/**
 * Rigid end offsets for a member from the joints at its ends: at each end, `factor` times the reach of the members it frames into
 * (`jointReach`), along the member's axis (global vectors, `ndm` components). Null when the member has no length or the offsets would
 * leave less than a tenth of it deformable.
 */
export function autoOffsets(model: Model, e: ElementEntity, factor: number): { dI: number[]; dJ: number[] } | null {
  const ndm = model.config?.ndm === 2 ? 2 : 3
  const a = model.nodes.get(e.nodes[0])?.coords, b = model.nodes.get(e.nodes[1])?.coords
  if (!a || !b) return null
  const d = sub(b, a), L = Math.hypot(...d)
  if (!(L > 0)) return null
  const u = unit(d), ri = factor * jointReach(model, e, e.nodes[0], u), rj = factor * jointReach(model, e, e.nodes[1], [-u[0], -u[1], -u[2]])
  if (ri + rj > 0.9 * L) return null
  return { dI: u.slice(0, ndm).map((v) => clean(v * ri)), dJ: u.slice(0, ndm).map((v) => clean(-v * rj)) }
}

/** Offsets of given lengths along the member's axis at each end. */
export function axialOffsets(model: Model, e: ElementEntity, lengthI: number, lengthJ: number): { dI: number[]; dJ: number[] } | null {
  const ndm = model.config?.ndm === 2 ? 2 : 3
  const a = model.nodes.get(e.nodes[0])?.coords, b = model.nodes.get(e.nodes[1])?.coords
  if (!a || !b) return null
  const d = sub(b, a), L = Math.hypot(...d)
  if (!(L > 0) || lengthI + lengthJ > 0.9 * L) return null
  const u = unit(d)
  return { dI: u.slice(0, ndm).map((v) => clean(v * lengthI)), dJ: u.slice(0, ndm).map((v) => clean(-v * lengthJ)) }
}

const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(12)))
