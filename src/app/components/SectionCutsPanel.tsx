import { useEffect, useMemo, useState } from 'react'
import { ChartLine, PenLine, Trash2 } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Label } from '@/app/components/ui/label'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import { useResultsSource } from '@/app/lib/resultsStorage/useResultsSource'
import { useResultsModel } from '@/app/lib/resultsStorage/useResultsModel'
import { mapSource, useResultFrame } from '@/app/lib/resultsStorage/useResultFrame'
import { buildSceneIndex } from './r3f/sceneIndex'
import { cutReader, cutResults, planCut, type CutResult, type SectionCut } from '@/app/lib/sectionCuts'
import { useUnits } from '@/app/lib/units/useUnits'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { ResultsSection } from './ResultsDisplaySettings'

/**
 * Section cuts in the Results panel: drawn as a line in a plan or an elevation (the Section cut tool), each reads the force the positive side applies across it at the shown step or combination: P, V2, V3, T, M2, M3 in the cut's
 * axes (1 = the normal) or Fx..Mz in global axes, about the centroid of the crossing points.
 */
export function SectionCutsPanel() {
  const cuts = useAppStore((s) => s.sectionCuts)
  const setCuts = (cuts: SectionCut[]) => { runOp('sectionCuts.set', { cuts }) }
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const model = useResultsModel()
  const ndm = model.config?.ndm === 3 ? 3 : 2
  const source = useResultsSource(runId)
  const query = useResultFrame()
  const units = useUnits()
  const rf = useResultFormat()
  const key = `${query.key}|${step}`
  const index = useMemo(() => (cuts.length && runId ? buildSceneIndex(model.nodes, model.elements, model.geomTransfs, ndm) : null), [cuts.length, runId, model, ndm])
  // Each cut is summed mode by mode and case by case, then combined.
  const cut = useMemo(() => {
    if (!index || !source) return null
    const plans = cuts.map((c) => planCut(model, index, source.layout, c))
    return { plans, source: mapSource(source, cutReader(plans)) }
  }, [index, source, cuts, model])
  const [loaded, setLoaded] = useState<{ key: string; cut: typeof cut; results: (CutResult | null)[] } | null>(null)
  useEffect(() => {
    if (!cut) return
    let live = true
    query.rowOf(cut.source, step).then((row) => { if (live && row) setLoaded({ key, cut, results: cutResults(cut.plans, row.subarray(1)) }) }).catch(() => {})
    return () => { live = false }
  }, [cut, step, query, key])
  const results = loaded?.key === key && loaded.cut === cut ? loaded.results : null

  const [global, setGlobal] = useState(false)
  const setPlotView = useAppStore((s) => s.setPlotView)
  const addPlotSeries = useAppStore((s) => s.addPlotSeries)
  const hasShells = useMemo(() => [...model.elements.values()].some((e) => /^Shell/.test(e.eleType)), [model])
  // The four (or two) headline components over the steps of the shown case.
  const plot = (c: SectionCut) => {
    const comps = ndm === 2 ? (['P', 'V', 'M'] as const) : (['P', 'V2', 'V3', 'M2', 'M3'] as const)
    addPlotSeries(comps.map((component) => ({ y: { type: 'cut' as const, cut: c.id, name: c.name, component, scale: 1 } })))
    setPlotView({ open: true })
  }
  const setShells = (c: SectionCut, interior: boolean) => setCuts(cuts.map((x) => (x.id === c.id ? { ...x, shells: interior ? 'interior' : 'edges' } : x)))
  const show = (cat: 'force' | 'moment', v: number) => rf.value(units.toDisplay(cat, v), 0, false)
  const heads = ndm === 2
    ? (global ? ['Fx', 'Fy', 'Mz'] : ['P', 'V', 'M'])
    : (global ? ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz'] : ['P', 'V2', 'V3', 'T', 'M2', 'M3'])
  const values = (r: CutResult) => {
    const f = global ? r.force : r.local.force, m = global ? r.moment : r.local.moment
    return ndm === 2 ? [show('force', f[0]), show('force', f[1]), show('moment', m[2])] : [...f.map((v) => show('force', v)), ...m.map((v) => show('moment', v))]
  }
  const fmt = (p: number[]) => p.map((v) => rf.value(units.toDisplay('length', v), 0, false)).join(', ')
  const where = (c: SectionCut) => c.kind === 'line' && c.line ? `${c.toward && Math.abs(c.toward[2]) < 0.5 ? 'elevation' : ndm === 3 ? 'plan' : 'line'} (${fmt(c.line[0])}) – (${fmt(c.line[c.line.length - 1])})${c.line.length > 2 ? `, ${c.line.length - 1} segments` : ''}`
    : `${c.kind === 'level' ? (ndm === 3 ? 'z' : 'y') : c.kind} = ${rf.value(units.toDisplay('length', c.at ?? 0), 0, false)}`
  return (
    <ResultsSection title="Section cuts" defaultOpen={cuts.length > 0}>
      <div className="flex items-center gap-2">
        <Button size="xs" variant="outline" className="h-6 text-xs" onClick={() => useAppStore.getState().setActiveTool('sectionCut')}><PenLine />Draw cut</Button>
        <Label className="flex items-center gap-1.5 text-[11px] font-normal"><Checkbox checked={global} onCheckedChange={(c) => setGlobal(!!c)} />Global axes</Label>
      </div>
      {!cuts.length && <p className="text-[10px] text-muted-foreground">{ndm === 3 ? "Click the two ends of a line in a plan or an elevation. A plan line cuts vertically through every story; a line in a grid's elevation cuts square to it, through that grid's frame only." : 'Click the two ends of a line across the model.'}</p>}
      {cuts.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] tabular-nums">
            <thead><tr className="text-muted-foreground"><th className="text-left font-normal">Cut</th>{heads.map((h) => <th key={h} className="text-right font-normal px-1">{h}</th>)}<th /></tr></thead>
            <tbody>{cuts.map((c, i) => {
              const r = results?.[i]
              const skipped = r ? Object.entries(r.skipped) : []
              return (
                <tr key={c.id} className="align-top border-t">
                  <td className="pr-1"><div>{c.name}</div><div className="text-[10px] text-muted-foreground">{where(c)}{c.elements ? ` · ${c.elements.length} elements` : ''}{r ? ` · ${[r.frames && `${r.frames} frames`, r.shells && `${r.shells} shells`, r.walls && `${r.walls} walls`].filter(Boolean).join(', ') || 'crosses nothing'}` : ''}</div>
                    {hasShells && <Label className="flex items-center gap-1 text-[10px] font-normal text-muted-foreground"><Checkbox className="size-3" checked={c.shells === 'interior'} onCheckedChange={(v) => setShells(c, !!v)} />Shells through their interior</Label>}
                    {skipped.length > 0 && <div className="text-[10px] text-amber-600">Not included: {skipped.map(([t, n]) => `${n} ${t}`).join(', ')}</div>}</td>
                  {r ? values(r).map((v, k) => <td key={k} className="text-right px-1">{v}</td>) : heads.map((h) => <td key={h} className="text-right px-1 text-muted-foreground">{runId ? '…' : '–'}</td>)}
                  <td className="whitespace-nowrap"><Button size="icon-xs" variant="ghost" aria-label="Plot over the steps" title="Plot over the steps" disabled={!runId} onClick={() => plot(c)}><ChartLine /></Button><Button size="icon-xs" variant="ghost" aria-label="Delete section cut" onClick={() => setCuts(cuts.filter((x) => x.id !== c.id))}><Trash2 /></Button></td>
                </tr>
              )
            })}</tbody>
          </table>
          <p className="mt-1 text-[10px] text-muted-foreground">
            Force the positive side (left of the line as drawn: above a line drawn left to right) applies to the other, about the centroid of the crossing points{units.active ? ` (${units.symbol('force')}, ${units.symbol('moment')})` : ''}.
            Frames are cut where they cross; shells along their edges (each on the side of its centroid; exact), or through their interior from the stress resultants (linear across each element, so approximate where they vary faster); stud walls across their height by their whole-wall pier forces.
          </p>
        </div>
      )}
    </ResultsSection>
  )
}
