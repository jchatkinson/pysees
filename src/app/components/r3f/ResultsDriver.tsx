import { useEffect, useMemo, useState } from 'react'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { rgbOf } from '@/app/lib/sceneStyle'
import { useAppStore } from '@/app/store/useAppStore'
import { useResultsSource } from '@/app/lib/resultsStorage/useResultsSource'
import { useModalResults } from '@/app/lib/resultsStorage/useModalResults'
import { useCurrentCase } from '@/app/lib/resultsStorage/useCases'
import { useResultFrame } from '@/app/lib/resultsStorage/useResultFrame'
import { modeTranslationPeak, nodeRows, readModeShape } from '@/app/lib/modal'
import { autoModeScale, autoScale, extentKinds, modelMetrics } from '@/app/lib/resultsScale'
import { rowExtents } from '@/app/lib/combos'
import type { RunExtents } from '@/app/types/resultsStorage'
import type { DisplayBuffers } from './displayBuffers'
import { createNodeDisplacements, displaceNodes, fillDeformedSegments, nodeValueLabels, readNodeDisplacements } from './displaced'
import { fillDiagram, type JoistFloorLines } from './diagrams'
import { withJoistFloors } from '@/app/lib/joistFloors'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { readWallMembers, type WallMemberForce } from '@/app/lib/studBuilding'
import { fillContourColors, shellNodalValues } from '@/app/lib/shellContour'
import type { SceneIndex } from './sceneIndex'
import { formatResult } from '@/app/lib/formatResult'
import { useUnits } from '@/app/lib/units/useUnits'
import { withUnit } from '@/app/lib/units/resultUnits'

/** `out = a + t (b - a)`, element-wise. */
function blendRows(a: Float64Array, b: Float64Array, t: number, out: Float64Array): Float64Array {
  for (let i = 0; i < out.length; i++) out[i] = a[i] + t * (b[i] - a[i])
  return out
}

/**
 * Renders nothing: watches the results view (run, step, type, scale) and writes the displayed
 * result into `buffers`. Lives in its own component so per-step changes re-render only this, not the scene.
 */
export function ResultsDriver({ index, buffers }: { index: SceneIndex; buffers: DisplayBuffers }) {
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const stepFrac = useAppStore((s) => s.resultsView.stepFrac)
  const stepTo = useAppStore((s) => s.resultsView.stepTo)
  const type = useAppStore((s) => s.resultsView.type)
  const manualScale = useAppStore((s) => (s.resultsView.type === 'none' ? null : s.resultsView.scales[s.resultsView.type === 'contour' ? 'deformed' : s.resultsView.type]))
  const contour = useAppStore((s) => s.resultsView.contour)
  const contourDeformed = useAppStore((s) => s.resultsView.contourDeformed)
  const setContourRange = useAppStore((s) => s.setContourRange)
  const modeIndex = useAppStore((s) => s.resultsView.mode)
  const phase = useAppStore((s) => s.resultsView.phase)
  const showValues = useAppStore((s) => s.resultsView.showValues)
  const labelDigits = useAppStore((s) => s.numberFormat.labelDigits)
  const units = useUnits()
  const walls = useAppStore((s) => s.resultsView.wallResults)
  const { colors, contourMap } = useSceneStyle()
  const diagramColors = useMemo(() => ({ positive: rgbOf(colors.positive), negative: rgbOf(colors.negative) }), [colors.positive, colors.negative])
  const model = useAppStore((s) => s.model)
  // Each joist floor's joist pieces, for drawing its recorded joists (derived as the compiler does; cached per model).
  const floorLines = useMemo((): JoistFloorLines[] => withJoistFloors(withAnalysisModel(model).model).floors.map((f) => ({ id: f.floor, z: f.spec.level, spacing: f.spec.spacing, joists: f.joists })), [model])
  const source = useResultsSource(runId)
  const modal = useModalResults(type === 'mode' ? runId : null)
  const { current, series } = useCurrentCase()
  const query = useResultFrame()
  // Autoscale from the selected case alone: a gravity case and a pushover case differ by orders of magnitude.
  const first = series?.first
  const last = series ? series.first + series.count - 1 : undefined
  const rows = useMemo(() => nodeRows(modal?.nodeTags ?? []), [modal])
  const metrics = useMemo(() => modelMetrics(model), [model])
  const nodeDisplacements = useMemo(() => createNodeDisplacements(index.nodeIds.length), [index])
  const contourValues = useMemo(() => ({ values: new Float32Array(index.nodeIds.length), counts: new Uint16Array(index.nodeIds.length) }), [index])

  const blendedRow = useMemo(() => (source ? new Float64Array(source.layout.stride) : null), [source])
  const diagramArrays = useMemo(() => ({ fill: buffers.diagramFill, fillColor: buffers.diagramFillColor, lines: buffers.diagramLines }), [buffers])

  // The case's extents for autoscale, read in the background (a scan of the case's stored steps, for the shown kind only). Until
  // they arrive the shown step is scaled by its own values, so the first drawing never waits on the scan; a manual scale needs none.
  const scaleKey = type === 'none' || type === 'mode' ? null : type === 'contour' ? 'deformed' : type
  const extentsKey = source && scaleKey && manualScale === null ? `${query.key}|${first}:${last}|${scaleKey}` : null
  const [caseExtents, setCaseExtents] = useState<{ key: string; value: RunExtents } | null>(null)
  useEffect(() => {
    if (!extentsKey || !source || !scaleKey) return
    let live = true
    query.extents(source, first === undefined || last === undefined ? undefined : { first, last }, extentKinds(scaleKey))
      .then((value) => { if (live) setCaseExtents({ key: extentsKey, value }) }).catch(() => {})
    return () => { live = false }
  }, [extentsKey, source, scaleKey, query, first, last])
  const extents = caseExtents?.key === extentsKey ? caseExtents.value : null

  useEffect(() => {
    if (type === 'mode') return // drawn by the mode-shape effect below
    if (type !== 'contour') setContourRange(null)
    if (type === 'none' || !source) { buffers.reset(); buffers.resetDiagram(); buffers.publishWallMembers(null); return }
    let live = true
    // Smooth playback sits between two steps (the next one, or the first while a loop returns): blend their rows (linear in every recorded column).
    const next = stepFrac > 0 && blendedRow && !query.pick ? query.frame(source, stepTo ?? step + 1) : Promise.resolve(null)
    Promise.all([query.frame(source, step), next]).then(([frame, nextFrame]) => {
      if (!live) return
      if (!frame) { buffers.reset(); buffers.resetDiagram(); return }
      const row = nextFrame && blendedRow ? blendRows(frame.row, nextFrame.row, stepFrac, blendedRow) : frame.row
      // A contour on the undeformed geometry is the same drawing at scale 0.
      const scale = type === 'contour' && !contourDeformed ? 0 : manualScale ?? autoScale(type === 'contour' ? 'deformed' : type, extents ?? rowExtents(source.layout, [row]), metrics, walls)
      if (type === 'deformed' || type === 'contour') {
        readNodeDisplacements(index, source.layout, row, nodeDisplacements)
        displaceNodes(index, nodeDisplacements, scale, buffers.nodePositions)
        fillDeformedSegments(index, nodeDisplacements, scale, buffers.deformedSegments)
        // The contour colours the shells by the chosen resultant, extrapolated from their Gauss points and averaged at shared nodes.
        const range = type === 'contour' ? shellNodalValues(index, source.layout, row, contour, contourValues.values, contourValues.counts) : null
        if (range) { fillContourColors(contourValues.values, range, buffers.contourColors, contourMap); buffers.contourValues.set(contourValues.values) }
        buffers.contourRange = range
        setContourRange(range)
        // In a contour, Values shows the value under the pointer (`ShellSurfaces`) instead of each node's displacements.
        buffers.publish(showValues && type !== 'contour' ? nodeValueLabels(index, source.layout, row, buffers.nodePositions, (v, name) => {
          // Translations convert to the displayed length; rotations stay in radians.
          if (name.startsWith('r')) return formatResult(v, labelDigits, 1e-12, false)
          return withUnit(formatResult(units.toDisplay('length', v), labelDigits, 1e-12, false), units.active ? units.symbol('length') : '')
        }) : [], range !== null)
        buffers.resetDiagram()
      } else {
        // Diagrams sit on the undeformed shape.
        buffers.reset()
        buffers.publishDiagram(fillDiagram(index, source.layout, row, type, scale, diagramArrays, walls, floorLines, diagramColors))
      }
      // For timing tools (scripts/perf-e2e.mjs): a step's result is drawn.
      performance.mark('pysees:result-drawn')
      // Member forces for the extruded framing's colours (axial view, members mode).
      buffers.publishWallMembers(type === 'axial' && walls === 'members'
        ? new Map(index.studWalls.flatMap((w) => { const id = index.elementIds[w.e], c = source.layout.columns.studWall.get(id); return c ? [[id, readWallMembers(c.labels, (k) => row[c.offset + k])] as [number, WallMemberForce[]]] : [] }))
        : null)
    }).catch(() => { if (live) { buffers.reset(); buffers.resetDiagram(); buffers.publishWallMembers(null) } })
    return () => { live = false }
  }, [index, buffers, source, type, step, stepFrac, stepTo, blendedRow, manualScale, showValues, labelDigits, units, metrics, nodeDisplacements, diagramArrays, extents, contour, contourDeformed, contourValues, setContourRange, walls, query, floorLines, diagramColors, contourMap])

  // Mode shapes: the stored shape scaled by cos(phase), through the same deformed-shape drawing as a step's displacements.
  useEffect(() => {
    if (type !== 'mode') return
    const stage = current?.kind === 'modal' ? modal?.stages.find((s) => s.stageIndex === current.stageIndex) : undefined
    const mode = stage?.modes[modeIndex]
    if (!stage || !mode) { buffers.reset(); buffers.resetDiagram(); return }
    const scale = (manualScale ?? autoModeScale(modeTranslationPeak(stage, mode), metrics)) * Math.cos(phase)
    readModeShape(index, rows, stage, mode, nodeDisplacements)
    displaceNodes(index, nodeDisplacements, scale, buffers.nodePositions)
    fillDeformedSegments(index, nodeDisplacements, scale, buffers.deformedSegments)
    buffers.publish([])
    buffers.resetDiagram()
  }, [index, buffers, type, modal, rows, current, modeIndex, phase, manualScale, metrics, nodeDisplacements])

  // Leaving the scene (or a new index) must not leave stale displaced nodes behind.
  useEffect(() => () => { buffers.reset(); buffers.resetDiagram(); buffers.publishWallMembers(null) }, [buffers])

  return null
}
