import { X } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import { Progress } from '@/app/components/ui/progress'
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover'
import { useAppStore } from '@/app/store/useAppStore'
import { formatDuration, runFraction, runSteps, stageStates, timeRemaining, type RunProgress } from '@/app/lib/carapace/runProgress'

const mb = (bytes: number | undefined) => (bytes === undefined ? '—' : bytes > 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(2)} GB` : `${(bytes / 2 ** 20).toFixed(1)} MB`)
import { percent } from '@/app/lib/carapace/runAttention'

/** Iterations per step over the run (mean, and max as a fainter line), cutbacks as red ticks. */
function Convergence({ p }: { p: RunProgress }) {
  const h = p.history.filter((x) => x.steps > 0)
  if (h.length < 2) return <p className="text-muted-foreground">Convergence appears after a few steps.</p>
  const W = 260, H = 48, t0 = h[0].elapsed, t1 = h[h.length - 1].elapsed || 1
  const top = Math.max(2, ...h.map((x) => x.maxIterations))
  const x = (t: number) => ((t - t0) / Math.max(1e-9, t1 - t0)) * W
  const y = (v: number) => H - (v / top) * (H - 4) - 2
  const line = (key: 'iterations' | 'maxIterations') => h.map((pt) => `${x(pt.elapsed).toFixed(1)},${y(pt[key]).toFixed(1)}`).join(' ')
  return (
    <div>
      <div className="text-muted-foreground flex justify-between"><span>Iterations per step</span><span>max {top}</span></div>
      <svg width={W} height={H} className="block">
        <polyline points={line('maxIterations')} fill="none" className="stroke-primary/30" strokeWidth={1} />
        <polyline points={line('iterations')} fill="none" className="stroke-primary" strokeWidth={1.5} />
        {h.filter((pt) => pt.cutbacks > 0).map((pt, i) => <line key={i} x1={x(pt.elapsed)} x2={x(pt.elapsed)} y1={H - 6} y2={H} className="stroke-destructive" />)}
      </svg>
    </div>
  )
}

/** The run's progress in full: run bar and times, each stage, solver work, convergence. */
export function RunProgressDetails({ p, running }: { p: RunProgress; running: boolean }) {
  const r = p.record
  const f = runFraction(p), left = timeRemaining(p), steps = runSteps(p)
  return (
    <div className="space-y-2 text-[11px]">
      <div className="space-y-1">
        <div className="flex justify-between"><span className="font-medium">{running ? `Running ${percent(f)}` : r?.done ? 'Finished' : 'Stopped'}</span><span className="text-muted-foreground tabular-nums">{steps.done} / {steps.total} steps</span></div>
        <Progress value={f === null ? null : f * 100} />
        <div className="text-muted-foreground grid grid-cols-2 gap-x-3 tabular-nums">
          <span>Elapsed {formatDuration(r?.elapsed ?? 0)}</span>
          <span>{running ? `Left ≈ ${left === null ? '—' : formatDuration(left)}` : ''}</span>
          <span>{p.rate > 0 ? `${p.rate >= 10 ? p.rate.toFixed(0) : p.rate.toFixed(1)} steps/s` : ''}</span>
          <span>Results {mb(r?.storeBytes)}</span>
        </div>
      </div>
      <div className="space-y-1">
        {stageStates(p).filter((s) => s.steps > 0).map((s) => (
          <div key={s.id} className="grid grid-cols-[1fr_5rem_3.5rem] items-center gap-2">
            <span className={`truncate ${s.state === 'waiting' ? 'text-muted-foreground' : ''}`}>{s.id} <span className="text-muted-foreground">{s.kind}</span></span>
            <Progress value={(s.done / s.steps) * 100} />
            <span className="text-muted-foreground text-right tabular-nums">{s.done}/{s.steps}</span>
          </div>
        ))}
      </div>
      {r && (r.kind === 'static' || r.kind === 'transient') && (
        <div className="text-muted-foreground tabular-nums">Last step: {r.iterations.last} iteration(s){r.kind === 'static' ? `, load factor ${r.pseudoTime.toPrecision(4)}` : `, t = ${r.pseudoTime.toPrecision(4)}`}{r.cutbacks ? `, ${r.cutbacks} cutback(s) lately` : ''}</div>
      )}
      <Convergence p={p} />
      {running && (r?.recordedSamples ?? 0) > 0 && (
        <Button size="sm" variant="outline" className="h-6 text-xs" title="Draw the newest step written so far (results are readable while the run goes on)" onClick={() => void useAppStore.getState().showLatestStep()}>Show latest step</Button>
      )}
    </div>
  )
}

/** Status bar: a compact bar with percent and time left while a run goes on; click for the details, × to cancel. */
export function RunProgressStatus() {
  const run = useAppStore((s) => s.carapaceRun)
  const cancel = useAppStore((s) => s.cancelCarapaceRun)
  const detach = useAppStore((s) => s.detachNativeRun)
  if (run.status !== 'running' || !run.progress) return null
  const p = run.progress, f = runFraction(p), left = timeRemaining(p)
  return (
    <div className="flex items-center gap-1">
      <Popover>
        <PopoverTrigger render={<button className="flex items-center gap-2 rounded px-1.5 py-0.5 hover:bg-accent" aria-label="Run progress" />}>
          <Progress value={f === null ? null : f * 100} className="w-24" />
          <span className="tabular-nums">{run.engine === 'native' ? 'Native ' : ''}{percent(f)}{left !== null ? ` · ${formatDuration(left)} left` : ''}</span>
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="w-80"><RunProgressDetails p={p} running /></PopoverContent>
      </Popover>
      {run.engine === 'native' && <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" title="Stop following this run here; it goes on natively (Results › Runs)" onClick={detach}>Detach</Button>}
      <Button variant="ghost" size="icon" className="size-6" aria-label="Cancel the run" title="Cancel the run" onClick={cancel}><X className="size-3.5" /></Button>
    </div>
  )
}
