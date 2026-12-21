import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/app/components/ui/button'
import { useAppStore } from '@/app/store/useAppStore'
import { queryConvergenceReport, queryNonlinearity } from '@/app/lib/resultsStorage/resultsStorageClient'
import { elementTagOf, stepTotals, type ConvergenceReport, type ConvergenceStep, type ElementState } from '@/app/lib/resultsStore/convergence'
import type { AttemptEntry, IterationEntry } from '@/app/lib/resultsStore/reader'
import { formatDuration, pieceText, VERDICT_COLORS, VERDICT_HINTS } from '@/app/lib/carapace/runProgress'

const REGIMES = ['elastic', 'hardening', 'flat', 'softening']
const DOF_NAMES = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz']
const WARNING_TITLES: Record<string, string> = {
  masslessNonlinear: 'Massless nodes held only by nonlinear elements',
  masslessSpringPair: 'Massless node pairs joined only by springs',
  penaltySpring: 'Penalty springs far stiffer than the members',
  flatBranch: 'Materials with a flat post-yield branch',
  stagedNodeMass: 'Staged nodes with mass',
}
const fmtS = (s: number) => (s < 0.01 ? `${(s * 1000).toFixed(1)} ms` : formatDuration(s))

/** Results › Convergence: why steps failed, what recovery did and what it cost, from the shown run's store (both diagnostics levels;
 * high adds each failed attempt's hot DOFs and blamed elements). Pre-flight warnings name the model's nodes and elements. */
export function ConvergencePanel() {
  const runId = useAppStore((s) => s.resultsView.runId)
  const epoch = useAppStore((s) => s.resultsEpoch)
  const [open, setOpen] = useState(false)
  const [report, setReport] = useState<{ runId: string; report: ConvergenceReport | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open || !runId) return
    let live = true
    queryConvergenceReport(runId).then((r) => { if (live) { setReport({ runId, report: r.report }); setError(null) } }).catch((e) => { if (live) setError(String(e)) })
    return () => { live = false }
  }, [open, runId, epoch])
  const r = report?.runId === runId ? report.report : null
  return (
    <details className="group border-b" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer select-none px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground">Convergence</summary>
      <div className="grid gap-2 px-2 pb-2 text-xs">
        {!runId ? <p className="text-muted-foreground">Run an analysis to see how its steps converged.</p>
          : error ? <p className="text-destructive">{error}</p>
            : !r ? <p className="text-muted-foreground">Loading…</p>
              : <Report r={r} />}
      </div>
    </details>
  )
}

function Report({ r }: { r: ConvergenceReport }) {
  const stages = useMemo(() => r.stages.filter((s) => s.kind === 'transient' || s.kind === 'static').filter((s) => r.steps.some((x) => x.stage === s.index)), [r])
  const [stageIndex, setStageIndex] = useState<number | null>(null)
  const stage = stages.find((s) => s.index === stageIndex) ?? stages.find((s) => r.steps.some((x) => x.stage === s.index && x.recovered)) ?? stages[0]
  const steps = useMemo(() => (stage ? r.steps.filter((s) => s.stage === stage.index) : []), [r, stage])
  const [picked, setPicked] = useState<number | null>(null)
  const step = steps.find((s) => s.stageStep === picked) ?? null
  return (
    <>
      <Warnings r={r} />
      {stages.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {stages.map((s) => <Button key={s.index} size="sm" variant={s === stage ? 'secondary' : 'ghost'} className="h-6 px-2 text-[11px]" onClick={() => { setStageIndex(s.index); setPicked(null) }}>{s.id}</Button>)}
        </div>
      )}
      {stage && <Totals r={r} stage={stage.index} steps={steps} />}
      {steps.length > 0 && <Timeline steps={steps} picked={picked} onPick={setPicked} />}
      {step && <StepDetail r={r} step={step} attempts={r.attempts.filter((a) => a.stage === step.stage && a.stageStep === step.stageStep)} />}
      {r.diagnostics === 'high' && stage && <Events r={r} stage={stage.index} steps={steps} onPick={setPicked} />}
      {r.diagnostics === 'high' && <MostNonlinear />}
      <p className="text-muted-foreground">Diagnostics: {r.diagnostics}{r.diagnostics === 'normal' ? ' (Results › Run options › High adds hot spots and element blame)' : ''}</p>
    </>
  )
}

function Warnings({ r }: { r: ConvergenceReport }) {
  const select = useAppStore((s) => s.setSceneSelection)
  if (!r.warnings.length) return null
  return (
    <div className="space-y-1">
      <div className="font-medium">Pre-flight</div>
      {r.warnings.map((w, i) => {
        const nodes = w.nodes.map((n) => r.nodeTags[n]).filter((t) => t !== undefined)
        const elements = w.elements.map(([k, row]) => elementTagOf(r, k, row)).filter((t): t is number => t !== null)
        return (
          <div key={i} className="flex items-start gap-2">
            <div className="flex-1">
              <div className="text-amber-700 dark:text-amber-400">{WARNING_TITLES[w.kind] ?? w.kind}</div>
              <div className="text-muted-foreground">{w.message}{w.materials.length ? ` Materials ${w.materials.map((m) => r.materialTags[m] ?? `#${m}`).join(', ')}.` : ''}</div>
            </div>
            {(nodes.length > 0 || elements.length > 0) && <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => select({ nodes, elements })}>Select</Button>}
          </div>
        )
      })}
    </div>
  )
}

function Totals({ r, stage, steps }: { r: ConvergenceReport; stage: number; steps: ConvergenceStep[] }) {
  const t = stepTotals(steps)
  const c = r.convergence.find((x) => x.stage === stage)
  const failedSeconds = c ? c.algorithms.reduce((a, x) => a + x.secondsFailed, 0) : 0
  if (!t.recovered && !c) return <p className="text-muted-foreground">{steps.length} step(s), {fmtS(t.seconds)}: no step needed recovery.</p>
  return (
    <div className="space-y-1 tabular-nums">
      <div>
        {t.recovered} of {steps.length} step(s) recovered, {t.failed} failed attempt(s), deepest {pieceText(t.deepest)}
        {failedSeconds > 0 && t.seconds > 0 ? `; ${Math.round((failedSeconds / t.seconds) * 100)}% of the stage's ${fmtS(t.seconds)} in failed attempts` : ''}
      </div>
      <div className="flex flex-wrap gap-2">
        {Object.entries(t.byVerdict).map(([v, n]) => <span key={v} title={VERDICT_HINTS[v]}><span style={{ color: VERDICT_COLORS[v] }}>●</span> {v} {n}</span>)}
      </div>
      {c && c.algorithms.length > 0 && (
        <table className="w-full text-[11px]">
          <thead className="text-muted-foreground"><tr><th className="text-left font-normal">Algorithm</th><th className="text-right font-normal">Attempts</th><th className="text-right font-normal">Converged</th><th className="text-right font-normal">s conv.</th><th className="text-right font-normal">s failed</th></tr></thead>
          <tbody>
            {c.algorithms.map((a) => (
              <tr key={a.algorithm}><td>{a.algorithm}</td><td className="text-right">{a.attempts}</td><td className="text-right">{a.attempts ? Math.round((a.converged / a.attempts) * 100) : 0}%</td><td className="text-right">{a.secondsConverged.toFixed(1)}</td><td className="text-right">{a.secondsFailed.toFixed(1)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** One bar per step (height = engine seconds, colour = verdict of its last failed attempt, grey when clean), a band under it for the
 * piece size carried on (darker = smaller). Drag to zoom, double-click to zoom out, click a step for its detail. */
function Timeline({ steps, picked, onPick }: { steps: ConvergenceStep[]; picked: number | null; onPick: (s: number) => void }) {
  const [range, setRange] = useState<[number, number] | null>(null)
  const [drag, setDrag] = useState<[number, number] | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const shown = range ? steps.filter((s) => s.stageStep >= range[0] && s.stageStep <= range[1]) : steps
  const setResultsView = useAppStore((s) => s.setResultsView)
  if (!shown.length) return null
  const W = 280, H = 70, BAND = 6, first = shown[0].stageStep, last = shown[shown.length - 1].stageStep
  const n = last - first + 1, bw = W / n
  const top = Math.max(...shown.map((s) => s.seconds), 1e-9)
  const stepAt = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect()
    return Math.min(last, Math.max(first, first + Math.floor(((clientX - box.left) / box.width) * n)))
  }
  const pick = (s: number) => {
    onPick(s)
    const step = steps.find((x) => x.stageStep === s)
    if (step && step.recorded >= 0) setResultsView({ step: step.recorded, stepFrac: 0, playing: false })
  }
  return (
    <div>
      <div className="text-muted-foreground flex justify-between"><span>Step cost{range ? ` (steps ${first}–${last})` : ''}</span><span>max {fmtS(top)}</span></div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H + BAND + 2}`} className="block w-full cursor-crosshair select-none" style={{ height: H + BAND + 2 }}
        onPointerDown={(e) => { const s = stepAt(e.clientX); setDrag([s, s]); e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerMove={(e) => { if (drag) setDrag([drag[0], stepAt(e.clientX)]) }}
        onPointerUp={() => { if (!drag) return; const [a, b] = [Math.min(...drag), Math.max(...drag)]; setDrag(null); if (b - a >= 2) setRange([a, b]); else pick(a) }}
        onDoubleClick={() => setRange(null)}>
        {shown.map((s) => {
          const x = (s.stageStep - first) * bw, h = Math.max(1, (s.seconds / top) * (H - 2))
          return (
            <g key={s.stageStep}>
              <rect x={x} y={H - h} width={Math.max(bw - (bw > 3 ? 0.5 : 0), 0.6)} height={h} fill={s.verdict ? VERDICT_COLORS[s.verdict] : s.recovered ? '#9ca3af' : '#d1d5db'} />
              {s.end > 0 && <rect x={x} y={H + 2} width={Math.max(bw, 0.6)} height={BAND} fill="#f59e0b" opacity={Math.min(1, 0.2 + s.end / 8)} />}
            </g>
          )
        })}
        {picked !== null && picked >= first && picked <= last && <rect x={(picked - first) * bw} y={0} width={Math.max(bw, 1)} height={H} fill="none" stroke="currentColor" strokeWidth={1} />}
        {drag && <rect x={(Math.min(...drag) - first) * bw} y={0} width={(Math.abs(drag[1] - drag[0]) + 1) * bw} height={H} className="fill-primary/15" />}
      </svg>
      <div className="text-muted-foreground flex flex-wrap gap-x-2 text-[10px]">
        {Object.entries(VERDICT_COLORS).map(([v, c]) => <span key={v}><span style={{ color: c }}>■</span> {v}</span>)}
        <span><span style={{ color: '#f59e0b' }}>■</span> carried piece size</span>
      </div>
    </div>
  )
}

function StepDetail({ r, step, attempts }: { r: ConvergenceReport; step: ConvergenceStep; attempts: AttemptEntry[] }) {
  const select = useAppStore((s) => s.setSceneSelection)
  return (
    <div className="space-y-1 border-t pt-1">
      <div className="font-medium tabular-nums">
        Step {step.stageStep} · t = {step.time.toPrecision(5)} · {fmtS(step.seconds)} · {step.iterations} iteration(s)
        {step.recovered ? ` · ${step.failedAttempts} failed attempt(s), down to ${pieceText(step.deepest)}${step.end ? `, carried on at ${pieceText(step.end)}` : ''}` : ''}
        {step.carried ? ' · went on in the previous step\'s pieces' : ''}
      </div>
      {step.verdict && <div className="text-muted-foreground"><span style={{ color: VERDICT_COLORS[step.verdict] }}>{step.verdict}</span>: {VERDICT_HINTS[step.verdict]}</div>}
      {!attempts.length && <p className="text-muted-foreground">{step.recovered ? 'Its attempts were not logged.' : 'Converged at the first attempt.'}</p>}
      {attempts.map((a) => (
        <div key={a.index} className="space-y-0.5">
          <div className="flex items-center gap-2 tabular-nums">
            <span className="text-muted-foreground">#{a.index + 1}</span>
            <span>{a.algorithm}</span>
            <span className="text-muted-foreground">{pieceText(a.halvings)} · {a.iterations}/{a.maxIter} it · {fmtS(a.seconds)}</span>
            {a.verdict && <span style={{ color: VERDICT_COLORS[a.verdict] }}>{a.verdict}</span>}
          </div>
          {a.record && a.record.length > 0 && <IterationChart record={a.record} />}
          {a.hot && a.hot.length > 0 && (
            <div className="flex items-start gap-2">
              <div className="flex-1 text-muted-foreground">Hot: {a.hot.slice(0, 6).map((h) => `${r.nodeTags[h.node] ?? `#${h.node}`} ${DOF_NAMES[h.dof] ?? h.dof}`).join(', ')}{a.hot.length > 6 ? ` +${a.hot.length - 6}` : ''}</div>
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => select({ nodes: [...new Set(a.hot!.map((h) => r.nodeTags[h.node]).filter((t) => t !== undefined))], elements: [] })}>Select</Button>
            </div>
          )}
          {a.blame && a.blame.length > 0 && (
            <div className="flex items-start gap-2">
              <div className="flex-1 text-muted-foreground">Blamed: {a.blame.slice(0, 5).map((b) => `${elementTagOf(r, b.elementKind, b.row) ?? `${b.elementKind} ${b.row}`} (${b.flips} flip(s), ${REGIMES[b.regime] ?? b.regime} ${b.tangentRatio.toFixed(2)})`).join(', ')}{a.blame.length > 5 ? ` +${a.blame.length - 5}` : ''}</div>
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => select({ nodes: [], elements: a.blame!.map((b) => elementTagOf(r, b.elementKind, b.row)).filter((t): t is number => t !== null) })}>Select</Button>
            </div>
          )}
          {a.cost && <div className="text-muted-foreground tabular-nums">Assembly {fmtS(a.cost.assembly)} · factor {fmtS(a.cost.factorization)} · solve {fmtS(a.cost.solve)} · commit {fmtS(a.cost.commit)}</div>}
        </div>
      ))}
    </div>
  )
}

/** An attempt's |du| (solid) and |r| (dashed) per iteration on a log scale, the iterations that factored the tangent as dots. */
function IterationChart({ record }: { record: IterationEntry[] }) {
  const W = 260, H = 40
  const values = record.flatMap((e) => [e.du, e.residual ?? NaN]).filter((v) => Number.isFinite(v) && v > 0)
  if (!values.length) return null
  const lo = Math.log10(Math.min(...values)), hi = Math.log10(Math.max(...values))
  const x = (i: number) => (record.length > 1 ? (i / (record.length - 1)) * (W - 4) + 2 : W / 2)
  const y = (v: number) => H - 2 - ((Math.log10(v) - lo) / Math.max(1e-9, hi - lo)) * (H - 4)
  const line = (key: 'du' | 'residual') => record.map((e, i) => [i, e[key]] as const).filter(([, v]) => v !== null && Number.isFinite(v) && v > 0).map(([i, v]) => `${x(i).toFixed(1)},${y(v as number).toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" style={{ height: H }}>
      <polyline points={line('du')} fill="none" className="stroke-primary" strokeWidth={1.2} />
      <polyline points={line('residual')} fill="none" className="stroke-muted-foreground" strokeWidth={1} strokeDasharray="3 2" />
      {record.map((e, i) => e.factored && Number.isFinite(e.du) && e.du > 0 ? <circle key={i} cx={x(i)} cy={y(e.du)} r={1.5} className="fill-primary" /> : null)}
      <title>{`|du| from ${record[0].du.toExponential(2)} to ${record[record.length - 1].du.toExponential(2)} over ${record.length} iteration(s)`}</title>
    </svg>
  )
}

/** High: the elements furthest from their initial stiffness at the shown step, with the count in each regime. */
function MostNonlinear() {
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const select = useAppStore((s) => s.setSceneSelection)
  const overlay = useAppStore((s) => s.nonlinearityOverlay)
  const setOverlay = useAppStore((s) => s.setNonlinearityOverlay)
  const [state, setState] = useState<{ key: string; top: ElementState[]; regimes: number[] } | null>(null)
  const key = `${runId}|${step}`
  useEffect(() => {
    if (!runId) return
    let live = true
    const t = setTimeout(() => queryNonlinearity(runId, step).then((r) => { if (live) setState(r.state ? { key, ...r.state } : null) }).catch(() => {}), 150)
    return () => { live = false; clearTimeout(t) }
  }, [runId, step, key])
  if (!state || state.key !== key) return null
  const tags = state.top.map((e) => e.tag).filter((t): t is number => t !== null)
  return (
    <div className="space-y-0.5 border-t pt-1 tabular-nums">
      <div className="flex items-center gap-2">
        <span className="flex-1 font-medium">Most nonlinear at this step</span>
        <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title="Colour the deformed members by regime (hardening, flat branch, softening: View › Appearance colours)">
          <input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} /> In viewport
        </label>
        {tags.length > 0 && <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => select({ nodes: [], elements: tags })}>Select all</Button>}
      </div>
      <div className="text-muted-foreground">{REGIMES.map((g, i) => `${state.regimes[i] ?? 0} ${g}`).join(' · ')}</div>
      {state.top.slice(0, 10).map((e) => (
        <div key={`${e.kind}:${e.row}`} className="flex items-center gap-2">
          <button className="underline" disabled={e.tag === null} onClick={() => e.tag !== null && select({ nodes: [], elements: [e.tag] })}>{e.tag ?? `${e.kind} ${e.row}`}</button>
          <span className="text-muted-foreground">{REGIMES[e.regime] ?? e.regime}, tangent {e.tangentRatio.toFixed(3)} of initial</span>
        </div>
      ))}
    </div>
  )
}

/** High: the stage's yielding history from its per-step events: first yield, and the steps where most elements changed regime. */
function Events({ r, stage, steps, onPick }: { r: ConvergenceReport; stage: number; steps: ConvergenceStep[]; onPick: (s: number) => void }) {
  const events = r.events.filter((e) => e.stage === stage)
  const setResultsView = useAppStore((s) => s.setResultsView)
  if (!events.length) return null
  const first = events.find((e) => e.yielded > 0)
  const busiest = [...events].sort((a, b) => b.yielded + b.flat + b.softening - (a.yielded + a.flat + a.softening)).slice(0, 3).filter((e) => e.yielded + e.flat + e.softening > 0)
  const show = (s: number) => { onPick(s); const st = steps.find((x) => x.stageStep === s); if (st && st.recorded >= 0) setResultsView({ step: st.recorded, stepFrac: 0, playing: false }) }
  return (
    <div className="space-y-0.5 border-t pt-1 tabular-nums">
      <div className="font-medium">Nonlinearity</div>
      {first ? <div>First yield at step <button className="underline" onClick={() => show(first.stageStep)}>{first.stageStep}</button> ({first.yielded} element(s))</div> : <div className="text-muted-foreground">No element left the elastic range.</div>}
      {busiest.map((e) => <div key={e.stageStep} className="text-muted-foreground">Step <button className="underline" onClick={() => show(e.stageStep)}>{e.stageStep}</button>: {e.yielded} yielded, {e.flat} flat, {e.softening} softening, {e.unloaded} back to elastic</div>)}
    </div>
  )
}
