import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Plane, Vector3, type Group, type Mesh, type Object3D } from 'three'
import { cuttingLimits, type Bounds, type SectionBox } from '@/app/lib/editor/viewFilter'
import { isClipped } from './clip'

/**
 * Cuts everything drawn inside it at the section box's faces (three's local clipping planes, set on every material under the group before each
 * frame, so layers need not know). Its hidden parts can't be picked. Limits outside the model cut nothing. The scene's own shaders (nodes, labels)
 * include three's clipping chunks; a label goes with its anchor.
 */
export function ClipGroup({ box, extent, children }: { box: SectionBox | null; extent: Bounds | null; children: React.ReactNode }) {
  const ref = useRef<Group>(null)
  const get = useThree((s) => s.get), setEvents = useThree((s) => s.setEvents), invalidate = useThree((s) => s.invalidate)
  const planes = useMemo(() => {
    if (!extent) return null
    // A hair outside the face, so what lies in its plane (a floor at the level) is whole.
    const slack = 1e-4 * Math.hypot(...extent.max.map((v, k) => v - extent.min[k]))
    const out = cuttingLimits(box, extent).map(({ axis, side, at }) => {
      const n = new Vector3().setComponent(axis, side === 'min' ? 1 : -1)
      return new Plane(n, (side === 'min' ? -at : at) + slack)
    })
    return out.length ? out : null
  }, [box, extent])
  const was = useRef(false)
  useFrame(({ gl }) => {
    if (!planes && !was.current) return
    was.current = !!planes
    gl.localClippingEnabled = !!planes
    ref.current?.traverse((o: Object3D) => { const m = (o as Mesh).material; for (const x of Array.isArray(m) ? m : m ? [m] : []) if (x.clippingPlanes !== planes) x.clippingPlanes = planes })
  })
  useEffect(() => {
    const before = get().events.filter
    setEvents({ filter: planes ? (hits, state) => (before ? before(hits, state) : hits).filter((h) => !isClipped(h)) : before })
    invalidate()
    return () => setEvents({ filter: before })
  }, [planes, get, setEvents, invalidate])
  return <group ref={ref}>{children}</group>
}
