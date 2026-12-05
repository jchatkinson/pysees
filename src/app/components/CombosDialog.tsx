import { useMemo, useState } from 'react'
import { Plus, Trash2, Wand2, ChevronDown } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/app/components/ui/dropdown-menu'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import type { ComboSet } from '@/app/types/combos'
import { LOAD_TYPES, type LoadCombo, type LoadType } from '@/app/types/combos'
import { caseType, comboCases, nbc2020Combos } from '@/app/lib/combos'

/** A text cell that commits on blur or Enter, so typing "1." or "-" doesn't fight the stored value. */
function Cell({ value, onCommit, className, number }: { value: string; onCommit: (v: string) => void; className?: string; number?: boolean }) {
  const [text, setText] = useState<string | null>(null)
  const commit = () => { if (text !== null && text !== value) onCommit(text); setText(null) }
  return <Input value={text ?? value} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
    className={`h-6 rounded-none px-1 text-xs ${number ? 'text-right tabular-nums' : ''} ${className ?? ''}`} />
}

/** Load combinations (factor × case) and envelopes of them, combined from the stored results by superposition. */
export function CombosDialog() {
  const open = useAppStore((s) => s.combosDialogOpen)
  const setOpen = useAppStore((s) => s.setCombosDialogOpen)
  const model = useAppStore((s) => s.model)
  const history = useAppStore((s) => s.analysisHistory)
  const set = useAppStore((s) => s.comboSet)
  const patch = (patch: Partial<ComboSet>) => { runOp('combos.set', { patch }) }
  const cases = useMemo(() => (open ? comboCases(model, history) : []), [open, model, history])

  const setCombo = (id: number, p: Partial<LoadCombo>) => patch({ combos: set.combos.map((c) => (c.id === id ? { ...c, ...p } : c)) })
  const addCombos = (list: Omit<LoadCombo, 'id'>[]) => {
    const taken = new Set(set.combos.map((c) => c.name))
    const fresh = list.filter((c) => !taken.has(c.name))
    patch({ combos: [...set.combos, ...fresh.map((c, i) => ({ ...c, id: set.nextId + i }))], nextId: set.nextId + fresh.length })
  }
  const deleteCombo = (id: number) => patch({ combos: set.combos.filter((c) => c.id !== id), envelopes: set.envelopes.map((e) => ({ ...e, combos: e.combos.filter((x) => x !== id) })) })
  const addEnvelope = () => patch({ envelopes: [...set.envelopes, { id: set.nextId, name: `Envelope ${set.envelopes.length + 1}`, combos: set.combos.map((c) => c.id) }], nextId: set.nextId + 1 })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-4xl flex flex-col max-h-[85vh]">
        <DialogHeader>
          <DialogTitle>Load combinations</DialogTitle>
          <DialogDescription>
            A combination adds each static case's change over its stage (what "Case only" shows at the case's end) times its factor, and adds and
            subtracts each response spectrum case (its modes combined, unsigned; marked ±), so it has a max and a min side; an envelope is the
            max and min of several combinations, value by value. This is superposition: exact for linear cases, an approximation where members yield,
            walls lift off their bearing or P-Delta matters. Each case should hold its loads so the next one adds to it.
          </DialogDescription>
        </DialogHeader>
        {!cases.length ? <p className="text-xs text-muted-foreground">The analysis has no static or response spectrum cases to combine.</p> : (
          <div className="min-h-0 overflow-auto grid gap-3 pr-1">
            <section className="grid gap-1">
              <h3 className="text-xs font-medium">Cases</h3>
              <div className="flex flex-wrap gap-2">
                {cases.map((c) => (
                  <div key={c.stageId} className="flex items-center gap-1 border px-1.5 py-0.5">
                    <span className="text-xs" title={c.stageId}>{c.spectrum ? '± ' : ''}{c.name}</span>
                    <Select value={caseType(set, c)} onValueChange={(v) => v && patch({ caseTypes: { ...set.caseTypes, [c.stageId]: v as LoadType } })}>
                      <SelectTrigger size="sm" className="h-6 w-28 rounded-none text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{LOAD_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            </section>

            <section className="grid gap-1">
              <div className="flex items-center gap-1">
                <h3 className="text-xs font-medium mr-auto">Combinations</h3>
                <Button size="xs" variant="outline" onClick={() => addCombos(nbc2020Combos(cases, set))} title="NBC 2020 Table 4.1.3.2.-A, from the case types: 1.25D or 0.9D, each wind and earthquake case in both signs, response spectrum cases 100% / 30% by direction"><Wand2 />NBC 2020</Button>
                <Button size="xs" variant="outline" onClick={() => addCombos([{ name: `Combo ${set.nextId}`, factors: Object.fromEntries(cases.map((c) => [c.stageId, 1])) }])}><Plus />Add</Button>
                <Button size="xs" variant="ghost" disabled={!set.combos.length} onClick={() => patch({ combos: [], envelopes: set.envelopes.map((e) => ({ ...e, combos: [] })) })}>Clear</Button>
              </div>
              {set.combos.length > 0 && (
                <table className="text-xs border-collapse">
                  <thead><tr className="text-muted-foreground">
                    <th className="text-left font-normal px-1">Name</th>
                    {cases.map((c) => <th key={c.stageId} className="text-right font-normal px-1 max-w-24 truncate" title={c.name}>{c.spectrum ? '± ' : ''}{c.name}</th>)}
                    <th />
                  </tr></thead>
                  <tbody>{set.combos.map((combo) => (
                    <tr key={combo.id}>
                      <td className="min-w-56"><Cell value={combo.name} onCommit={(name) => name.trim() && setCombo(combo.id, { name: name.trim() })} /></td>
                      {cases.map((c) => (
                        <td key={c.stageId} className="w-20">
                          <Cell number value={combo.factors[c.stageId] ? String(combo.factors[c.stageId]) : ''} onCommit={(t) => {
                            const v = Number(t)
                            if (t.trim() !== '' && !Number.isFinite(v)) return
                            const { [c.stageId]: _drop, ...rest } = combo.factors
                            void _drop
                            setCombo(combo.id, { factors: v ? { ...rest, [c.stageId]: v } : rest })
                          }} />
                        </td>
                      ))}
                      <td><Button size="icon-xs" variant="ghost" aria-label="Delete combination" onClick={() => deleteCombo(combo.id)}><Trash2 /></Button></td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </section>

            <section className="grid gap-1">
              <div className="flex items-center gap-1">
                <h3 className="text-xs font-medium mr-auto">Envelopes</h3>
                <Button size="xs" variant="outline" disabled={!set.combos.length} onClick={addEnvelope}><Plus />Add (all combinations)</Button>
              </div>
              {set.envelopes.map((env) => (
                <div key={env.id} className="flex items-center gap-1">
                  <div className="w-56"><Cell value={env.name} onCommit={(name) => name.trim() && patch({ envelopes: set.envelopes.map((e) => (e.id === env.id ? { ...e, name: name.trim() } : e)) })} /></div>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button size="xs" variant="outline">{env.combos.length} of {set.combos.length} combinations<ChevronDown /></Button>} />
                    <DropdownMenuContent className="max-h-80 overflow-y-auto">
                      {set.combos.map((c) => (
                        <DropdownMenuCheckboxItem key={c.id} checked={env.combos.includes(c.id)} closeOnClick={false}
                          onCheckedChange={(on) => patch({ envelopes: set.envelopes.map((e) => (e.id === env.id ? { ...e, combos: on ? [...e.combos, c.id] : e.combos.filter((x) => x !== c.id) } : e)) })}>{c.name}</DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button size="icon-xs" variant="ghost" aria-label="Delete envelope" onClick={() => patch({ envelopes: set.envelopes.filter((e) => e.id !== env.id) })}><Trash2 /></Button>
                </div>
              ))}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
