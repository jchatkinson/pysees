import { useEffect, useMemo, useRef } from 'react'
import { useThree, type RootState } from '@react-three/fiber'
import { LineMaterial, LineSegments2, LineSegmentsGeometry } from 'three-stdlib'
import type { InterleavedBufferAttribute } from 'three'

/**
 * Batched drawing helpers for many small things (labels, glyphs). One draw call or one DOM pass per layer, recomputed only when the
 * camera, viewport size or the data changes, instead of one component with its own per-frame work per item.
 */

/** True on the first call and whenever the camera's view, projection or the viewport size changed since the last call. */
export function useCameraChange() {
  const last = useRef<number[] | null>(null)
  return (state: Pick<RootState, 'camera' | 'size'>, force = false) => {
    const c = state.camera
    const now = [...c.matrixWorld.elements, ...c.projectionMatrix.elements, state.size.width, state.size.height]
    const prev = last.current
    if (!force && prev && prev.every((v, i) => v === now[i])) return false
    last.current = now
    return true
  }
}

/** One fat-line draw for a buffer of `capacity` segments (start xyz, end xyz), rewritten through `write`. A new buffer comes with new `lines`.
 * `behind` is for detail lines lying in another object's plane (joists on a floor, studs on a wall): drawn first and without writing depth,
 * so a coincident outline or diaphragm line always wins instead of flickering against them. */
export function useSegmentLines(capacity: number, color: string, widthPx: number, behind = false) {
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  // The colour is applied to the material, not built into it, so a style change recolours without a new buffer.
  const material = useMemo(() => new LineMaterial({ linewidth: widthPx, depthWrite: !behind }), [widthPx, behind])
  useEffect(() => { material.color.set(color); invalidate() }, [material, color, invalidate])
  const { lines, positions } = useMemo(() => {
    const positions = new Float32Array(Math.max(1, capacity) * 6)
    const geometry = new LineSegmentsGeometry()
    geometry.setPositions(positions)
    const lines = new LineSegments2(geometry, material)
    lines.frustumCulled = false
    lines.raycast = () => {}
    if (behind) lines.renderOrder = -2
    return { lines, positions }
  }, [capacity, material, behind])
  useEffect(() => { material.resolution.set(size.width, size.height) }, [material, size])
  useEffect(() => () => lines.geometry.dispose(), [lines])
  useEffect(() => () => material.dispose(), [material])
  /** Rewrite the segment buffer (`fill` gets it in place) and upload it. In place: `setPositions` makes a new GPU buffer each call and
   * three frees the replaced ones only when the geometry is disposed, so calling it per camera change ran the GPU out of memory. */
  const write = (fill: (buf: Float32Array) => void) => { fill(positions); markForUpload(lines) }
  return { lines, write }
}

const markForUpload = (lines: LineSegments2) => { (lines.geometry.attributes.instanceStart as InterleavedBufferAttribute).data.needsUpdate = true }

