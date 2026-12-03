import { useEffect, useMemo } from 'react'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { Line } from '@react-three/drei'
import { LineMaterial, LineSegments2, LineSegmentsGeometry } from 'three-stdlib'
import { useAppStore } from '@/app/store/useAppStore'
import { BufferLines } from './BufferLines'
import type { DisplayBuffers } from './displayBuffers'
import { fillSegmentPositions, isClosed, withPieces, type SceneIndex } from './sceneIndex'
import { ShellSurfaces } from './Shells'
import { LABEL_LIMIT } from './utils'
import { SceneLabels, type SceneLabelStyle } from './SceneLabels'
import { menuHandler } from './sceneMenu'
import { hoverHandlers, useHoverable } from './resultHover'

const ELEMENT_COLOR = 0x4b5563
const ELEMENT_LINE_WIDTH_PX = 2
const GHOST_COLOR = 0x9ca3af
const GHOST_LINE_WIDTH_PX = 1
const DEFORMED_COLOR = 0x2563eb
const SELECTED_COLOR = '#2563eb'
const SELECTED_LINE_WIDTH_PX = 4

/** Every element as one batched fat-line draw call; `ghost` draws the thin undeformed reference under a displaced shape. */
function ElementLines({ index, ghost }: { index: SceneIndex; ghost: boolean }) {
  const size = useThree((s) => s.size)
  const selectElementFromScene = useAppStore((s) => s.selectElementFromScene)
  const hoverable = useHoverable() && !ghost

  const material = useMemo(() => new LineMaterial({ color: ghost ? GHOST_COLOR : ELEMENT_COLOR, linewidth: ghost ? GHOST_LINE_WIDTH_PX : ELEMENT_LINE_WIDTH_PX }), [ghost])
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
  if (points.length === 0) return null
  return <Line points={points} segments color={SELECTED_COLOR} lineWidth={SELECTED_LINE_WIDTH_PX} />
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
  const hasSegments = index.segmentCount > 0
  return (
    <>
      {showElements && (!extruded || deformedMode) && <ShellSurfaces index={index} buffers={buffers} />}
      {showElements && hasSegments && (!extruded || deformedMode) && (!deformedMode || showUndeformed) && <ElementLines index={index} ghost={deformedMode} />}
      {deformedMode && hasSegments && <BufferLines positions={buffers.deformedSegments} color={DEFORMED_COLOR} widthPx={ELEMENT_LINE_WIDTH_PX} isActive={() => buffers.active} getVersion={() => buffers.version} />}
      {showElements && !deformedMode && !extruded && <SelectedElements index={index} />}
      {showElementIds && index.elementIds.length <= LABEL_LIMIT && <ElementLabels index={index} />}
    </>
  )
}
