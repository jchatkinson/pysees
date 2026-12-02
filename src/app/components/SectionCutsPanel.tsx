import { useEffect, useMemo, useState } from 'react'
import { ChartLine, PenLine, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Label } from '@/app/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import { useResultsSource } from '@/app/lib/resultsStorage/useResultsSource'
import { useResultsModel } from '@/app/lib/resultsStorage/useResultsModel'
import { useResultFrame } from '@/app/lib/resultsStorage/useResultFrame'
import { buildSceneIndex } from './r3f/sceneIndex'
import { sectionCut, type SectionCut } from '@/app/lib/sectionCuts'
import { useUnits } from '@/app/lib/units/useUnits'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { ResultsSection } from './ResultsDisplaySettings'

const KINDS: { value: SectionCut['kind']; label: string; ndm?: 3 }[] = [
  { value: 'level', label: 'Horizontal at' }, { value: 'x', label: 'Plane x =' }, { value: 'y', label: 'Plane y =', ndm: 3 }, { value: 'line', label: 'Vertical through line', ndm: 3 },
]

/**
 * Section cuts in the Results panel: define a plane (horizontal, x or y = constant, or vertical through a plan line), optionally limited to the
 * selected elements, and read the force the positive side applies across it at the shown step or combination: P, V2, V3, T, M2, M3 in the cut's
 * axes (1 = the normal) or Fx..Mz in global axes, about the centroid of the crossing points.
 */
export function SectionCutsPanel() {
  const cuts = useAppStore((s) => s.sectionCuts)
  const setCuts = (cuts: SectionCut[]) => { runOp('sectionCuts.set', { cuts }) }
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const selected = useAppStore((s) => s.selectedElementIds)
  const model = useResultsModel()
  const ndm = model.config?.ndm === 3 ? 3 : 2
  const source = useResultsSource(runId)
  const query = useResultFrame()
  const units = useUnits()
  const rf = useResultFormat()
  const [frame, setFrame] = useState<{ key: string; row: Float64Array } | null>(null)
  const key = `${query.key}|${step}`
  useEffect(() => {
    if (!source || !cuts.length) return
    let live = true
    query.frame(source, step).then((f) => { if (live && f) setFrame({ key, row: f.row.slice() }) }).catch(() => {})
    return () => { live = false }
  }, [source, step, query, key, cuts.length])
  const index = useMemo(() => (cuts.length && runId ? buildSceneIndex(model.nodes, model.elements, model.geomTransfs, ndm) : null), [cuts.length, runId, model, ndm])
  const results = useMemo(() => (index && source && frame?.key === key ? cuts.map((c) => sectionCut(model, index, source.layout, frame.row, c)) : null), [index, source, frame, key, cuts, model])

  const [kind, setKind] = useState<SectionCut['kind']>('level')
  const [text, setText] = useState(['', '', '', '', ''])
  const [onlySelected, setOnlySelected] = useState(false)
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
  const len = (t: string) => units.parse('length', t)
  const add = () => {
    const id = Math.max(0, ...cuts.map((c) => c.id)) + 1
    const nums = text.map(len)
    const cut: SectionCut = kind === 'line'
      ? { id, name: `Cut ${id}`, kind, line: [[nums[1] ?? NaN, nums[2] ?? NaN], [nums[3] ?? NaN, nums[4] ?? NaN]] as [number, number][] }
      : { id, name: `Cut ${id}`, kind, at: nums[0] ?? NaN }
    if ((cut.at !== undefined && !Number.isFinite(cut.at)) || (cut.line && !cut.line.flat().every(Number.isFinite))) return
    setCuts([...cuts, { ...cut, ...(onlySelected && selected.length ? { elements: [...selected] } : {}) }])
  }
  const field = (i: number, placeholder: string) => <Input value={text[i]} placeholder={placeholder} onChange={(e) => setText(text.map((t, k) => (k === i ? e.target.value : t)))} className="h-6 w-16 rounded-none px-1 text-xs" />
  const show = (cat: 'force' | 'moment', v: number) => rf.value(units.toDisplay(cat, v), 0, false)
  const heads = ndm === 2
    ? (global ? ['Fx', 'Fy', 'Mz'] : ['P', 'V', 'M'])
    : (global ? ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz'] : ['P', 'V2', 'V3', 'T', 'M2', 'M3'])
  const values = (r: NonNullable<ReturnType<typeof sectionCut>>) => {
    const f = global ? r.force : r.local.force, m = global ? r.moment : r.local.moment
    return ndm === 2 ? [show('force', f[0]), show('force', f[1]), show('moment', m[2])] : [...f.map((v) => show('force', v)), ...m.map((v) => show('moment', v))]
  }
  const where = (c: SectionCut) => c.kind === 'line' && c.line ? `${c.line.length > 2 ? `polyline of ${c.line.length - 1} segments, ` : ''}through (${c.line.map((p) => p.map((v) => rf.value(units.toDisplay('length', v), 0, false)).join(', ')).join(') – (')})`
    : `${c.kind === 'level' ? (ndm === 3 ? 'z' : 'y') : c.kind} = ${rf.value(units.toDisplay('length', c.at ?? 0), 0, false)}`

  return (
    <ResultsSection title="Section cuts" defaultOpen={cuts.length > 0}>
      <div className="flex flex-wrap items-center gap-1">
        <Select items={KINDS.filter((k) => !k.ndm || k.ndm === ndm)} value={kind} onValueChange={(v) => v && setKind(v as SectionCut['kind'])}>
          <SelectTrigger size="sm" className="h-6 w-40 rounded-none text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{KINDS.filter((k) => !k.ndm || k.ndm === ndm).map((k) => <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>)}</SelectContent>
        </Select>
        {kind === 'line' ? <>{field(1, 'x₁')}{field(2, 'y₁')}{field(3, 'x₂')}{field(4, 'y₂')}</> : field(0, kind === 'level' ? (ndm === 3 ? 'z' : 'y') : kind)}
        <span className="text-[10px] text-muted-foreground">{units.active ? units.symbol('length') : ''}</span>
        <Button size="icon-xs" variant="outline" aria-label="Add section cut" onClick={add}><Plus /></Button>
        {ndm === 3 && <Button size="xs" variant="outline" className="h-6 text-xs" title="Click points in a plan view; Enter or right-click ends the polyline" onClick={() => useAppStore.getState().setActiveTool('sectionCut')}><PenLine />Draw</Button>}
      </div>
      <div className="flex items-center gap-3">
        <Label className="flex items-center gap-1.5 text-[11px] font-normal"><Checkbox checked={onlySelected} onCheckedChange={(c) => setOnlySelected(!!c)} />Only the selected elements ({selected.length})</Label>
        <Label className="flex items-center gap-1.5 text-[11px] font-normal"><Checkbox checked={global} onCheckedChange={(c) => setGlobal(!!c)} />Global axes</Label>
      </div>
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
            Force the positive side ({ndm === 3 ? 'above, +x, +y, or left of the line' : 'above or +x'}) applies to the other, about the centroid of the crossing points{units.active ? ` (${units.symbol('force')}, ${units.symbol('moment')})` : ''}.
            Frames are cut where they cross; shells along their edges (each on the side of its centroid; exact), or through their interior from the stress resultants (linear across each element, so approximate where they vary faster); stud walls across their height by their whole-wall pier forces. A polyline's components are in the axes of its first-to-last chord.
          </p>
        </div>
      )}
    </ResultsSection>
  )
}
