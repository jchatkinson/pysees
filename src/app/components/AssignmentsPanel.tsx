import { useMemo } from 'react'
import { Pencil, X } from 'lucide-react'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import { assignmentsOf, type AssignmentRow, type Part, type Target } from '@/app/lib/assignments'
import { useUnits } from '@/app/lib/units/useUnits'
import type { UnitContext } from '@/app/lib/units/units'
import { isShell } from '@/app/lib/commands/tables'
import { isArea } from '@/app/lib/areas'
import type { EditDialogKind } from '@/app/store/useAppStore'

const fmt = (u: UnitContext, p: Part) => {
  if (typeof p === 'string') return p
  if (!Number.isFinite(p.value)) return '—'
  const v = p.cat ? u.toDisplay(p.cat, p.value) : p.value
  const text = String(Number(v.toPrecision(4)))
  return p.cat && u.active ? `${text} ${u.symbol(p.cat)}` : text
}

/** Open an Edit dialog on these objects (the dialogs act on the scene selection). */
function openDialog(kind: EditDialogKind, sel: { nodes: number[]; elements: number[] }) {
  const s = useAppStore.getState()
  s.setSceneSelection(sel)
  s.setEditDialog(kind)
}

const iconButton = 'inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-accent-foreground'
/** The Edit dialog that edits a kind of assignment. */
const EDITABLE: Partial<Record<AssignmentRow['kind'], EditDialogKind>> = { soil: 'soil', autoMesh: 'frameMesh', releases: 'releases', offsets: 'offsets' }

/**
 * Everything assigned to the selected element or node (`assignmentsOf`): loads, supports, masses, constraints, springs, soil, auto
 * mesh and local axes, each with Edit and Remove where they apply, and buttons to add the kinds
 * of assignment it can take. Shown under every element's and node's properties, so no assignment is hidden.
 */
export function AssignmentsPanel({ target }: { target: Target }) {
  const model = useAppStore((s) => s.model)
  const units = useUnits()
  const rows = useMemo(() => assignmentsOf(model, target), [model, target])
  const sel = target.kind === 'node' ? { nodes: [target.id], elements: [] } : { nodes: [], elements: [target.id] }
  const e = target.kind === 'element' ? model.elements.get(target.id) : undefined
  const member = !!e && e.nodes.length === 2 && (/BeamColumn$/i.test(e.eleType) || /^truss$/i.test(e.eleType))
  const add: [EditDialogKind, string][] = target.kind === 'node'
    ? [['nodalLoad', 'Load'], ['nodeSpring', 'Spring']]
    : [...(member ? [['memberLoad', 'Load'] as [EditDialogKind, string]] : []), ...((member || (e && (isShell(e.eleType) || isArea(e.eleType)))) && !rows.some((r) => r.kind === 'soil') ? [['soil', 'Soil springs'] as [EditDialogKind, string]] : []), ...(member && !rows.some((r) => r.kind === 'autoMesh') ? [['frameMesh', 'Auto mesh'] as [EditDialogKind, string]] : [])]
  return (
    <div className="grid gap-1 border-b px-3 py-2 text-xs" data-testid="assignments">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Assignments</div>
      {rows.filter((r) => r.kind !== 'axes').length === 0 && <p className="text-muted-foreground">None.</p>}
      {rows.map((r, k) => <Row key={k} row={r} units={units} sel={sel} />)}
      {add.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 pt-0.5 text-muted-foreground">
          <span>Add:</span>
          {add.map(([kind, label]) => <button key={kind} className="rounded border px-1.5 py-0.5 hover:bg-accent hover:text-accent-foreground" onClick={() => openDialog(kind, sel)}>{label}…</button>)}
        </div>
      )}
    </div>
  )
}

function Row({ row, units, sel }: { row: AssignmentRow; units: UnitContext; sel: { nodes: number[]; elements: number[] } }) {
  return (
    <div className="flex items-start gap-1.5">
      <span className="w-24 shrink-0 truncate text-muted-foreground" title={row.label}>{row.label}</span>
      <span className="min-w-0 flex-1 tabular-nums">{row.parts.map((p) => fmt(units, p)).join(' ')}</span>
      {row.edit && <button className={iconButton} title="Edit" onClick={() => openDialog(row.edit!, sel)}><Pencil className="size-3" /></button>}
      {row.remove && <button className={iconButton} title="Remove" onClick={() => runOp(row.remove!.id, row.remove!.params as never)}><X className="size-3.5" /></button>}
    </div>
  )
}

/**
 * The assignments of a multi-object selection, summarised: each kind with how many of the selected objects have it (loads by pattern),
 * and Remove from all of them where that is one operation.
 */
export function AssignmentsSummary({ nodes, elements }: { nodes: number[]; elements: number[] }) {
  const model = useAppStore((s) => s.model)
  const groups = useMemo(() => {
    const out = new Map<string, { kind: AssignmentRow['kind']; label: string; of: 'node' | 'element'; ids: Set<number> }>()
    const take = (t: Target) => {
      for (const r of assignmentsOf(model, t)) {
        if (r.kind === 'axes') continue
        const key = `${t.kind}|${r.kind}|${r.label}`
        const g = out.get(key) ?? { kind: r.kind, label: r.label, of: t.kind, ids: new Set<number>() }
        g.ids.add(t.id)
        out.set(key, g)
      }
    }
    nodes.forEach((id) => take({ kind: 'node', id }))
    elements.forEach((id) => take({ kind: 'element', id }))
    return [...out.values()]
  }, [model, nodes, elements])
  const removeAll = (g: (typeof groups)[number]) => {
    const ids = [...g.ids]
    if (g.kind === 'support') runOp('support.remove', { nodes: ids })
    if (g.kind === 'autoMesh') runOp('assign.frameMesh', { elements: ids, atIntersections: false, off: true })
    if (g.kind === 'releases') runOp('assign.releases', { elements: ids, z: 0, ...(model.config?.ndm === 3 ? { y: 0 } : {}) })
    if (g.kind === 'offsets') runOp('assign.offsets', { elements: ids, mode: 'none' })
    if (g.kind === 'soil') {
      const surface = ids.filter((id) => { const e = model.elements.get(id); return !!e && (isShell(e.eleType) || isArea(e.eleType)) })
      if (surface.length) runOp('assign.soil', { elements: surface, kind: 'area', spring: null })
      if (surface.length < ids.length) runOp('assign.soil', { elements: ids.filter((id) => !surface.includes(id)), kind: 'line', spring: null })
    }
  }
  const of = (g: (typeof groups)[number]) => (g.of === 'node' ? nodes.length : elements.length)
  return (
    <div className="grid gap-1 border-b px-3 py-2 text-xs" data-testid="assignments">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Assignments</div>
      {groups.length === 0 && <p className="text-muted-foreground">None.</p>}
      {groups.map((g) => (
        <div key={`${g.of}|${g.kind}|${g.label}`} className="flex items-center gap-1.5">
          <span className="w-24 shrink-0 truncate text-muted-foreground" title={g.label}>{g.kind === 'load' ? `Load: ${g.label}` : g.label}</span>
          <span className="flex-1 tabular-nums">{g.ids.size} of {of(g)} {g.of}{of(g) === 1 ? '' : 's'}</span>
          {EDITABLE[g.kind] && <button className={iconButton} title="Edit" onClick={() => useAppStore.getState().setEditDialog(EDITABLE[g.kind]!)}><Pencil className="size-3" /></button>}
          {(g.kind === 'support' || g.kind === 'autoMesh' || g.kind === 'soil' || g.kind === 'releases' || g.kind === 'offsets') && <button className={iconButton} title={`Remove from all ${g.ids.size}`} onClick={() => removeAll(g)}><X className="size-3.5" /></button>}
        </div>
      ))}
    </div>
  )
}
