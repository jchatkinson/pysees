import { useEffect, useMemo, useState } from 'react'
import { resultUnit, withUnit } from '@/app/lib/units/resultUnits'
import { useUnits } from '@/app/lib/units/useUnits'
import { Pause, Play } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { useAppStore } from '@/app/store/useAppStore'
import { useResultsSource } from '@/app/lib/resultsStorage/useResultsSource'
import { useModalResults } from '@/app/lib/resultsStorage/useModalResults'
import { useCurrentCase } from '@/app/lib/resultsStorage/useCases'
import { useResultFrame } from '@/app/lib/resultsStorage/useResultFrame'
import type { StepFrame } from '@/app/lib/resultsStorage/stepFrames'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { modeFrequencyHz, modePeriod, modeTimingText, modeTranslationPeak } from '@/app/lib/modal'
import { autoModeScale, autoScale, modelMetrics, extentKinds } from '@/app/lib/resultsScale'
import type { RunExtents } from '@/app/types/resultsStorage'
import { isDiagramType, type ScaleKey } from '@/app/types/resultsView'
import { useWallPiers } from '@/app/lib/resultsStorage/useWallPiers'
import { contourLevels, CONTOUR_QUANTITIES, rampCss, SHELL_RESULTANT_LABELS, type ContourQuantity } from '@/app/lib/shellContour'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { StudWallResults } from '@/app/components/StudWallResults'
import { JoistFloorResults } from '@/app/components/JoistFloorResults'

const DIRECTIONS = ['UX', 'UY', 'UZ']
/** The scale field: an input, not a result, so it keeps a fixed 4 figures. */
const fmtScale = (v: number) => (v === 0 ? '0' : Number(v.toPrecision(4)).toString())

/** A number field that commits on blur or Enter (`ok` accepts a parsed value). */
function NumberField({ value, onCommit, disabled, ok = (v) => v > 0 }: { value: number; onCommit: (v: number) => void; disabled?: boolean; ok?: (v: number) => boolean }) {
  return <Input key={value} defaultValue={fmtScale(value)} disabled={disabled} className="h-7 flex-1 text-xs"
    onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && ok(v) && v !== value) onCommit(v) }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

const Check = ({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; disabled?: boolean }) =>
  <Label className="flex items-center gap-2 text-[11px] font-normal"><Checkbox checked={checked} disabled={disabled} onCheckedChange={(c) => onChange(Boolean(c))} /> {children}</Label>

/** A titled section of the Results tab that folds away. */
export function ResultsSection({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="group border-b">
      <summary className="cursor-pointer select-none px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground">{title}</summary>
      <div className="grid gap-2 px-2 pb-2 text-xs">{children}</div>
    </details>
  )
}

/** Display settings for the shown result: its scale, the contour's resultant and legend, the mode picker, playback speed and smoothing. */
export function ResultsDisplaySettings() {
  const rv = useAppStore((s) => s.resultsView)
  const set = useAppStore((s) => s.setResultsView)
  const model = useAppStore((s) => s.model)
  const contourRange = useAppStore((s) => s.contourRange)
  const { contourMap } = useSceneStyle()
  const digits = useAppStore((s) => s.numberFormat.digits)
  const rf = useResultFormat()
  const fmt = (v: number) => rf.value(v, 0, false)
  const units = useUnits()
  // The contour legend and line interval in display units (the interval is picked round in them, `contourLevels`).
  const contourUnit = resultUnit(units, 'contour', rv.contour)
  const cfmt = (v: number) => withUnit(rf.value(contourUnit.toDisplay(v), 0, false), contourUnit.symbol)
  const contourStep = contourRange ? contourLevels(contourRange.min, contourRange.max, contourUnit.toDisplay(1)).step : 0
  const source = useResultsSource(rv.runId)
  const { current, series } = useCurrentCase()
  const modal = useModalResults(rv.runId)
  const stage = current?.kind === 'modal' ? modal?.stages.find((s) => s.stageIndex === current.stageIndex) : undefined
  const mode = stage?.modes[rv.mode] ?? stage?.modes[0]
  const query = useResultFrame()
  // A contour is drawn on the deformed shape, so it shares that scale.
  const scaleKey: ScaleKey | null = rv.type === 'none' ? null : rv.type === 'contour' ? 'deformed' : rv.type
  const [extents, setExtents] = useState<{ key: string; value: RunExtents } | null>(null)
  // The same case, range and kinds the results driver asks for, so both share one cached scan; none for a mode shape or a manual scale.
  const extentKey = scaleKey && scaleKey !== 'mode' && rv.scales[scaleKey] === null ? `${query.key}|${scaleKey}` : null
  useEffect(() => {
    if (!source || !series || !extentKey || !scaleKey || scaleKey === 'mode') return
    let live = true
    query.extents(source, { first: series.first, last: series.first + series.count - 1 }, extentKinds(scaleKey)).then((value) => { if (live) setExtents({ key: extentKey, value }) }).catch(() => {})
    return () => { live = false }
  }, [source, series, query, extentKey, scaleKey])
  const metrics = useMemo(() => modelMetrics(model), [model])
  const hasWalls = useWallPiers(isDiagramType(rv.type)).piers.length > 0
  const runExtents = extents?.key === extentKey ? extents.value : null
  const auto = !scaleKey ? 1 : scaleKey === 'mode' ? autoModeScale(stage && mode ? modeTranslationPeak(stage, mode) : 0, metrics) : autoScale(scaleKey, runExtents, metrics, rv.wallResults)
  const manual = scaleKey ? rv.scales[scaleKey] : null
  const scale = manual ?? auto
  const setScale = (value: number | null) => scaleKey && set({ scales: { ...rv.scales, [scaleKey]: value } })
  if (!rv.runId) return <p className="px-2 py-2 text-[11px] text-muted-foreground">Run an analysis to see results.</p>

  return (
    <ResultsSection title="Display settings">
      <div className="flex items-center gap-2">
        <Label className="w-12 shrink-0 text-[11px]">Scale</Label>
        <NumberField value={scale} disabled={!scaleKey || (rv.type === 'contour' && !rv.contourDeformed)} onCommit={setScale} />
        <Check checked={manual === null} disabled={!scaleKey} onChange={(c) => setScale(c ? null : auto)}>Auto</Check>
      </div>

      {isDiagramType(rv.type) && hasWalls && <div className="flex items-center gap-2">
        <Check checked={rv.wallDiagrams} onChange={(c) => set({ wallDiagrams: c })}>Walls, at size</Check>
        <NumberField value={rv.wallDiagramSize} disabled={!rv.wallDiagrams} onCommit={(v) => set({ wallDiagramSize: v })} />
      </div>}
      {rv.showReactions && <Check checked={rv.wallReactions} onChange={(c) => set({ wallReactions: c })}>Each wall's reactions as one (P, V2, V3, T, M2, M3)</Check>}

      {rv.type === 'contour' && <>
        <Select items={CONTOUR_QUANTITIES.map((r) => ({ value: r, label: SHELL_RESULTANT_LABELS[r] }))} value={rv.contour} onValueChange={(v) => set({ contour: v as ContourQuantity })}>
          <SelectTrigger className="h-7 w-full text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{CONTOUR_QUANTITIES.map((r) => <SelectItem key={r} value={r}>{SHELL_RESULTANT_LABELS[r]}</SelectItem>)}</SelectContent>
        </Select>
        <Check checked={rv.contourDeformed} onChange={(c) => set({ contourDeformed: c })}>Plot on deformed shape</Check>
        <Check checked={rv.contourLines} onChange={(c) => set({ contourLines: c })}>Contour lines{rv.contourLines && contourStep > 0 ? `, every ${cfmt(contourStep)}` : ''}</Check>
        <div className="h-2.5 w-full rounded-sm" style={{ background: rampCss(contourMap) }} />
        <div className="flex justify-between text-[10px] text-muted-foreground"><span>{contourRange ? cfmt(contourRange.min) : '–'}</span><span>{rv.contour.startsWith('U') ? 'global' : rv.contour === 'q' ? 'compression positive' : 'local axes, per unit length'}</span><span>{contourRange ? cfmt(contourRange.max) : '–'}</span></div>
      </>}

      {rv.type === 'mode' && stage && <>
        <Select items={stage.modes.map((m, i) => ({ value: String(i), label: `${i + 1} · T = ${fmt(modePeriod(m.frequency))} s · f = ${fmt(modeFrequencyHz(m.frequency))} Hz` }))} value={String(rv.mode)} onValueChange={(v) => set({ mode: Number(v), phase: 0 })}>
          <SelectTrigger className="h-7 w-full text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{stage.modes.map((m, i) => <SelectItem key={i} value={String(i)}>{i + 1} · T = {fmt(modePeriod(m.frequency))} s · f = {fmt(modeFrequencyHz(m.frequency))} Hz</SelectItem>)}</SelectContent>
        </Select>
        {mode && <div className="grid gap-0.5 rounded-md bg-muted/50 px-2 py-1.5 text-[11px]">
          <span className="font-medium">Mode {Math.min(rv.mode, stage.modes.length - 1) + 1}: {modeTimingText(mode, digits)}</span>
          <span className="text-muted-foreground">ω = {fmt(mode.frequency)} rad/s · mass ratio {mode.massRatio.map((r, d) => `${DIRECTIONS[d]} ${(r * 100).toFixed(1)}%`).join(' · ')}</span>
        </div>}
        <div className="flex items-center gap-2">
          <Button size="icon" variant="outline" className="size-7" onClick={() => set({ playing: !rv.playing })}>{rv.playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}</Button>
          <Label className="w-12 shrink-0 text-[11px]">Speed</Label>
          <NumberField value={rv.modeSpeed} onCommit={(v) => set({ modeSpeed: Math.min(v, 10) })} />
          <span className="text-[10px] text-muted-foreground">cycles/s</span>
        </div>
      </>}

      {rv.type !== 'mode' && <>
        <div className="flex items-center gap-2">
          <Label className="w-12 shrink-0 text-[11px]">Speed</Label>
          <NumberField value={rv.fps} onCommit={(v) => set({ fps: Math.min(v, 120) })} />
          <span className="text-[10px] text-muted-foreground">steps/s</span>
        </div>
        <Check checked={rv.loop} onChange={(c) => set({ loop: c })}>Loop playback</Check>
        <Check checked={rv.smooth} onChange={(c) => set({ smooth: c, stepFrac: 0 })}>Smooth (interpolate between steps)</Check>
      </>}
    </ResultsSection>
  )
}

/** The frame at the shown step (or its change over the case, or a combination), copied out of the block cache. */
function useShownFrame() {
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const query = useResultFrame()
  const source = useResultsSource(runId)
  const [frame, setFrame] = useState<{ key: string; value: StepFrame } | null>(null)
  const key = `${query.key}|${step}`
  useEffect(() => {
    if (!source) return
    let live = true
    query.frame(source, step).then((f) => { if (live && f) setFrame({ key, value: { ...f, row: f.row.slice() } }) }).catch(() => {})
    return () => { live = false }
  }, [source, step, query, key])
  return { source, row: frame?.key === key ? frame.value.row : null }
}

/** The stud walls' and joist floors' result tables at the shown step (or its change over the case), when the model has them. */
export function ResultsStudWalls() {
  const { source, row } = useShownFrame()
  if (!source || !row) return null
  return <>
    {source.layout.columns.studWall.size > 0 && <ResultsSection title="Stud walls"><StudWallResults source={source} row={row} /></ResultsSection>}
    {source.layout.columns.joistFloor.size > 0 && <ResultsSection title="Joist floors"><JoistFloorResults source={source} row={row} /></ResultsSection>}
  </>
}
