import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/app/components/ui/table'
import { readJoists, withJoistFloors, type JoistResult } from '@/app/lib/joistFloors'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { joistFloorArgs } from '@/app/lib/floors'
import { useUnits } from '@/app/lib/units/useUnits'
import { useResultFormat } from '@/app/lib/useResultFormat'
import type { Category } from '@/app/lib/units/units'
import type { StepFrameSource } from '@/app/lib/resultsStorage/stepFrames'
import { useAppStore } from '@/app/store/useAppStore'

const Head = ({ cols }: { cols: string[] }) => <TableHeader><TableRow>{cols.map((c) => <TableHead key={c} className="h-6 px-1">{c}</TableHead>)}</TableRow></TableHeader>

/** The joist with the largest |value| of a quantity, or undefined. */
const governing = (js: JoistResult[], f: (j: JoistResult) => number) => js.reduce<JoistResult | undefined>((best, j) => (!best || Math.abs(f(j)) > Math.abs(f(best)) ? j : best), undefined)

/** Joist floor results at the current step, in the display units: every floor's governing joist moments, shear and deflection; for the
 * selected floor every joist piece. Columns are the floors' `joistFloor` recorders (`joistLabels`), the pieces those `withJoistFloors` laid out. */
export function JoistFloorResults({ source, row }: { source: StepFrameSource; row: Float64Array }) {
  const model = useAppStore((s) => s.model)
  const selected = useAppStore((s) => s.selectedElementIds)
  const select = useAppStore((s) => s.setSceneSelection)
  const u = useUnits()
  const rf = useResultFormat()
  const columns = source.layout.columns.joistFloor
  if (!columns.size) return null
  const fmt = (n: number) => (Number.isFinite(n) ? rf.value(n, 0, false) : '—')
  const d = (cat: Category, x: number) => u.toDisplay(cat, x)
  const sym = (cat: Category) => (u.symbol(cat) ? ` ${u.symbol(cat)}` : '')
  const floors = withJoistFloors(withAnalysisModel(model).model).floors.flatMap((f) => {
    const c = columns.get(f.floor)
    return c ? [{ id: f.floor, label: joistFloorArgs(model.elements.get(f.floor)?.args ?? {}).label ?? `Floor ${f.floor}`, joists: readJoists(f.joists, c.labels, (k) => row[c.offset + k]) }] : []
  })
  const focus = floors.find((f) => selected.includes(f.id))
  const cells = (j: JoistResult | undefined, f: (j: JoistResult) => number, cat: Category) => (j ? fmt(d(cat, f(j))) : '—')
  const cols = [`M+${sym('moment')}`, `M−${sym('moment')}`, `V${sym('force')}`, `Δ${sym('length')}`]
  return <section className="grid gap-1.5 rounded border p-1.5 text-[11px]">
    <div className="text-[10px] text-muted-foreground">Governing joist per floor: largest sagging (M+) and hogging (M−) moment, shear, and deflection relative to its supports. Click a floor for its joists.</div>
    <div className="max-h-48 overflow-auto"><Table><Head cols={['Floor', 'Joists', ...cols]} /><TableBody>{floors.map((f) => {
      const pos = governing(f.joists.filter((j) => j.maxMoment > 0), (j) => j.maxMoment), neg = governing(f.joists.filter((j) => j.minMoment < 0), (j) => j.minMoment)
      return <TableRow key={f.id} className={`cursor-pointer ${f === focus ? 'bg-accent' : ''}`} onClick={() => select({ nodes: [], elements: [f.id] })}>
        {[f.label, String(f.joists.length), cells(pos, (j) => j.maxMoment, 'moment'), cells(neg, (j) => j.minMoment, 'moment'), cells(governing(f.joists, (j) => j.maxShear), (j) => j.maxShear, 'force'), cells(governing(f.joists, (j) => j.maxDeflection), (j) => j.maxDeflection, 'length')].map((c, i) => <TableCell key={i} className="px-1 py-0.5 tabular-nums">{c}</TableCell>)}
      </TableRow>
    })}</TableBody></Table></div>
    {focus && focus.joists.length > 0 && <>
      <div className="text-[10px] text-muted-foreground">{focus.label} joists, by offset across the joists (t from the floor's lowest edge)</div>
      <div className="max-h-64 overflow-auto"><Table><Head cols={[`t${sym('length')}`, ...cols]} /><TableBody>
        {focus.joists.map((j, i) => <TableRow key={i}>{[fmt(d('length', j.t - focus.joists[0].t)), cells(j, (x) => x.maxMoment, 'moment'), cells(j, (x) => x.minMoment, 'moment'), cells(j, (x) => x.maxShear, 'force'), cells(j, (x) => x.maxDeflection, 'length')].map((c, k) => <TableCell key={k} className="px-1 py-0.5 tabular-nums">{c}</TableCell>)}</TableRow>)}
      </TableBody></Table></div>
    </>}
  </section>
}
