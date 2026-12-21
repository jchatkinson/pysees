import { CheckCircle2, X, XCircle } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import { Progress } from '@/app/components/ui/progress'
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover'
import { shownRun, useAppStore } from '@/app/store/useAppStore'
import type { CompileDiagnostic } from '@/app/lib/compileAnalysisSequence'
import { formatDuration, pieceText, runFraction, runSteps, stageStates, timeRemaining, VERDICT_COLORS, VERDICT_HINTS, type RunProgress } from '@/app/lib/carapace/runProgress'

const mb = (bytes: number | undefined) => (bytes === undefined ? '—' : bytes > 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(2)} GB` : `${(bytes / 2 ** 20).toFixed(1)} MB`)
import { percent } from '@/app/lib/carapace/runAttention'

/** Iterations per step over the run (mean, and max as a fainter line), cutbacks as red ticks, recovered steps as dots coloured by verdict. */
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
        {h.filter((pt) => pt.cutbacks > 0 && !pt.recovered).map((pt, i) => <line key={i} x1={x(pt.elapsed)} x2={x(pt.elapsed)} y1={H - 6} y2={H} className="stroke-destructive" />)}
        {h.filter((pt) => pt.recovered).map((pt, i) => <circle key={`r${i}`} cx={x(pt.elapsed)} cy={H - 3} r={2} fill={VERDICT_COLORS[pt.verdict ?? ''] ?? '#6b7280'}><title>{pt.recovered} recovered step(s){pt.verdict ? `, ${pt.verdict}` : ''}</title></circle>)}
      </svg>
    </div>
  )
}

/** Recovery, both diagnostics levels: the step being worked on, the piece size carried across steps, recovered steps, the last failure
 * and the costliest step so far. */
function Recovery({ p, running }: { p: RunProgress; running: boolean }) {
  const r = p.record
  if (!r) return null
  const at = running ? r.inStep : undefined
  const failure = r.lastFailure, worst = r.worst
  if (!at && !p.carried && !r.recovered && !failure && !(worst && worst.seconds >= 1)) return null
  return (
    <div className="space-y-0.5 tabular-nums">
      {at && (
        <div className="text-amber-700 dark:text-amber-400">
          In recovery: step {at.stageStep} · attempt {at.attempts + 1} ({at.nextAlgorithm}) · {pieceText(at.halvings)} · {Math.round(at.fraction * 100)}% of the step · {formatDuration(at.seconds)} in this step
        </div>
      )}
      {running && p.carried && <div className="text-muted-foreground">Running at {pieceText(p.carried.halvings)} since t = {p.carried.since.toPrecision(4)}</div>}
      {!!r.recovered && <div className="text-muted-foreground">{r.recovered} step(s) recovered</div>}
      {failure && (
        <div title={failure.verdict ? VERDICT_HINTS[failure.verdict] : undefined}>
          <span className="text-muted-foreground">Last failure: step {failure.stageStep} (t = {failure.time.toPrecision(4)}), </span>
          {failure.verdict && <span style={{ color: VERDICT_COLORS[failure.verdict] }}>{failure.verdict}</span>}
          <span className="text-muted-foreground">, {failure.failedAttempts} failed attempt(s){failure.deepestHalving ? `, down to ${pieceText(failure.deepestHalving)}` : ''}</span>
          {failure.verdict && <div className="text-muted-foreground">{VERDICT_HINTS[failure.verdict]}</div>}
        </div>
      )}
      {worst && worst.seconds >= 1 && <div className="text-muted-foreground">Costliest step: {worst.stageStep}{worst.stageId ? ` of ${worst.stageId}` : ''}, {formatDuration(worst.seconds)}</div>}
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
        <div className="flex justify-between"><span className="font-medium">{running ? `Running ${percent(f)}` : r?.done ? 'Finished' : 'Stopped'}</span><span className="text-muted-foreground tabular-nums">{Math.floor(steps.done)} / {steps.total} steps</span></div>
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
      <Recovery p={p} running={running} />
      <Convergence p={p} />
      {running && (r?.recordedSamples ?? 0) > 0 && (
        <Button size="sm" variant="outline" className="h-6 text-xs" title="Draw the newest step written so far (results are readable while the run goes on)" onClick={() => void useAppStore.getState().showLatestStep()}>Show latest step</Button>
      )}
    </div>
  )
}

/** A run's diagnostics (compile and pre-flight), each with Select for the nodes and elements it names that are still in the model. */
export function RunDiagnosticsList({ diagnostics }: { diagnostics: CompileDiagnostic[] }) {
  const select = ({ nodes, elements }: NonNullable<CompileDiagnostic['select']>) => {
    const { model, setSceneSelection } = useAppStore.getState()
    setSceneSelection({ nodes: nodes.filter((n) => model.nodes.has(n)), elements: elements.filter((e) => model.elements.has(e)) })
  }
  if (!diagnostics.length) return <p className="text-muted-foreground/60 py-1">No diagnostics.</p>
  return <>{diagnostics.map((d, i) => (
    <p key={i} className={d.severity === 'error' ? 'text-destructive' : d.severity === 'warning' ? 'text-amber-600' : 'text-muted-foreground'}>
      [{d.severity}] {d.message}
      {d.select && <button className="ml-1 underline hover:text-foreground" onClick={() => select(d.select!)}>Select</button>}
    </p>
  ))}</>
}

/** Status bar, once a run has ended: how it ended; click for its progress, convergence and diagnostics. Stays until the next run, Clear or a new project. */
function LastRunStatus() {
  const run = useAppStore(shownRun), stale = useAppStore((s) => s.carapaceRun.status === 'idle')
  const problems = run.diagnostics.filter((d) => d.severity !== 'info').length
  const elapsed = run.progress?.record?.elapsed
  const text = run.status === 'done' ? 'Run complete' : run.status === 'cancelled' ? 'Run cancelled' : 'Run failed'
  return (
    <Popover>
      <PopoverTrigger render={<button className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent" aria-label="Last run" title="The last run's progress and diagnostics" />}>
        {run.status === 'done' ? <CheckCircle2 className="size-3 text-emerald-600" /> : <XCircle className={`size-3 ${run.status === 'error' ? 'text-destructive' : ''}`} />}
        <span className="tabular-nums">{text}{elapsed ? ` · ${formatDuration(elapsed)}` : ''}{problems ? ` · ${problems} warning${problems > 1 ? 's' : ''}` : ''}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="max-h-[70vh] w-80 overflow-auto">
        {stale && <p className="text-[11px] text-muted-foreground">The model or analysis has changed since this run.</p>}
        {run.error && <p className="text-[11px] text-destructive">{run.error}</p>}
        {run.progress?.record && <RunProgressDetails p={run.progress} running={false} />}
        <div className="space-y-0.5 text-[11px]"><div className="font-medium">Diagnostics</div><RunDiagnosticsList diagnostics={run.diagnostics} /></div>
      </PopoverContent>
    </Popover>
  )
}

/** Status bar: a compact bar with percent and time left while a run goes on; click for the details, × to cancel. Afterwards, the last run (`LastRunStatus`). */
export function RunProgressStatus() {
  const run = useAppStore(shownRun)
  const cancel = useAppStore((s) => s.cancelCarapaceRun)
  const detach = useAppStore((s) => s.detachNativeRun)
  if (run.status === 'done' || run.status === 'error' || run.status === 'cancelled') return <LastRunStatus />
  if (run.status !== 'running' || !run.progress) return null
  const p = run.progress, f = runFraction(p), left = timeRemaining(p)
  return (
    <div className="flex items-center gap-1">
      <Popover>
        <PopoverTrigger render={<button className="flex items-center gap-2 rounded px-1.5 py-0.5 hover:bg-accent" aria-label="Run progress" />}>
          <Progress value={f === null ? null : f * 100} className="w-24" />
          <span className="tabular-nums">{run.engine === 'native' ? 'Native ' : ''}{percent(f)}{left !== null ? ` · ${formatDuration(left)} left` : ''}</span>
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="max-h-[70vh] w-80 overflow-auto"><RunProgressDetails p={p} running />{run.diagnostics.length > 0 && <div className="space-y-0.5 text-[11px]"><div className="font-medium">Diagnostics</div><RunDiagnosticsList diagnostics={run.diagnostics} /></div>}</PopoverContent>
      </Popover>
      {run.engine === 'native' && <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" title="Stop following this run here; it goes on natively (Results › Runs)" onClick={detach}>Detach</Button>}
      <Button variant="ghost" size="icon" className="size-6" aria-label="Cancel the run" title="Cancel the run" onClick={cancel}><X className="size-3.5" /></Button>
    </div>
  )
}
