import { useEffect, useMemo, useRef } from 'react'
import { resultUnit } from '@/app/lib/units/resultUnits'
import { useUnits } from '@/app/lib/units/useUnits'
import { useFrame, useThree } from '@react-three/fiber'
import { LineMaterial, LineSegments2, LineSegmentsGeometry } from 'three-stdlib'
import { useAppStore } from '@/app/store/useAppStore'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { contourLevels, isoSegments } from '@/app/lib/shellContour'
import type { DisplayBuffers } from './displayBuffers'
import { triangulate } from './triangles'
import type { SceneIndex } from './sceneIndex'

/**
 * Contour lines over the shell contour (Results panel › Contour lines): iso-lines at a round interval (`contourLevels`) through the shell
 * triangles on the displayed (possibly displaced) surface, rebuilt whenever the buffers change. The surface is pushed back in depth, so
 * lines lying on it stay on top.
 */
export function ContourLinesLayer({ index, buffers }: { index: SceneIndex; buffers: DisplayBuffers }) {
  const on = useAppStore((s) => s.resultsView.runId !== null && s.resultsView.type === 'contour' && s.resultsView.contourLines)
  const color = useSceneStyle().colors.contourLines
  const quantity = useAppStore((s) => s.resultsView.contour)
  const toDisplay = resultUnit(useUnits(), 'contour', quantity).toDisplay(1)
  const { size, invalidate } = useThree()
  const triangles = useMemo(() => { const t = triangulate(index); return t.triangles.slice(0, t.contoured) }, [index])
  const material = useMemo(() => new LineMaterial({ linewidth: 1 }), [])
  const geometry = useMemo(() => new LineSegmentsGeometry(), [])
  const lines = useMemo(() => new LineSegments2(geometry, material), [geometry, material])
  const ref = useRef<LineSegments2>(null)
  const seen = useRef(-1)
  useEffect(() => { material.color.set(color); invalidate() }, [material, color, invalidate])
  useEffect(() => { material.resolution.set(size.width, size.height) }, [material, size])
  useEffect(() => { seen.current = -1; invalidate() }, [on, triangles, toDisplay, invalidate])
  useEffect(() => () => { geometry.dispose(); material.dispose() }, [geometry, material])
  useFrame(() => {
    const l = ref.current
    if (!on || !l || seen.current === buffers.version) return
    seen.current = buffers.version
    const r = buffers.contourRange
    const segs = buffers.contourActive && r ? isoSegments(triangles, buffers.contourValues, buffers.nodePositions, contourLevels(r.min, r.max, toDisplay).levels) : new Float32Array(0)
    // The same geometry takes the new segments (its old buffers released first), drawn only when there are some.
    geometry.dispose()
    if (segs.length) geometry.setPositions(segs)
    l.visible = segs.length > 0
  })
  return on ? <primitive ref={ref} object={lines} frustumCulled={false} raycast={noRaycast} /> : null
}

const noRaycast = () => {}
