import { useEffect, useMemo, useRef, useState } from 'react'
import { Html } from '@react-three/drei'
import { useUnits } from '@/app/lib/units/useUnits'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { resultUnit, withUnit } from '@/app/lib/units/resultUnits'
import { SHELL_RESULTANT_LABELS } from '@/app/lib/shellContour'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Triangle, Vector3, type Intersection } from 'three'
import { isDiagramType } from '@/app/types/resultsView'
import { hoverHandlers, useHoverable } from './resultHover'
import { isClipped } from './clip'
import { useAppStore } from '@/app/store/useAppStore'
import type { DisplayBuffers } from './displayBuffers'
import { menuHandler } from './sceneMenu'
import { isClosed, withPieces, type SceneIndex } from './sceneIndex'
import { elementTriangles, triangulate } from './triangles'

// Surface colour and opacity, selection colour: `lib/sceneStyle.ts`.
const CONTOUR_OPACITY = 0.9
const SELECTED_OPACITY = 0.45
/** Surfaces fade to this share of their opacity while force diagrams are shown. */
const BEHIND_DIAGRAMS = 0.3


/**
 * Shell elements as translucent filled polygons over the model lines. The surface shares the node positions in `buffers`, so it
 * follows the displaced shape (amplified by the display scale) with no per-element work; clicking it selects the shell.
 */
export function ShellSurfaces({ index, buffers }: { index: SceneIndex; buffers: DisplayBuffers }) {
  const selectElementFromScene = useAppStore((s) => s.selectElementFromScene)
  const selectedIds = useAppStore((s) => s.selectedElementIds)
  const seen = useRef(-1)
  const ref = useRef<Mesh>(null)

  const { geometry, owner, position, contoured } = useMemo(() => {
    const { triangles, owner, contoured } = triangulate(index)
    const position = new BufferAttribute(new Float32Array(buffers.nodePositions), 3)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', position)
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(buffers.contourColors), 3))
    geometry.setIndex(triangles)
    // Two materials: the first takes a contour's node colours, the second (area objects) never does.
    geometry.addGroup(0, contoured, 0)
    geometry.addGroup(contoured, triangles.length - contoured, 1)
    return { geometry, owner, position, contoured }
  }, [index, buffers])
  const invalidate = useThree((s) => s.invalidate)
  const style = useSceneStyle(), surface = style.colors.shell, diagram = useAppStore((s) => s.resultsView.runId !== null && isDiagramType(s.resultsView.type))
  const surfaceOpacity = style.opacities.shell * (diagram ? BEHIND_DIAGRAMS : 1)
  const materials = useMemo(() => [0, 1].map(() => new MeshBasicMaterial({ transparent: true, side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })), [])
  const selectedMaterial = useMemo(() => new MeshBasicMaterial({ opacity: SELECTED_OPACITY, transparent: true, side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), [])
  // The selected shells are their own mesh over the same vertex data, so they follow the displaced positions too.
  const selectedGeometry = useMemo(() => {
    const triangles: number[] = []
    const rowOf = new Map(index.elementIds.map((id, j) => [id, j]))
    for (const id of withPieces(index, selectedIds)) {
      const row = rowOf.get(id)
      if (row === undefined || !isClosed(index.elementKind[row])) continue
      triangles.push(...elementTriangles(index, row))
    }
    if (triangles.length === 0) return null
    const g = new BufferGeometry()
    g.setAttribute('position', position)
    g.setIndex(triangles)
    return g
  }, [index, position, selectedIds])

  useFrame(() => {
    const mesh = ref.current
    if (!mesh || seen.current === buffers.version) return
    // The selected mesh shares this attribute, so one upload moves both.
    const attribute = mesh.geometry.getAttribute('position') as BufferAttribute
    ;(attribute.array as Float32Array).set(buffers.nodePositions)
    attribute.needsUpdate = true
    // A contour paints the surface by node colour, nearly opaque; otherwise it is the plain translucent fill.
    const colors = mesh.geometry.getAttribute('color') as BufferAttribute
    if (buffers.contourActive) { (colors.array as Float32Array).set(buffers.contourColors); colors.needsUpdate = true }
    const [mat, plain] = mesh.material as MeshBasicMaterial[]
    if (mat.vertexColors !== buffers.contourActive) { mat.vertexColors = buffers.contourActive; mat.needsUpdate = true }
    mat.opacity = buffers.contourActive ? CONTOUR_OPACITY : surfaceOpacity
    mat.color.set(buffers.contourActive ? 0xffffff : surface)
    plain.opacity = surfaceOpacity
    plain.color.set(surface)
    seen.current = buffers.version
  })
  useEffect(() => { seen.current = -1; invalidate() }, [geometry, surface, surfaceOpacity, invalidate])
  useEffect(() => { selectedMaterial.color.set(style.colors.selection); invalidate() }, [selectedMaterial, style.colors.selection, invalidate])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => selectedGeometry?.dispose(), [selectedGeometry])
  useEffect(() => () => { materials.forEach((m) => m.dispose()); selectedMaterial.dispose() }, [materials, selectedMaterial])

  // With Values on in a contour, the value under the pointer: interpolated over the hovered triangle from its nodes (as the colouring is).
  const readout = useAppStore((s) => s.resultsView.runId !== null && s.resultsView.type === 'contour' && s.resultsView.showValues)
  const quantity = useAppStore((s) => s.resultsView.contour)
  const units = useUnits(), rf = useResultFormat()
  const [hover, setHover] = useState<{ point: [number, number, number]; value: number } | null>(null)
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const idx = geometry.getIndex()?.array
    if (e.faceIndex == null || !idx || !buffers.contourActive || e.faceIndex * 3 >= contoured) { setHover(null); return }
    const n = [idx[e.faceIndex * 3], idx[e.faceIndex * 3 + 1], idx[e.faceIndex * 3 + 2]], v = n.map((i) => buffers.contourValues[i])
    if (v.some(Number.isNaN)) { setHover(null); return }
    const p = buffers.nodePositions, at = (i: number) => new Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])
    const w = new Triangle(at(n[0]), at(n[1]), at(n[2])).getBarycoord(e.point, new Vector3())
    if (!w) { setHover(null); return }
    setHover({ point: e.point.toArray() as [number, number, number], value: w.x * v[0] + w.y * v[1] + w.z * v[2] })
  }
  const unit = resultUnit(units, 'contour', quantity)
  // With a member force shown, the wall under the pointer shows its own forces (`ResultHoverTooltip`), through any floor in front of it.
  const hoverable = useHoverable()
  const wallHover = hoverable && diagram ? hoverHandlers((e) => {
    const hits: Intersection[] = []
    geometry.computeBoundingSphere()
    Mesh.prototype.raycast.call(e.eventObject as Mesh, new Raycaster(e.ray.origin, e.ray.direction), hits)
    const h = hits.filter((x) => x.faceIndex != null && x.faceIndex * 3 < contoured && !isClipped(x)).sort((a, b) => a.distance - b.distance)[0]
    return h ? index.elementIds[owner[h.faceIndex!]] : null
  }) : {}

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.faceIndex == null) return
    e.stopPropagation()
    selectElementFromScene(index.elementIds[owner[e.faceIndex]], e.nativeEvent.shiftKey || e.nativeEvent.ctrlKey || e.nativeEvent.metaKey)
  }

  if (owner.length === 0) return null
  return (
    <>
      <mesh ref={ref} geometry={geometry} material={materials} onClick={onClick} onContextMenu={menuHandler<MouseEvent>('element', (e) => (e.faceIndex == null ? null : index.elementIds[owner[e.faceIndex]]))} frustumCulled={false} renderOrder={-1}
        {...wallHover} {...(readout ? { onPointerMove: onMove, onPointerOut: () => setHover(null) } : {})} />
      {readout && hover && (
        <Html position={hover.point} style={READOUT_STYLE} zIndexRange={[30, 30]}>
          <span style={{ color: 'var(--muted-foreground)' }}>{SHELL_RESULTANT_LABELS[quantity]}</span> {withUnit(rf.label(unit.toDisplay(hover.value)), unit.symbol)}
        </Html>
      )}
      {selectedGeometry && <mesh geometry={selectedGeometry} material={selectedMaterial} frustumCulled={false} renderOrder={-1} raycast={noRaycast} />}
    </>
  )
}

const noRaycast: Mesh['raycast'] = () => {}
const READOUT_STYLE: React.CSSProperties = {
  fontSize: 11, lineHeight: '15px', color: 'var(--popover-foreground)', background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 3,
  padding: '2px 6px', pointerEvents: 'none', userSelect: 'none', transform: 'translate(12px, -50%)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
}
