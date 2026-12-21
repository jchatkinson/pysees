import type { ElementEntity, GeomTransfEntity, Model } from '@/app/types/model'
import { memberFrame, readVecXz, type MemberFrame, type Vec3 } from '@/app/lib/memberFrame'

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(12)))
const RAD = Math.PI / 180

/** A 3D member's local axes now and as drawn by default (no `vecxz`: global X for vertical members, global Z otherwise); null without length. */
function frames(model: Model, e: ElementEntity): { now: MemberFrame; base: MemberFrame } | null {
  const a = model.nodes.get(e.nodes[0])?.coords, b = model.nodes.get(e.nodes[1])?.coords
  if (!a || !b) return null
  const now = memberFrame(a, b, 3, model.geomTransfs.get(Number(e.args.transfTag))?.args.vecxz), base = memberFrame(a, b, 3)
  return now && base ? { now, base } : null
}

/**
 * The angle (degrees, in (-180, 180]) the member's local y–z axes are turned about its local x from the default orientation, right-hand
 * rule (SAP2000 / ETABS "local axis 2 angle" measured from PySees' default axes). Null for a member without length.
 */
export function localAxesAngle(model: Model, e: ElementEntity): number | null {
  const f = frames(model, e)
  if (!f) return null
  const deg = Math.atan2(dot(f.now.y, f.base.z), dot(f.now.y, f.base.y)) / RAD
  const r = Math.round(deg * 1e9) / 1e9
  return r === -180 ? 180 : r === 0 ? 0 : r
}

/** The `vecxz` that turns the member's local axes `angle` degrees about local x from the default: z' = cos θ z₀ − sin θ y₀. */
export function vecxzForAngle(model: Model, e: ElementEntity, angle: number): Vec3 | null {
  const f = frames(model, e)
  if (!f) return null
  const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD), { y, z } = f.base
  return [clean(c * z[0] - s * y[0]), clean(c * z[1] - s * y[1]), clean(c * z[2] - s * y[2])]
}

/**
 * A transformation like `base` with `vecxz` in place of its own (same type, offsets and other args): an existing one that matches (its
 * `vecxz` pointing the same way), else a new one added to `transfs`. Returns its id.
 */
export function transfWithVecxz(transfs: Map<number, GeomTransfEntity>, nextIds: { geomTransf: number }, base: GeomTransfEntity, vecxz: Vec3): number {
  const { vecxz: _v, transfTag: _t, ...rest } = base.args
  void _v; void _t
  const unit = (v: Vec3) => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l] as Vec3 }
  const want = unit(vecxz)
  for (const t of [...transfs.values()].sort((a, b) => a.id - b.id)) {
    if (t.transfType !== base.transfType) continue
    const { vecxz: tv, transfTag: _tt, ...other } = t.args
    void _tt
    const v = readVecXz(tv)
    if (!v || !(Math.hypot(...v) > 0) || dot(unit(v), want) < 1 - 1e-9) continue
    if (JSON.stringify(sortKeys(other)) === JSON.stringify(sortKeys(rest))) return t.id
  }
  const id = nextIds.geomTransf++
  transfs.set(id, { id, transfType: base.transfType, args: { ...rest, transfTag: id, vecxz: [...vecxz] } })
  return id
}

const sortKeys = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/** A uniform beam load's local components (wy, wz, wx) in frame `from`, re-expressed in frame `to` so it acts the same way in global axes. */
export function reexpressBeamLoad(w: { wy: number; wz: number; wx: number }, from: MemberFrame, to: MemberFrame): { wy: number; wz: number; wx: number } {
  const g: Vec3 = [0, 1, 2].map((k) => w.wy * from.y[k] + w.wz * from.z[k] + w.wx * from.x[k]) as Vec3
  return { wy: clean(dot(g, to.y)), wz: clean(dot(g, to.z)), wx: clean(dot(g, to.x)) }
}

/** The member's local axes as they would be with `vecxz` (null without length). */
export const frameWith = (model: Model, e: ElementEntity, vecxz: unknown): MemberFrame | null => {
  const a = model.nodes.get(e.nodes[0])?.coords, b = model.nodes.get(e.nodes[1])?.coords
  return a && b ? memberFrame(a, b, 3, vecxz) : null
}
