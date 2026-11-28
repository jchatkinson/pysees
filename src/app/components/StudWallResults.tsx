import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/app/components/ui/table'
import { PIER_QUANTITIES, readWallHeaders, readWallMembers, wallPiers } from '@/app/lib/studBuilding'
import { memberName, wallLineTakedown } from '@/app/lib/studWallTakedown'
import { wallPierForces } from '@/app/lib/studWallPierForces'
import { useUnits } from '@/app/lib/units/useUnits'
import { useResultFormat } from '@/app/lib/useResultFormat'
import type { Category } from '@/app/lib/units/units'
import { isStudWall, studWallArgs } from '@/app/lib/studWalls'
import type { StepFrameSource } from '@/app/lib/resultsStorage/stepFrames'
import { useAppStore } from '@/app/store/useAppStore'

const Head = ({ cols }: { cols: string[] }) => <TableHeader><TableRow>{cols.map((c) => <TableHead key={c} className="h-6 px-1">{c}</TableHead>)}</TableRow></TableHeader>
const Row = ({ cells, fmt, onClick, active }: { cells: (string | number)[]; fmt: (v: number) => string; onClick?: () => void; active?: boolean }) => <TableRow className={onClick ? `cursor-pointer ${active ? 'bg-accent' : ''}` : ''} onClick={onClick}>{cells.map((c, i) => <TableCell key={i} className="px-1 py-0.5 tabular-nums">{typeof c === 'number' ? fmt(c) : c}</TableCell>)}</TableRow>

/** Stud-wall results at the current step, in the display units: every wall's base reaction; for the selected wall its piers, or in the
 * members view (axial, `wallResults: members`) every framing member's force. Columns are the `studWall` recorder groups the compiler
 * planned (`studWallRecorders`, `studWallMemberLabels`). */
export function StudWallResults({ source, row }: { source: StepFrameSource; row: Float64Array }) {
  const elements = useAppStore((s) => s.model.elements)
  const nodes = useAppStore((s) => s.model.nodes)
  const selected = useAppStore((s) => s.selectedElementIds)
  const select = useAppStore((s) => s.setSceneSelection)
  const membersView = useAppStore((s) => ['axial', 'shear', 'moment', 'shearZ', 'momentY'].includes(s.resultsView.type) && s.resultsView.wallResults === 'members')
  const u = useUnits()
  const rf = useResultFormat()
  const fmt = (n: number) => rf.value(n, 0, false)
  const columns = source.layout.columns.studWall
  if (!columns.size) return null
  const walls = [...elements.values()].filter((e) => isStudWall(e.eleType) && columns.has(e.id))
  const v = (id: number, label: string) => { const c = columns.get(id)!; const k = c.labels.indexOf(label); return k < 0 ? NaN : row[c.offset + k] }
  const d = (cat: Category, x: number) => u.toDisplay(cat, x)
  const sym = (cat: Category) => (u.symbol(cat) ? ` ${u.symbol(cat)}` : '')
  const focus = walls.find((w) => selected.includes(w.id))
  const piers = focus ? wallPiers(studWallArgs(focus.args).layout) : []
  const membersOf = (id: number) => { const c = columns.get(id); return c ? readWallMembers(c.labels, (k) => row[c.offset + k]) : [] }
  const members = focus ? membersOf(focus.id) : []
  const takedown = focus && membersView ? wallLineTakedown({ nodes, elements }, focus, membersOf) : null
  return <section className="grid gap-1.5 rounded border p-1.5 text-[11px]">
    <div className="text-[10px] text-muted-foreground">Wall base reactions (local axes; N up positive = gravity takedown). Click a wall for its {membersView ? 'members' : 'piers'}.</div>
    <div className="max-h-48 overflow-auto"><Table><Head cols={['Wall', `V${sym('force')}`, `N${sym('force')}`, `M${sym('moment')}`]} /><TableBody>{walls.map((w) => <Row key={w.id} fmt={fmt} active={w === focus} onClick={() => select({ nodes: [], elements: [w.id] })} cells={[studWallArgs(w.args).label ?? `Wall ${w.id}`, d('force', v(w.id, 'shear')), d('force', v(w.id, 'axial')), d('moment', v(w.id, 'moment'))]} />)}</TableBody></Table></div>
    {focus && membersView && members.length > 0 && <>
      <div className="text-[10px] text-muted-foreground">{studWallArgs(focus.args).label ?? `Wall ${focus.id}`} members: axial force, tension positive (a stud's ends differ by the sheathing's shear lag)</div>
      <div className="max-h-64 overflow-auto"><Table><Head cols={['Member', `x${sym('length')}`, `Bottom${sym('force')}`, `Top${sym('force')}`]} /><TableBody>
        {[...members].sort((a, b) => a.x - b.x).map((m, i) => <Row key={i} fmt={fmt} cells={[memberName(focus, m), d('length', m.x), d('force', m.bottom), d('force', m.top)]} />)}
      </TableBody></Table></div>
    </>}
    {focus && membersView && (() => {
      // Each opening's header: its end shears (the jack reactions) and largest sagging / hogging moment over its segments' ends.
      const c = columns.get(focus.id)!, hs = readWallHeaders(c.labels, (k) => row[c.offset + k]), tol = 1e-6 * (studWallArgs(focus.args).layout.length || 1)
      const rows = (studWallArgs(focus.args).layout.openings ?? []).map((o, i) => {
        const pts = hs.filter((h) => h.x >= o.x0 - tol && h.x <= o.x1 + tol)
        if (!pts.length) return null
        const ms = pts.map((h) => h.moment), max = ms.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0)
        return [`${o.door ? 'Door' : 'Window'} ${i + 1}`, d('length', o.x1 - o.x0), d('force', pts[0].shear), d('force', pts[pts.length - 1].shear), d('moment', max)] as (string | number)[]
      }).filter((x): x is (string | number)[] => !!x)
      return rows.length > 0 && <>
        <div className="text-[10px] text-muted-foreground">Headers: end shears (the jack reactions) and the largest moment (sagging positive). The Vz and My views draw them along the header, like level beams.</div>
        <Table><Head cols={['Header', `Span${sym('length')}`, `V left${sym('force')}`, 'V right', `M${sym('moment')}`]} /><TableBody>{rows.map((cells, i) => <Row key={i} fmt={fmt} cells={cells} />)}</TableBody></Table>
      </>
    })()}
    {takedown && takedown.storeys.length > 0 && <>
      <div className="text-[10px] text-muted-foreground">Takedown along this wall line: force at each member line's base per storey, compression positive (J jack, C cripple; members at one position summed). x from this wall's start.</div>
      <div className="max-h-64 overflow-auto"><Table>
        <TableHeader><TableRow><TableHead className="h-6 px-1">x{sym('length')}</TableHead>{takedown.storeys.map((st, k) => <TableHead key={k} className="h-6 px-1" title={st.label}>S{takedown.storeys.length - k}{sym('force')}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{takedown.lines.map((ln, i) => <TableRow key={i}><TableCell className="px-1 py-0.5 tabular-nums">{fmt(d('length', ln.x))}</TableCell>{ln.cells.map((c, k) => <TableCell key={k} className="px-1 py-0.5 tabular-nums">{c ? `${fmt(d('force', c.force))}${c.kinds ? ` ${c.kinds}` : ''}` : ''}</TableCell>)}</TableRow>)}</TableBody>
      </Table></div>
    </>}
    {focus && !membersView && (() => {
      const c = columns.get(focus.id)!, layout = studWallArgs(focus.args).layout, at = (k: number) => row[c.offset + k]
      const rows = [...wallPierForces(layout, c.labels, at, 'wall').map((p) => ['Wall', p] as const), ...wallPierForces(layout, c.labels, at, 'piers').map((p, i) => [i + 1, p] as const)]
      return rows.length > 0 && <>
        <div className="text-[10px] text-muted-foreground">Pier forces at the centroid, base / top of the framing: P tension positive, M about the centroid</div>
        <Table><Head cols={['Pier', `P base${sym('force')}`, 'P top', `V${sym('force')}`, `M base${sym('moment')}`, 'M top']} /><TableBody>{rows.map(([name, p], i) => <Row key={i} fmt={fmt} cells={[name, d('force', p.p[0]), d('force', p.p[1]), d('force', p.v), d('moment', p.m[0]), d('moment', p.m[1])]} />)}</TableBody></Table>
      </>
    })()}
    {focus && !membersView && piers.length > 0 && <>
      <div className="text-[10px] text-muted-foreground">{studWallArgs(focus.args).label ?? `Wall ${focus.id}`} segments: shear flow q, base moment, chord (hold-down) M/jd forces, tension positive</div>
      <Table><Head cols={['Pier', `b${sym('length')}`, `q${sym('forcePerLength')}`, `M${sym('moment')}`, `L${sym('force')}`, `R${sym('force')}`]} /><TableBody>{piers.map((p, i) => {
        const q = (k: (typeof PIER_QUANTITIES)[number]) => v(focus.id, `p${i + 1}.${k}`)
        return <Row key={i} fmt={fmt} cells={[i + 1, d('length', p.width), d('forcePerLength', q('q')), d('moment', q('momentBase')), d('force', q('chordLeft')), d('force', q('chordRight'))]} />
      })}</TableBody></Table>
    </>}
  </section>
}
