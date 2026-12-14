import { useMemo, useRef, useState } from 'react'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { useFrame } from '@react-three/fiber'
import { DoubleSide } from 'three'
import type { Mesh } from 'three'
import { useAppStore } from '@/app/store/useAppStore'
import { isDiagramType } from '@/app/types/resultsView'
import { BufferLines } from './BufferLines'
import { LABEL_LIMIT } from './utils'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { useUnits } from '@/app/lib/units/useUnits'
import { resultUnit, withUnit } from '@/app/lib/units/resultUnits'
import { SceneLabels, type SceneLabelStyle } from './SceneLabels'
import type { DiagramLabel, DisplayBuffers } from './displayBuffers'

// Outline colour and fill opacity: `lib/sceneStyle.ts`.
const OUTLINE_WIDTH_PX = 1.5

const LABEL_STYLE: SceneLabelStyle = { size: 9, color: '#0f172a', anchor: 'center', box: { fill: 'rgba(255,255,255,0.85)', stroke: 'transparent', padX: 3, height: 14, radius: 2 }, lift: 32 }


function DiagramFill({ buffers }: { buffers: DisplayBuffers }) {
  const ref = useRef<Mesh>(null)
  const seen = useRef(-1)
  const opacity = useSceneStyle().opacities.diagramFill
  useFrame(() => {
    const m = ref.current
    if (!m) return
    m.visible = buffers.diagramActive
    if (!m.visible || seen.current === buffers.diagramVersion) return
    m.geometry.attributes.position.needsUpdate = true
    m.geometry.attributes.color.needsUpdate = true
    m.geometry.setDrawRange(0, buffers.diagramFillVertices)
    seen.current = buffers.diagramVersion
  })
  return (
    <mesh ref={ref} frustumCulled={false} visible={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[buffers.diagramFill, 3]} />
        <bufferAttribute attach="attributes-color" args={[buffers.diagramFillColor, 3]} />
      </bufferGeometry>
      <meshBasicMaterial vertexColors transparent opacity={opacity} side={DoubleSide} depthWrite={false} />
    </mesh>
  )
}

function DiagramLabels({ buffers }: { buffers: DisplayBuffers }) {
  const [shown, setShown] = useState<{ version: number; labels: DiagramLabel[] }>({ version: -1, labels: [] })
  const rf = useResultFormat()
  const units = useUnits()
  const type = useAppStore((s) => s.resultsView.type)
  const contour = useAppStore((s) => s.resultsView.contour)
  useFrame(() => { if (shown.version !== buffers.diagramVersion) setShown({ version: buffers.diagramVersion, labels: buffers.diagramActive ? buffers.diagramLabels : [] }) })
  const labels = useMemo(() => {
    if (shown.labels.length > LABEL_LIMIT) return []
    const u = resultUnit(units, type, contour), perLength = units.toDisplay('length', 1), lengthSym = units.active ? `/${units.symbol('length')}` : ''
    return shown.labels.filter((l) => Math.abs(l.value) > 1e-9).map((l) => ({ position: l.position as [number, number, number], text: l.perLength ? withUnit(rf.label(u.toDisplay(l.value) / perLength), u.symbol && u.symbol + lengthSym) : withUnit(rf.label(u.toDisplay(l.value)), u.symbol) }))
  }, [shown, rf, units, type, contour])
  return <SceneLabels labels={labels} style={LABEL_STYLE} />
}

/** N/V/M/T force diagrams (filled, outlined, optionally labelled) drawn from the buffers ResultsDriver fills. */
export function DiagramLayer({ buffers }: { buffers: DisplayBuffers }) {
  const active = useAppStore((s) => s.resultsView.runId !== null && isDiagramType(s.resultsView.type))
  const fill = useAppStore((s) => s.resultsView.fillDiagrams)
  const showValues = useAppStore((s) => s.resultsView.showValues)
  const { colors } = useSceneStyle()
  if (!active) return null
  return (
    <>
      {fill && <DiagramFill buffers={buffers} />}
      <BufferLines positions={buffers.diagramLines} color={colors.diagramOutline} widthPx={OUTLINE_WIDTH_PX} isActive={() => buffers.diagramActive} getVersion={() => buffers.diagramVersion} getCount={() => buffers.diagramLineSegments} />
      {showValues && <DiagramLabels buffers={buffers} />}
    </>
  )
}
