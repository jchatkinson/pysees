import { useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { UnitInput } from '@/app/components/UnitInput'
import { useAppStore } from '@/app/store/useAppStore'
import { useUnits } from '@/app/lib/units/useUnits'
import type { SectionBox } from '@/app/lib/editor/viewFilter'

const fmt = (v: number) => String(Number(v.toPrecision(6)))
const AXES = ['X', 'Y', 'Z']

/** View › Filter › Section box limits: the section box of the view filter (dragged in the scene by `SectionBoxLayer`), each limit optional (one alone is a cutting plane), typed in display length units. */
export function SectionBoxDialog() {
  const open = useAppStore((s) => s.sectionBoxOpen)
  const setOpen = useAppStore((s) => s.setSectionBoxOpen)
  return <Dialog open={open} onOpenChange={setOpen}>{open && <SectionBoxForm onClose={() => setOpen(false)} />}</Dialog>
}

function SectionBoxForm({ onClose }: { onClose: () => void }) {
  const model = useAppStore((s) => s.model)
  const box = useAppStore((s) => s.viewFilter.box)
  const setFilter = useAppStore((s) => s.setViewFilter)
  const u = useUnits()
  const ndm = model.config?.ndm === 3 ? 3 : 2
  const show = (v: number | null | undefined) => (v == null ? '' : fmt(u.toDisplay('length', v)))
  const [text, setText] = useState(() => ({ min: [0, 1, 2].map((k) => show(box?.min[k])), max: [0, 1, 2].map((k) => show(box?.max[k])) }))
  // The model's extent, as each field's placeholder.
  const extent = useMemo(() => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (const n of model.nodes.values()) for (let k = 0; k < 3; k++) { const c = n.coords[k] ?? 0; lo[k] = Math.min(lo[k], c); hi[k] = Math.max(hi[k], c) }
    return model.nodes.size ? { lo, hi } : null
  }, [model.nodes])
  const parse = (t: string) => (t.trim() === '' ? null : u.parse('length', t))
  const bad = [...text.min, ...text.max].some((t) => t.trim() !== '' && parse(t) === null)

  const fromSelection = () => {
    const s = useAppStore.getState(), ids = new Set(s.selectedNodeIds)
    for (const id of s.selectedElementIds) for (const n of model.elements.get(id)?.nodes ?? []) ids.add(n)
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (const id of ids) { const n = model.nodes.get(id); if (n) for (let k = 0; k < 3; k++) { const c = n.coords[k] ?? 0; lo[k] = Math.min(lo[k], c); hi[k] = Math.max(hi[k], c) } }
    if (!ids.size) return
    setText({ min: lo.map((v, k) => (k < ndm ? show(v) : '')), max: hi.map((v, k) => (k < ndm ? show(v) : '')) })
  }
  const apply = () => {
    const next: SectionBox = { min: text.min.map(parse), max: text.max.map(parse) }
    setFilter((f) => ({ ...f, box: next.min.some((v) => v !== null) || next.max.some((v) => v !== null) ? next : null }))
    onClose()
  }
  const hasSelection = useAppStore((s) => s.selectedNodeIds.length + s.selectedElementIds.length > 0)

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Section box</DialogTitle>
        <DialogDescription>
          Cuts the view at these limits. Leave one blank for no limit there: a single limit, Z max say, is a cutting plane. In the scene, drag the arrows on the box.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-x-2 gap-y-1.5 text-xs">
        <span /><span className="text-muted-foreground">Min</span><span className="text-muted-foreground">Max</span>
        {AXES.slice(0, ndm).map((axis, k) => (
          <div key={axis} className="contents">
            <span className="font-medium">{axis}</span>
            {(['min', 'max'] as const).map((side) => (
              <UnitInput key={side} units={u} cat="length" aria-label={`${axis} ${side}`} value={text[side][k]}
                placeholder={extent ? show(side === 'min' ? extent.lo[k] : extent.hi[k]) : ''}
                onChange={(e) => setText((t) => ({ ...t, [side]: t[side].map((v, j) => (j === k ? e.target.value : v)) }))}
                onKeyDown={(e) => { if (e.key === 'Enter' && !bad) apply() }} />
            ))}
          </div>
        ))}
      </div>
      <DialogFooter className="sm:justify-between">
        <div className="flex gap-1">
          <Button variant="outline" size="sm" disabled={!hasSelection} onClick={fromSelection}>From selection</Button>
          <Button variant="outline" size="sm" onClick={() => setText({ min: ['', '', ''], max: ['', '', ''] })}>Clear</Button>
        </div>
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={bad} onClick={apply}>Apply</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  )
}
