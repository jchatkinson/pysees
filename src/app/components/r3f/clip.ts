import type { Intersection, Material, Mesh } from 'three'

/** Whether a hit is on a part a section box cuts away (`ClipGroup`), so not there to click. */
export const isClipped = (h: Pick<Intersection, 'object' | 'point'>) => {
  const m = (h.object as Mesh).material as Material | Material[] | undefined, planes = (Array.isArray(m) ? m[0] : m)?.clippingPlanes
  return !!planes?.some((p) => p.distanceToPoint(h.point) < 0)
}
