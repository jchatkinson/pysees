import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { CartesianGrid, Label as ChartLabel, Line, LineChart, ReferenceDot, XAxis, YAxis } from 'recharts'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Slider } from '@/app/components/ui/slider'
import { Textarea } from '@/app/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/app/components/ui/toggle-group'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/app/components/ui/chart'
import { useAppStore } from '@/app/store/useAppStore'
import { useUnits } from '@/app/lib/units/useUnits'
import type { FiberSectionItem } from '@/app/types/model'
import { generateLoadingProtocol, type CyclicStrainIncrement, type ProtocolType } from '@/app/lib/materialPreviewProtocol'
import { runSectionPreview, type SectionPreviewMode, type SectionPreviewResult } from '@/app/lib/carapace/sectionPreview'
import { sectionFibers } from '@/app/lib/sections/fibers'

const PROTOCOL_ITEMS = [{ value: 'monotonic', label: 'Monotonic' }, { value: 'cyclic', label: 'Cyclic' }, { value: 'custom', label: 'Custom' }]
const INCREMENT_ITEMS = [{ value: 'evenly_per_cycle', label: 'Grow each cycle' }, { value: 'none', label: 'Constant amplitude' }]
const chartConfig = { y: { label: 'Response', color: '#0ea5e9' } } as const
const protocolConfig = { v: { label: 'Target', color: '#22c55e' } } as const
const ANIMATION_MS = 4000

function formatTick(value: number): string {
  if (value === 0) return '0'
  const abs = Math.abs(value)
  if (abs >= 1e5 || abs < 1e-3) return value.toExponential(1).replace('e+', 'e')
  return String(Number(value.toPrecision(3)))
}

/** The protocol and response of a fiber section driven in Carapace: moment–curvature under a held axial load, or axial force–strain.
 * `children` is the section as drawn (saved or still being edited). */
export function SectionResponsePanel({ children, chartClassName = 'h-64' }: { children: readonly FiberSectionItem[]; chartClassName?: string }) {
  const materials = useAppStore((s) => s.model.materials)
  const is3d = useAppStore((s) => s.model.config?.ndm === 3)
  const u = useUnits()

  const [mode, setMode] = useState<SectionPreviewMode>('moment')
  const [axis, setAxis] = useState<'z' | 'y'>('z')
  const [axialText, setAxialText] = useState('0')
  const [protocolType, setProtocolType] = useState<ProtocolType>('cyclic')
  const [maxText, setMaxText] = useState('')
  const [cycles, setCycles] = useState('4')
  const [increment, setIncrement] = useState<CyclicStrainIncrement>('evenly_per_cycle')
  const [steps, setSteps] = useState('200')
  const [customText, setCustomText] = useState('')
  const [result, setResult] = useState<SectionPreviewResult | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [shown, setShown] = useState<number | null>(null)
  const job = useRef(0)
  const raf = useRef(0)
  const [animToken, setAnimToken] = useState(0)

  // Curvature shows per displayed length; strain is dimensionless.
  const lengthFactor = u.toDisplay('length', 1)
  const lenSym = u.symbol('length')
  const kappaUnit = lenSym ? `1/${lenSym}` : ''
  const toDisplayDef = (v: number) => (mode === 'moment' ? v / lengthFactor : v)
  const fromDisplayDef = (v: number) => (mode === 'moment' ? v * lengthFactor : v)

  // A default peak: 1% strain at the extreme fiber (curvature 0.02 / depth), or 0.5% axial strain.
  const depth = useMemo(() => {
    const { fibers } = sectionFibers(children)
    const c = fibers.map((f) => (axis === 'y' ? f.z : f.y))
    return c.length ? Math.max(...c) - Math.min(...c) : 0
  }, [children, axis])
  const autoMax = mode === 'axial' ? 0.005 : depth > 0 ? 0.02 / depth : 1e-4
  const autoMaxDisplay = Number(toDisplayDef(autoMax).toPrecision(2))
  const maxValue = maxText.trim() === '' ? autoMax : fromDisplayDef(Number(maxText))

  const protocol = useMemo(() => {
    if (protocolType === 'custom') {
      const values = customText.split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite)
      return values.length ? values.map(fromDisplayDef) : [0, maxValue / 2, -maxValue / 2, maxValue, -maxValue, 0]
    }
    return generateLoadingProtocol({ type: protocolType, maxStrain: maxValue, approxSteps: Number(steps), numberOfCycles: Number(cycles), strainIncrement: increment, customText: '' })
    // fromDisplayDef depends only on mode and lengthFactor
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [protocolType, customText, maxValue, steps, cycles, increment, mode, lengthFactor])
  const axial = mode === 'moment' ? u.fromDisplay('force', Number(axialText) || 0) : 0

  // Any change to the section or the inputs makes the last result stale.
  useEffect(() => {
    job.current++
    /* eslint-disable react-hooks/set-state-in-effect -- clear the stale result alongside cancelling its run */
    setResult(null); setFailure(null); setRunning(false); setShown(null)
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [children, materials, protocol, axial, axis, mode])
  useEffect(() => () => { job.current++ }, [])

  const run = () => {
    const id = ++job.current
    setRunning(true); setFailure(null); setResult(null); setShown(null)
    runSectionPreview(children, materials, { mode, axis, axial, protocol }, { isCancelled: () => job.current !== id }).then(
      (r) => { if (job.current === id) { setResult(r); setShown(0); setRunning(false) } },
      (e) => { if (job.current === id) { setFailure(e instanceof Error ? e.message : String(e)); setRunning(false) } },
    )
  }

  const points = useMemo(() => result?.points ?? [], [result])
  // Animate the trace in when a run finishes or on Animate; scrubbing the slider stops it.
  useEffect(() => {
    if (!result?.points.length) return
    const n = result.points.length, t0 = performance.now()
    const tick = (ts: number) => {
      const next = Math.min(n, Math.round(((ts - t0) / ANIMATION_MS) * n))
      setShown(next)
      if (next < n) raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  }, [result, animToken])

  const data = useMemo(() => points.map((p) => mode === 'moment'
    ? { x: p.kappa / lengthFactor, y: u.toDisplay('moment', p.m) }
    : { x: p.eps, y: u.toDisplay('force', p.n) }), [points, mode, lengthFactor, u])
  const domain = (key: 'x' | 'y'): [number, number] => {
    let lo = 0, hi = 0
    for (const d of data) { lo = Math.min(lo, d[key]); hi = Math.max(hi, d[key]) }
    return [lo, hi === lo ? lo + 1 : hi]
  }
  const count = shown === null ? data.length : Math.min(shown, data.length)
  const visible = data.slice(0, count)
  const lead = visible[visible.length - 1]
  const peak = data.reduce<{ x: number; y: number } | null>((a, d) => (!a || Math.abs(d.y) > Math.abs(a.y) ? d : a), null)
  const xLabel = mode === 'moment' ? `Curvature${kappaUnit ? ` (${kappaUnit})` : ''}` : 'Axial strain'
  const yLabel = mode === 'moment' ? `Moment ${axis === 'y' ? 'My' : 'Mz'}${u.symbol('moment') ? ` (${u.symbol('moment')})` : ''}` : `Axial force${u.symbol('force') ? ` (${u.symbol('force')})` : ''}`
  const defLabel = mode === 'moment' ? `curvature${kappaUnit ? `, ${kappaUnit}` : ''}` : 'strain'
  // Where a run stopped, in display units.
  const sig = (v: number) => String(Number(v.toPrecision(3)))
  const withUnit = (v: number, unit: string) => `${sig(v)}${unit ? ` ${unit}` : ''}`
  const defText = (v: number) => mode === 'moment' ? `curvature ${withUnit(v / lengthFactor, kappaUnit)}` : `strain ${sig(v)}`
  const stopped = result?.failure
  const stopMessage = !result?.error ? null : !stopped ? result.error
    : stopped.phase === 'axial'
      ? `${result.error} The section carried ${withUnit(u.toDisplay('force', stopped.reached), u.symbol('force'))} of the ${withUnit(u.toDisplay('force', stopped.load), u.symbol('force'))} asked for.`
      : `${result.error} Stopped going to ${defText(stopped.target)} (target ${stopped.index + 1} of ${protocol.length}). Last converged at ${defText(mode === 'moment' ? stopped.last.kappa : stopped.last.eps)}, ${mode === 'moment'
        ? `moment ${withUnit(u.toDisplay('moment', stopped.last.m), u.symbol('moment'))}`
        : `axial force ${withUnit(u.toDisplay('force', stopped.last.n), u.symbol('force'))}`}.`
  const protocolData = useMemo(() => protocol.map((v, i) => ({ i, v: toDisplayDef(v) })), [protocol]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid gap-2 text-xs">
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1">
          <Label>Response</Label>
          <ToggleGroup variant="outline" size="sm" className="w-full" value={[mode]} onValueChange={(v) => v[0] && setMode(v[0] as SectionPreviewMode)}>
            <ToggleGroupItem value="moment" className="h-7 flex-1 text-xs">Moment–curvature</ToggleGroupItem>
            <ToggleGroupItem value="axial" className="h-7 flex-1 text-xs">Axial</ToggleGroupItem>
          </ToggleGroup>
        </div>
        {mode === 'moment' && (
          <div className="grid gap-1">
            <Label>Bending about</Label>
            <ToggleGroup variant="outline" size="sm" className="w-full" value={[axis]} onValueChange={(v) => v[0] && setAxis(v[0] as 'z' | 'y')} disabled={!is3d}>
              <ToggleGroupItem value="z" className="h-7 flex-1 text-xs">z (Mz)</ToggleGroupItem>
              {is3d && <ToggleGroupItem value="y" className="h-7 flex-1 text-xs">y (My)</ToggleGroupItem>}
            </ToggleGroup>
          </div>
        )}
        {mode === 'moment' && (
          <div className="grid gap-1">
            <Label>Axial load, held{u.symbol('force') ? ` (${u.symbol('force')})` : ''}</Label>
            <Input className="h-7" type="number" value={axialText} onChange={(e) => setAxialText(e.target.value)} title="Applied before bending and held; compression negative" />
          </div>
        )}
        <div className="grid gap-1">
          <Label>Protocol</Label>
          <Select items={PROTOCOL_ITEMS} value={protocolType} onValueChange={(v) => setProtocolType(v as ProtocolType)}>
            <SelectTrigger className="h-7 w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{PROTOCOL_ITEMS.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {protocolType !== 'custom' && (
          <>
            <div className="grid gap-1">
              <Label>Peak {defLabel}</Label>
              <Input className="h-7" type="number" value={maxText} placeholder={`${autoMaxDisplay} (auto)`} onChange={(e) => setMaxText(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label>Steps (approx.)</Label>
              <Input className="h-7" type="number" min={10} value={steps} onChange={(e) => setSteps(e.target.value)} />
            </div>
          </>
        )}
        {protocolType === 'cyclic' && (
          <>
            <div className="grid gap-1">
              <Label>Cycles</Label>
              <Input className="h-7" type="number" min={1} value={cycles} onChange={(e) => setCycles(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label>Amplitude</Label>
              <Select items={INCREMENT_ITEMS} value={increment} onValueChange={(v) => setIncrement(v as CyclicStrainIncrement)}>
                <SelectTrigger className="h-7 w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{INCREMENT_ITEMS.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </>
        )}
      </div>
      {protocolType === 'custom' && (
        <div className="grid gap-1">
          <Label>Targets ({defLabel}), comma or space separated</Label>
          <Textarea value={customText} onChange={(e) => setCustomText(e.target.value)} rows={2} className="text-xs [field-sizing:fixed] h-16" placeholder={[0, 0.5, -0.5, 1, -1, 0].map((f) => Number((f * autoMaxDisplay).toPrecision(2))).join(', ')} />
        </div>
      )}
      <div>
        <div className="mb-0.5 flex justify-between text-[10px] text-muted-foreground"><span>Protocol ({defLabel})</span><span>{protocol.length} targets</span></div>
        <ChartContainer config={protocolConfig} className="h-16 w-full">
          <LineChart data={protocolData} margin={{ left: 2, right: 6, top: 4, bottom: 2 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="i" hide />
            <YAxis tickLine={false} axisLine={false} width={40} tick={{ fontSize: 9 }} tickFormatter={formatTick} />
            <Line type="linear" dataKey="v" stroke={protocolConfig.v.color} strokeWidth={1.25} dot={false} isAnimationActive={false} />
          </LineChart>
        </ChartContainer>
      </div>
      <div className="rounded border p-2">
        <div className="mb-1 flex items-center justify-between text-[10px] text-muted-foreground">
          <span>{running ? 'Running…' : peak ? `Peak ${formatTick(peak.y)} at ${formatTick(peak.x)}` : 'Run to see the response'}</span>
          <span>{count}/{data.length} points</span>
        </div>
        <ChartContainer config={chartConfig} className={`${chartClassName} w-full`}>
          <LineChart data={visible} margin={{ left: 4, right: 12, top: 6, bottom: 4 }}>
            <CartesianGrid />
            <XAxis type="number" dataKey="x" domain={domain('x')} tickLine={false} axisLine={false} minTickGap={20} tick={{ fontSize: 9 }} tickFormatter={formatTick} height={36}>
              <ChartLabel value={xLabel} position="insideBottom" offset={0} style={{ fontSize: 10, fill: 'var(--muted-foreground)' }} />
            </XAxis>
            <YAxis type="number" domain={domain('y')} tickLine={false} axisLine={false} width={56} tick={{ fontSize: 9 }} tickFormatter={formatTick}>
              <ChartLabel value={yLabel} angle={-90} position="insideLeft" offset={4} style={{ fontSize: 10, fill: 'var(--muted-foreground)', textAnchor: 'middle' }} />
            </YAxis>
            <ChartTooltip content={<ChartTooltipContent />} />
            <Line type="linear" dataKey="y" stroke={chartConfig.y.color} strokeWidth={1.75} dot={false} isAnimationActive={false} />
            {lead && <ReferenceDot x={lead.x} y={lead.y} r={4} fill={chartConfig.y.color} stroke="var(--background)" strokeWidth={1.5} />}
          </LineChart>
        </ChartContainer>
      </div>
      {(failure || stopMessage) && <p className="text-[11px] text-destructive">{failure ?? stopMessage}</p>}
      {result?.warnings.map((w) => <p key={w} className="text-[11px] text-muted-foreground">{w}</p>)}
      <div className="flex items-center gap-2">
        {running
          ? <Button size="sm" variant="outline" onClick={() => { job.current++; setRunning(false) }}><Square className="mr-1 size-3.5" />Stop</Button>
          : <Button size="sm" onClick={run} disabled={!children.length}><Play className="mr-1 size-3.5" />Run</Button>}
        <Button size="sm" variant="outline" disabled={running || !data.length} onClick={() => setAnimToken((t) => t + 1)}>Animate</Button>
        <Slider className="ml-2 flex-1" value={[count]} min={0} max={Math.max(1, data.length)} step={1} disabled={!data.length}
          onValueChange={(v) => { cancelAnimationFrame(raf.current); setShown((Array.isArray(v) ? v[0] : v) ?? 0) }} />
      </div>
    </div>
  )
}
