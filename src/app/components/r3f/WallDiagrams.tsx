import { useEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, DoubleSide } from 'three'
import { useAppStore } from '@/app/store/useAppStore'
import { isDiagramType, type DiagramType } from '@/app/types/resultsView'
import { useWallPiers } from '@/app/lib/resultsStorage/useWallPiers'
import { useCurrentCase } from '@/app/lib/resultsStorage/useCases'
import { wallDiagram, wallPeak, wallReference, WALL_FILL } from '@/app/lib/wallDiagrams'
import { modelMetrics } from '@/app/lib/resultsScale'
import { rgbOf } from '@/app/lib/sceneStyle'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { useUnits } from '@/app/lib/units/useUnits'
import { resultUnit, withUnit } from '@/app/lib/units/resultUnits'
import { useSegmentLines } from './batchHooks'
import { DIAGRAM_LABEL_STYLE, DIAGRAM_LINE_PX } from './diagramStyle'
import { SceneLabels, type SceneLabel } from './SceneLabels'
import type { SceneIndex } from './sceneIndex'

/** Fill opacity against a member diagram's: these lie in the walls' own surfaces. */
const FILL = 1.7
/** Steps of a case read for its walls' largest value, its last one included. */
const SAMPLES = 24

/** The walls' own force diagrams (`wallDiagram`) with a member force shown: each wall's P, V2, V3, T, M2 or M3 up its centreline, story by story. */
export function WallDiagramLayer({ index }: { index: SceneIndex }) {
  const type = useAppStore((s) => (s.resultsView.runId !== null && s.resultsView.wallDiagrams && isDiagramType(s.resultsView.type) ? s.resultsView.type : null))
  return type && index.ndm === 3 ? <WallDiagrams index={index} type={type} /> : null
}

function WallDiagrams({ index, type }: { index: SceneIndex; type: DiagramType }) {
  const { piers, values, rowAt, key } = useWallPiers()
  const { series } = useCurrentCase()
  const model = useAppStore((s) => s.model)
  const size = useAppStore((s) => s.resultsView.wallDiagramSize)
  const fill = useAppStore((s) => s.resultsView.fillDiagrams)
  const showValues = useAppStore((s) => s.resultsView.showValues)
  const { colors, opacities } = useSceneStyle()
  const rf = useResultFormat(), units = useUnits()
  const invalidate = useThree((s) => s.invalidate)

  // One scale for the case, from its largest value over a sample of its steps; the shown step's own until they are read.
  const first = series?.first ?? 0, count = series?.count ?? 0, caseKey = `${key}|${first}|${count}|${type}`
  const [peak, setPeak] = useState<{ key: string; value: number } | null>(null)
  useEffect(() => {
    if (!rowAt) return
    let live = true
    const n = Math.min(count, SAMPLES), steps = Array.from({ length: n }, (_, k) => first + Math.round(((k + 1) * count) / n) - 1)
    Promise.all(steps.map(rowAt)).then((rows) => { if (live) setPeak({ key: caseKey, value: Math.max(0, ...rows.map((r) => (r ? wallPeak(type, r) : 0))) }) }).catch(() => {})
    return () => { live = false }
  }, [rowAt, first, count, type, caseKey])
  const reference = useMemo(() => wallReference(piers, modelMetrics(model).diagonal), [piers, model])
  const drawn = useMemo(() => {
    if (!values) return null
    const top = Math.max(wallPeak(type, values), peak?.key === caseKey ? peak.value : 0)
    if (!(top > 0)) return null
    const ids = new Set(index.elementIds)
    return wallDiagram(piers, values, type, (size * reference) / top, { positive: rgbOf(colors.positive), negative: rgbOf(colors.negative) }, (p) => p.bottom.corners.some((c) => ids.has(c.element)) || p.top.corners.some((c) => ids.has(c.element)))
  }, [values, peak, caseKey, index, piers, type, size, reference, colors.positive, colors.negative])

  const geometry = useMemo(() => {
    const g = new BufferGeometry()
    for (const name of ['position', 'color']) g.setAttribute(name, new BufferAttribute(new Float32Array(WALL_FILL * piers.length), 3))
    return g
  }, [piers])
  useEffect(() => () => geometry.dispose(), [geometry])
  const lines = useSegmentLines(4 * piers.length, colors.diagramOutline, DIAGRAM_LINE_PX)
  useEffect(() => {
    lines.write((buf) => { buf.fill(0); if (drawn) buf.set(drawn.lines) })
    if (drawn) for (const [name, data] of [['position', drawn.fill], ['color', drawn.color]] as const) { const a = geometry.getAttribute(name) as BufferAttribute; (a.array as Float32Array).set(data); a.needsUpdate = true }
    geometry.setDrawRange(0, drawn ? (WALL_FILL / 3) * drawn.count : 0)
    invalidate()
  })
  const labels = useMemo((): SceneLabel[] => {
    if (!drawn || !showValues) return []
    const u = resultUnit(units, type, 'Mx')
    return drawn.labels.map((l) => ({ position: l.position, text: withUnit(rf.label(u.toDisplay(l.value)), u.symbol) }))
  }, [drawn, showValues, units, type, rf])
  if (!drawn) return null
  return (
    <>
      {fill && <mesh geometry={geometry} frustumCulled={false} raycast={noRaycast}><meshBasicMaterial vertexColors transparent opacity={Math.min(1, FILL * opacities.diagramFill)} side={DoubleSide} depthWrite={false} /></mesh>}
      <primitive object={lines.lines} />
      <SceneLabels labels={labels} style={DIAGRAM_LABEL_STYLE} />
    </>
  )
}
const noRaycast = () => {}
