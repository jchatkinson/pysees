import { useEffect, useMemo } from 'react'
import { NonlinearityLayer } from './NonlinearityLayer'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { Line } from '@react-three/drei'
import { LineMaterial, LineSegments2, LineSegmentsGeometry } from 'three-stdlib'
import { useAppStore } from '@/app/store/useAppStore'
import { BufferLines } from './BufferLines'
import type { DisplayBuffers } from './displayBuffers'
import { fillSegmentPositions, isClosed, withPieces, type SceneIndex } from './sceneIndex'
import { ShellSurfaces } from './Shells'
import { ContourLinesLayer } from './ContourLines'
import { LABEL_LIMIT } from './utils'
import { SceneLabels, type SceneLabelStyle } from './SceneLabels'
import { menuHandler } from './sceneMenu'
import { hoverHandlers, useHoverable } from './resultHover'

// Colours: `lib/sceneStyle.ts` (element, undeformed, deformed, shellEdges, selection).
const ELEMENT_LINE_WIDTH_PX = 2
const GHOST_LINE_WIDTH_PX = 1
/** Shell and area edges on a displaced shape: thin, so contours read through them. */
const EDGE_LINE_WIDTH_PX = 1
const SELECTED_LINE_WIDTH_PX = 4

/** Every element as one batched fat-line draw call; `ghost` draws the thin undeformed reference under a displaced shape. */
function ElementLines({ index, ghost }: { index: SceneIndex; ghost: boolean }) {
  const size = useThree((s) => s.size)
  const selectElementFromScene = useAppStore((s) => s.selectElementFromScene)
  const hoverable = useHoverable() && !ghost
  const { colors } = useSceneStyle(), invalidate = useThree((s) => s.invalidate)

  const material = useMemo(() => new LineMaterial({ linewidth: ghost ? GHOST_LINE_WIDTH_PX : ELEMENT_LINE_WIDTH_PX }), [ghost])
  useEffect(() => { material.color.set(ghost ? colors.undeformed : colors.element); invalidate() }, [material, ghost, colors, invalidate])
  const { lines, geometry } = useMemo(() => {
    const positions = new Float32Array(index.segmentCount * 6)
    fillSegmentPositions(index, index.nodeCoords, positions)
    const geometry = new LineSegmentsGeometry()
    geometry.setPositions(positions)
    const lines = new LineSegments2(geometry, material)
    // Positions will be rewritten per step, so the static bounding sphere can't be trusted.
    lines.frustumCulled = false
    return { lines, geometry }
  }, [index, material])

  useEffect(() => { material.resolution.set(size.width, size.height) }, [material, size])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])

  // Clicking a member selects it (the ghost reference under a deformed shape isn't pickable). The hit is a segment index; map it back to its element.
  const elementAt = (segment: number) => {
    const starts = index.elementSegmentStart
    let lo = 0, hi = index.elementIds.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= segment) lo = mid; else hi = mid - 1 }
    return index.elementIds[lo]
  }
  const onClick = ghost ? undefined : (e: ThreeEvent<MouseEvent>) => {
    const segment = e.index ?? e.faceIndex
    if (segment == null) return
    e.stopPropagation()
    selectElementFromScene(elementAt(segment), e.nativeEvent.shiftKey || e.nativeEvent.ctrlKey || e.nativeEvent.metaKey)
  }
  // While results are shown, hovering a member shows its forces (handlers only then: each one makes every pointer move raycast the lines).
  const hover = hoverable ? hoverHandlers((e) => { const s = e.index ?? e.faceIndex; return s == null ? null : elementAt(s) }) : {}

  const onContextMenu = ghost ? undefined : menuHandler<MouseEvent>('element', (e) => { const s = e.index ?? e.faceIndex; return s == null ? null : elementAt(s) })
  return <primitive object={lines} onClick={onClick} onContextMenu={onContextMenu} {...hover} />
}

/** The selected elements (from the model list or the scene), drawn over the model lines as one batched line set. */
function SelectedElements({ index }: { index: SceneIndex }) {
  const ids = useAppStore((s) => s.selectedElementIds)
  const points = useMemo(() => {
    const out: [number, number, number][] = []
    const at = (r: number): [number, number, number] => [index.nodeCoords[r * 3], index.nodeCoords[r * 3 + 1], index.nodeCoords[r * 3 + 2]]
    const row = new Map(index.elementIds.map((id, j) => [id, j]))
    for (const id of withPieces(index, ids)) {
      const e = row.get(id)
      if (e === undefined) continue
      // An area's outline and each opening as its own closed loop (no jump from one loop to the next).
      const shell = isClosed(index.elementKind[e])
      for (const rows of index.areaLoops.get(e) ?? [index.elementNodes[e]]) {
        for (let k = 0; k < (shell ? rows.length : rows.length - 1); k++) out.push(at(rows[k]), at(rows[(k + 1) % rows.length]))
      }
    }
    return out
  }, [ids, index])
  const { colors } = useSceneStyle()
  if (points.length === 0) return null
  return <Line points={points} segments color={colors.selection} lineWidth={SELECTED_LINE_WIDTH_PX} />
}

const ID_STYLE: SceneLabelStyle = { size: 9, color: '#334155', anchor: 'center', box: { fill: '#ffffff', stroke: '#cbd5e1', padX: 3, height: 14, radius: 2 }, lift: 32 }

/** Element ids at each element's centroid, drawn in the scene (see `SceneLabels`). */
function ElementLabels({ index }: { index: SceneIndex }) {
  const labels = useMemo(() => index.elementIds.map((id, j) => {
    const rows = index.elementNodes[j]
    const mid: [number, number, number] = [0, 0, 0]
    for (const r of rows) for (let k = 0; k < 3; k++) mid[k] += index.nodeCoords[r * 3 + k] / rows.length
    return { position: mid, text: `E${id}` }
  }), [index])
  return <SceneLabels labels={labels} style={ID_STYLE} />
}

export function ElementsLayer({
  index,
  buffers,
  showElements,
  showElementIds,
  extruded = false,
}: {
  index: SceneIndex
  buffers: DisplayBuffers
  showElements: boolean
  showElementIds: boolean
  /** The extruded view draws the undeformed members and shells itself; lines and surfaces stay for displaced shapes. */
  extruded?: boolean
}) {
  const deformedMode = useAppStore((s) => (s.resultsView.type === 'deformed' || s.resultsView.type === 'mode' || (s.resultsView.type === 'contour' && s.resultsView.contourDeformed)) && s.resultsView.runId !== null)
  const showUndeformed = useAppStore((s) => s.resultsView.showUndeformed)
  const showEdges = useAppStore((s) => s.resultsView.showEdges)
  const overlay = useAppStore((s) => s.nonlinearityOverlay)
  const { colors } = useSceneStyle()
  const hasSegments = index.segmentCount > 0
  // The displaced shape's segments split into members (blue) and shell / area edges (grey, optional).
  const [memberSegs, edgeSegs] = useMemo(() => {
    const m: number[] = [], e: number[] = []
    index.elementKind.forEach((kind, i) => { const to = kind === 'shell' || kind === 'area' ? e : m; for (let s = index.elementSegmentStart[i]; s < index.elementSegmentStart[i + 1]; s++) to.push(s) })
    return [Uint32Array.from(m), Uint32Array.from(e)]
  }, [index])
  return (
    <>
      {showElements && (!extruded || deformedMode) && <ShellSurfaces index={index} buffers={buffers} />}
      {showElements && <ContourLinesLayer index={index} buffers={buffers} />}
      {showElements && hasSegments && (!extruded || deformedMode) && (!deformedMode || showUndeformed) && <ElementLines index={index} ghost={deformedMode} />}
      {deformedMode && memberSegs.length > 0 && <BufferLines positions={buffers.deformedSegments} segments={memberSegs} color={colors.deformed} widthPx={ELEMENT_LINE_WIDTH_PX} isActive={() => buffers.active} getVersion={() => buffers.version} />}
      {deformedMode && overlay && <NonlinearityLayer index={index} buffers={buffers} />}
      {deformedMode && showEdges && edgeSegs.length > 0 && <BufferLines positions={buffers.deformedSegments} segments={edgeSegs} color={colors.shellEdges} widthPx={EDGE_LINE_WIDTH_PX} isActive={() => buffers.active} getVersion={() => buffers.version} />}
      {showElements && !deformedMode && !extruded && <SelectedElements index={index} />}
      {showElementIds && index.elementIds.length <= LABEL_LIMIT && <ElementLabels index={index} />}
    </>
  )
}
