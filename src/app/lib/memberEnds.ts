import type { ElementEntity, GeomTransfEntity } from '@/app/types/model'

/**
 * A beam-column's rigid end offsets and end moment releases, as Carapace and OpenSees apply them: the deformable part runs between
 * `node i + dI` and `node j + dJ` (its transformation's `-jntOffset`, global vectors), joined to the nodes by rigid arms; its local axes,
 * length, recorded end forces and member loads are those of that part. A released end (`-release` in 2D, `-releasez` / `-releasey` in
 * 3D; OpenSees codes 0 none, 1 end i, 2 end j, 3 both) turns freely of its node, so its moment is zero and its rotation is not the node's.
 */
export interface MemberEnds {
  dI: [number, number, number]
  dJ: [number, number, number]
  /** Release codes about local z and local y. */
  releaseZ: number
  releaseY: number
}

const vec3 = (v: unknown, ndm: number): [number, number, number] | null => {
  if (!Array.isArray(v) || v.length !== ndm) return null
  const n = v.map(Number)
  return n.every(Number.isFinite) ? [n[0], n[1], ndm === 3 ? n[2] : 0] : null
}
const code = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 3 ? n : 0 }

/** The element's offsets and releases, or null when it has neither (most members). */
export function memberEndsOf(element: ElementEntity, geomTransfs: Map<number, GeomTransfEntity>, ndm: number): MemberEnds | null {
  if (!/BeamColumn$/i.test(element.eleType)) return null
  const t = geomTransfs.get(Number(element.args.transfTag))?.args
  const dI = vec3(t?.dI, ndm) ?? [0, 0, 0], dJ = vec3(t?.dJ, ndm) ?? [0, 0, 0]
  const elastic = element.eleType === 'ElasticBeamColumn'
  const releaseZ = elastic ? code(ndm === 3 ? element.args.releasez : element.args.release) : 0, releaseY = elastic && ndm === 3 ? code(element.args.releasey) : 0
  return [...dI, ...dJ].some((v) => v !== 0) || releaseZ || releaseY ? { dI, dJ, releaseZ, releaseY } : null
}

/** The ends of the deformable part: the node coordinates plus the offsets. */
export function flexibleEnds(a: ArrayLike<number>, b: ArrayLike<number>, ends: MemberEnds | null | undefined): [number[], number[]] {
  const p = [a[0], a[1], a[2]], q = [b[0], b[1], b[2]]
  return ends ? [p.map((v, k) => v + ends.dI[k]), q.map((v, k) => v + ends.dJ[k])] : [p, q]
}

/** A node's displacement carried to the end of a rigid arm `d`: `u + θ × d` (small rotations; `rot` global, `[0, 0, rz]` in 2D). */
export function armDisplacement(u: ArrayLike<number>, rot: ArrayLike<number>, d: ArrayLike<number>): [number, number, number] {
  return [u[0] + rot[1] * d[2] - rot[2] * d[1], u[1] + rot[2] * d[0] - rot[0] * d[2], u[2] + rot[0] * d[1] - rot[1] * d[0]]
}

/**
 * The end rotations of one bending plane of an elastic member with released ends, by the same static condensation Carapace applies:
 * with `v1, t1, v2, t2` the plane's end translations and rotations (slope convention, `t = dv/dx`) and `w` its uniform load, a released
 * end's rotation is the one that leaves its moment zero. Unreleased rotations pass through.
 */
export function releasedRotations(code: number, L: number, EI: number, w: number, v1: number, t1: number, v2: number, t2: number): [number, number] {
  if (!code || !(EI > 0) || !(L > 0)) return [t1, t2]
  // Moments at the ends from slope-deflection (k = 2EI/L, chord rotation psi), plus the fixed-end moments of the load.
  const psi = (v2 - v1) / L, fem = (w * L * L) / 12
  if (code === 3) {
    // Both ends free: Mi = k(2ti + tj - 3psi) - fem = 0, Mj = k(ti + 2tj - 3psi) + fem = 0.
    // Subtracting: ti - tj = 2c with c = fem / k; so ti = psi + c, tj = psi - c (a simple span: c = wL³ / 24EI).
    const c = (fem * L) / (2 * EI)
    return [psi + c, psi - c]
  }
  // One end free: its moment k(2t + t_other - 3psi) ∓ fem = 0.
  if (code === 1) return [(3 * psi - t2 + (fem * L) / (2 * EI)) / 2, t2]
  return [t1, (3 * psi - t1 - (fem * L) / (2 * EI)) / 2]
}

const zero = (v: number[]) => v.every((x) => x === 0)
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * The transformation like `base` (same type and `vecxz`) with offsets `dI` / `dJ` (`ndm` components each; all zero = none): an existing
 * one, or a new one added to `transfs` under `nextIds.geomTransf`, which advances.
 */
export function transfWithOffsets(transfs: Map<number, GeomTransfEntity>, nextIds: { geomTransf: number }, base: GeomTransfEntity, dI: number[], dJ: number[]): number {
  const none = zero(dI) && zero(dJ)
  const { dI: _i, dJ: _j, transfTag: _t, ...rest } = base.args
  void _i; void _j; void _t
  for (const t of [...transfs.values()].sort((a, b) => a.id - b.id)) {
    if (t.transfType !== base.transfType) continue
    const { dI: ti, dJ: tj, transfTag: _tt, ...other } = t.args
    void _tt
    if (!same(other, rest)) continue
    const ofs = Array.isArray(ti) && Array.isArray(tj) && !(zero(ti.map(Number)) && zero(tj.map(Number)))
    if (none ? !ofs : ofs && same((ti as unknown[]).map(Number), dI) && same((tj as unknown[]).map(Number), dJ)) return t.id
  }
  const id = nextIds.geomTransf++
  transfs.set(id, { id, transfType: base.transfType, args: { ...rest, transfTag: id, ...(none ? {} : { dI: [...dI], dJ: [...dJ] }) } })
  return id
}

/**
 * The args of piece `k` of `n` of a member split along its length: end i's offset and release stay on the first piece, end j's on the
 * last, and the pieces between have neither (transformations found or added in `transfs`). Members without either keep their args.
 */
export function pieceArgs(e: ElementEntity, k: number, n: number, transfs: Map<number, GeomTransfEntity>, nextIds: { geomTransf: number }, ndm: number): Record<string, unknown> {
  const args = { ...e.args }
  const keep = (k === 0 ? 1 : 0) | (k === n - 1 ? 2 : 0)
  for (const key of ['release', 'releasez', 'releasey']) if (args[key] !== undefined) { const c = code(args[key]) & keep; if (c) args[key] = c; else delete args[key] }
  const t = transfs.get(Number(e.args.transfTag))
  const dI = vec3(t?.args.dI, ndm), dJ = vec3(t?.args.dJ, ndm)
  if (t && (dI || dJ) && keep !== 3) {
    const z = new Array(ndm).fill(0)
    args.transfTag = transfWithOffsets(transfs, nextIds, t, keep & 1 && dI ? dI.slice(0, ndm) : z, keep & 2 && dJ ? dJ.slice(0, ndm) : z)
  }
  return args
}
