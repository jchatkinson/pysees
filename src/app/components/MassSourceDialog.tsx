import { useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/app/components/ui/table'
import { UnitInput } from '@/app/components/UnitInput'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import { useUnits } from '@/app/lib/units/useUnits'
import { massFromLoads } from '@/app/lib/massSource'
import type { MassSource } from '@/app/types/model'

const fmt = (v: number) => String(Number(v.toPrecision(5)))

/** Define › Mass source: which Plain patterns' gravity loads become nodal mass (× a factor, over g) for every analysis that uses mass. */
export function MassSourceDialog() {
  const open = useAppStore((s) => s.massSourceOpen)
  const setOpen = useAppStore((s) => s.setMassSourceOpen)
  return <Dialog open={open} onOpenChange={setOpen}>{open && <MassSourceForm onClose={() => setOpen(false)} />}</Dialog>
}

function MassSourceForm({ onClose }: { onClose: () => void }) {
  const model = useAppStore((s) => s.model)
  const u = useUnits()
  const patterns = useMemo(() => [...model.patterns.values()].filter((p) => p.patternType === 'Plain'), [model])
  const saved = model.massSource
  const defaultG = u.active ? u.parse('acceleration', '1 g') : null
  // Draft: factor text per pattern (blank = not included), g text in the display unit, lateral only.
  const [factors, setFactors] = useState<Record<number, string>>(() => Object.fromEntries((saved?.patterns ?? []).map((p) => [p.id, String(p.factor)])))
  const [gText, setGText] = useState(() => { const g = saved?.g ?? defaultG; return g ? fmt(u.toDisplay('acceleration', g)) : '' })
  const [lateralOnly, setLateralOnly] = useState(saved?.lateralOnly ?? true)

  const g = u.parse('acceleration', gText)
  const draft: MassSource | null = useMemo(() => {
    const list = patterns.flatMap((p) => { const t = factors[p.id]; const f = t === undefined || t.trim() === '' ? NaN : Number(t); return Number.isFinite(f) ? [{ id: p.id, factor: f }] : [] })
    return list.length ? { patterns: list, g: g ?? NaN, lateralOnly } : null
  }, [patterns, factors, g, lateralOnly])
  const preview = useMemo(() => (draft && g && g > 0 ? massFromLoads(model, draft) : null), [model, draft, g])
  const existing = useMemo(() => [...model.masses.values()].reduce((a, m) => a + (m.values[0] ?? 0), 0), [model])
  const massUnit = u.active ? ` ${u.symbol('mass')}` : ''
  const showMass = (v: number) => `${fmt(u.toDisplay('mass', v))}${massUnit}`
  const badFactor = patterns.some((p) => { const t = factors[p.id]; return t !== undefined && t.trim() !== '' && !Number.isFinite(Number(t)) })

  const apply = () => { const r = runOp('massSource.set', { massSource: draft }); if (!r.diagnostics?.some((d) => d.severity === 'error')) onClose() }

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Mass source</DialogTitle>
        <DialogDescription>
          The gravity loads of the patterns you include become nodal mass: each load's downward component × the factor, over g. A member's uniform load goes half to each end and shell pressure by tributary area. Masses already on nodes and elements stay; shell self-weight is left out, since a shell's density already gives that mass. Modal, response spectrum and earthquake analyses and the exported script all use it.
        </DialogDescription>
      </DialogHeader>
      {patterns.length === 0 ? <p className="text-xs text-muted-foreground">The model has no Plain load patterns.</p> : (
        <Table className="text-xs">
          <TableHeader><TableRow><TableHead className="w-8" /><TableHead>Pattern</TableHead><TableHead className="w-24">Factor</TableHead><TableHead className="text-right">Mass</TableHead></TableRow></TableHeader>
          <TableBody>
            {patterns.map((p) => {
              const on = factors[p.id] !== undefined
              return (
                <TableRow key={p.id}>
                  <TableCell><Checkbox checked={on} onCheckedChange={(v) => setFactors((f) => { const n = { ...f }; if (v === true) n[p.id] = '1'; else delete n[p.id]; return n })} /></TableCell>
                  <TableCell>{p.name ? `${p.name} (${p.id})` : `Pattern ${p.id}`}</TableCell>
                  <TableCell><Input className="h-6 text-right text-xs" disabled={!on} value={factors[p.id] ?? ''} onChange={(e) => setFactors((f) => ({ ...f, [p.id]: e.target.value }))} /></TableCell>
                  <TableCell className="text-right tabular-nums">{on && preview?.byPattern.has(p.id) ? showMass(preview.byPattern.get(p.id)!) : ''}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-xs">
        <Label className="text-xs">Gravity, g</Label>
        <UnitInput units={u} cat="acceleration" className="w-32" value={gText} placeholder={u.active ? '' : 'in model units'} onChange={(e) => setGText(e.target.value)} />
        <Label className="text-xs">Directions</Label>
        <Label className="flex items-center gap-1.5 text-xs font-normal"><Checkbox checked={lateralOnly} onCheckedChange={(v) => setLateralOnly(v === true)} />Horizontal only (no vertical mass, so no vertical modes from it)</Label>
      </div>
      <div className="space-y-1 rounded border bg-muted/30 px-2 py-1.5 text-xs">
        <div>Mass from loads: <span className="tabular-nums">{preview ? showMass(preview.total) : '—'}</span> · already on nodes (X): <span className="tabular-nums">{showMass(existing)}</span></div>
        {!u.active && <div className="text-muted-foreground">The model has no units: give g in its own length and time units (9.80665 for m and s, 9806.65 for mm and s).</div>}
        {draft && !(g && g > 0) && <div className="text-destructive">Give g as a positive number.</div>}
        {badFactor && <div className="text-destructive">Each factor must be a number.</div>}
        {preview?.problems.map((p, i) => <div key={i} className={p.severity === 'error' ? 'text-destructive' : 'text-amber-700 dark:text-amber-300'}>{p.message.replace(/^Mass source: /, '')}</div>)}
      </div>
      <DialogFooter>
        {saved && <Button variant="outline" size="sm" className="mr-auto" onClick={() => { runOp('massSource.set', { massSource: null }); onClose() }}>Clear</Button>}
        <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
        <Button size="sm" onClick={apply} disabled={badFactor || (draft !== null && !(g && g > 0))}>Apply</Button>
      </DialogFooter>
    </DialogContent>
  )
}
