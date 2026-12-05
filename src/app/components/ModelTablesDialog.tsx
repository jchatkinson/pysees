import { useEffect, useMemo, useRef, useState } from 'react'
import { useReactTable, getCoreRowModel, getSortedRowModel, getFilteredRowModel, getPaginationRowModel, type ColumnDef, type SortingState, type Table } from '@tanstack/react-table'
import { Plus, Trash2 } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '@/app/components/ui/tabs'
import { Button } from '@/app/components/ui/button'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Label } from '@/app/components/ui/label'
import { DataTable } from '@/app/components/ui/data-table'
import { columnFilterFn } from '@/app/components/ui/column-filter'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import { useUnits } from '@/app/lib/units/useUnits'
import type { UnitContext } from '@/app/lib/units/units'
import { TABLES, parseCell, parseClipboard, pasteEdits, tableView, type Cell, type TableColumn, type TableEdit, type TableId, type TableRow} from '@/app/lib/modelTables'

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6))))
/** A cell as shown: a number in the display unit, a tag list space-separated. */
function shown(u: UnitContext, col: TableColumn, v: Cell): string | number {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.join(' ')
  return typeof v === 'number' ? (col.qty ? u.toDisplay(col.qty, v) : v) : v
}

/** Model › Tables: the model's nodes, members, loads, materials and sections as editable tables. Non-modal, so the viewport stays usable and
 * the tables follow its selection. Every edit, paste or delete is one `table.edit` op (one undo step). */
export function ModelTablesDialog() {
  const open = useAppStore((s) => s.tablesOpen)
  const setOpen = useAppStore((s) => s.setTablesOpen)
  const [tab, setTab] = useState<TableId>('nodes')
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return
    drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }
    const move = (ev: PointerEvent) => { const d = drag.current; if (d) setPos({ x: d.px + ev.clientX - d.x, y: d.py + ev.clientY - d.y }) }
    const up = () => { drag.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  return (
    <Dialog open={open} onOpenChange={setOpen} modal={false} disablePointerDismissal>
      <DialogContent showOverlay={false} className="flex h-[70vh] w-[min(1100px,95vw)] flex-col gap-2 p-3 shadow-2xl sm:max-w-none" style={{ left: `calc(50% + ${pos.x}px)`, top: `calc(50% + ${pos.y}px)` }}>
        <DialogHeader className="cursor-move select-none" onPointerDown={startDrag}>
          <DialogTitle>Model tables</DialogTitle>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as TableId)}>
          <TabsList>{TABLES.map((t) => <TabsTrigger key={t.id} value={t.id} className="text-xs">{t.label}</TabsTrigger>)}</TabsList>
        </Tabs>
        {open && <TablePane key={tab} id={tab} />}
      </DialogContent>
    </Dialog>
  )
}

export function TablePane({ id }: { id: TableId }) {
  const model = useAppStore((s) => s.model)
  const selNodes = useAppStore((s) => s.selectedNodeIds)
  const selElements = useAppStore((s) => s.selectedElementIds)
  const setSceneSelection = useAppStore((s) => s.setSceneSelection)
  const u = useUnits()
  const view = useMemo(() => tableView(model, id), [model, id])
  const sel = useMemo(() => ({ nodes: new Set(selNodes), elements: new Set(selElements) }), [selNodes, selElements])
  const [selectionOnly, setSelectionOnly] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [sorting, setSorting] = useState<SortingState>([])
  const anchor = useRef<string | null>(null)
  const order = useRef(new Map<string, number>())
  const scene = id === 'nodes' || id === 'members'

  // The viewport's selection picks the nodes' or members' rows.
  useEffect(() => {
    if (!scene) return
    setPicked(new Set(view.rows.filter((r) => (id === 'nodes' ? r.nodes.every((n) => sel.nodes.has(n)) : r.elements.every((e) => sel.elements.has(e)))).map((r) => r.key)))
  }, [scene, id, view, sel])
  useEffect(() => setConfirmDelete(false), [picked])

  const data = useMemo(() => (selectionOnly ? view.rows.filter((r) => r.nodes.some((n) => sel.nodes.has(n)) || r.elements.some((e) => sel.elements.has(e))) : view.rows), [view, sel, selectionOnly])

  const commit = (edits: TableEdit[]) => {
    if (!edits.length) return
    const r = runOp('table.edit', { table: id, edits })
    const problems = r.diagnostics?.map((d) => d.message) ?? []
    setNote(problems.length ? problems.join(' ') : null)
  }

  const shownRows = (t: Table<TableRow>) => t.getPrePaginationRowModel().rows.map((r) => r.original)
  const pick = (t: Table<TableRow>, row: TableRow, e: React.MouseEvent) => {
    const rows = shownRows(t)
    let next: Set<string>
    if (e.shiftKey && anchor.current) {
      const [a, b] = [rows.findIndex((r) => r.key === anchor.current), rows.findIndex((r) => r.key === row.key)].sort((x, y) => x - y)
      next = new Set(rows.slice(Math.max(0, a), b + 1).map((r) => r.key))
    } else if (e.ctrlKey || e.metaKey) { next = new Set(picked); if (next.has(row.key)) next.delete(row.key); else next.add(row.key); anchor.current = row.key }
    else { next = new Set([row.key]); anchor.current = row.key }
    setPicked(next)
    const chosen = view.rows.filter((r) => next.has(r.key))
    if (chosen.some((r) => r.nodes.length || r.elements.length)) setSceneSelection({ nodes: [...new Set(chosen.flatMap((r) => r.nodes))], elements: [...new Set(chosen.flatMap((r) => r.elements))] })
  }

  const onPaste = (t: Table<TableRow>, row: TableRow, col: TableColumn, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain')
    if (!/[\t\n]/.test(text.replace(/[\r\n]+$/, ''))) return
    e.preventDefault()
    const rows = shownRows(t)
    const { edits, errors } = pasteEdits(view, view.columns, rows, parseClipboard(text), rows.findIndex((r) => r.key === row.key), view.columns.indexOf(col), u.parse)
    commit(edits)
    if (errors.length) setNote(errors.slice(0, 3).join(' ') + (errors.length > 3 ? ` (${errors.length - 3} more)` : ''))
  }

  const columns = useMemo<ColumnDef<TableRow>[]>(() => [
    { id: '__pick', header: '', enableSorting: false, enableColumnFilter: false, meta: { noExport: true },
      cell: (c) => <button type="button" aria-label="Select row" className={`block size-3 rounded-sm border ${picked.has(c.row.original.key) ? 'border-primary bg-primary' : 'border-muted-foreground/40'}`} onClick={(e) => pick(c.table, c.row.original, e)} /> },
    ...view.columns.map((col, ci): ColumnDef<TableRow> => ({
      id: col.id, header: u.active && col.qty ? `${col.header} (${u.symbol(col.qty)})` : col.header,
      accessorFn: (r) => shown(u, col, r.cells[col.id]),
      cell: (c) => <EditCell key={`${c.row.original.key}:${col.id}`} u={u} col={col} row={c.row.original} r={order.current.get(c.row.original.key) ?? 0} c={ci} onCommit={(v) => commit([{ key: c.row.original.key, values: { [col.id]: v } }])} onError={setNote} onPaste={(e) => onPaste(c.table, c.row.original, col, e)} />,
    })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [view, u, picked])

  const table = useReactTable({
    data, columns, getRowId: (r) => r.key, defaultColumn: { filterFn: columnFilterFn }, state: { sorting }, onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getFilteredRowModel: getFilteredRowModel(), getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 200 } },
  })
  order.current = new Map(table.getRowModel().rows.map((r, i) => [r.id, i]))

  const addRow = () => {
    const rows = shownRows(table), tpl = rows.find((r) => r.key === anchor.current) ?? rows[rows.length - 1]
    const values: Record<string, Cell> = {}
    if (tpl) for (const c of view.columns) if (c.id !== view.idColumn && !c.readOnly && !tpl.fixed?.includes(c.id)) values[c.id] = tpl.cells[c.id]
    if (tpl && (id === 'materials' || id === 'sections')) values.type = tpl.cells.type
    commit([{ key: null, values, template: tpl?.key }])
  }
  const deleteRows = () => {
    if (!confirmDelete) return setConfirmDelete(true)
    const keys = [...picked].filter((k) => view.rows.some((r) => r.key === k))
    runOp('table.edit', { table: id, deletes: keys })
    setPicked(new Set()); setConfirmDelete(false)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <div className="flex items-center gap-2 text-xs">
        <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={addRow} disabled={!model.config}><Plus className="size-3" />Add row</Button>
        <Button size="sm" variant={confirmDelete ? 'destructive' : 'outline'} className="h-6 px-2 text-xs" onClick={deleteRows} disabled={!picked.size}>
          <Trash2 className="size-3" />{confirmDelete ? `Delete ${picked.size}${id === 'nodes' || id === 'materials' || id === 'sections' ? ' and what uses them' : ''}?` : `Delete${picked.size ? ` (${picked.size})` : ''}`}
        </Button>
        <Label className="ml-2 flex items-center gap-1.5 text-xs font-normal"><Checkbox checked={selectionOnly} onCheckedChange={(v) => setSelectionOnly(v === true)} />Selection only</Label>
        <span className="ml-auto text-[10px] text-muted-foreground">Click a cell to edit · paste a block from Excel (from the id column: rows by id; elsewhere: down from the cell, adding rows past the end) · ⇧/Ctrl-click the left squares to select</span>
      </div>
      {note && <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300">{note}</div>}
      <div className="min-h-0 flex-1 rounded border">
        <DataTable table={table} fileName={`${id}.csv`} emptyMessage={selectionOnly ? 'Nothing selected in this table.' : 'No rows.'} rowClassName={(r) => (picked.has(r.original.key) ? 'bg-primary/10' : '')} />
      </div>
    </div>
  )
}

/** One cell: plain text where it can't be edited, else an input that commits on blur or Enter when its text changed (Escape reverts).
 * Arrow up/down and Enter move between rows. */
function EditCell({ u, col, row, r, c, onCommit, onError, onPaste }: { u: UnitContext; col: TableColumn; row: TableRow; r: number; c: number; onCommit: (v: Cell) => void; onError: (m: string) => void; onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => void }) {
  const v = shown(u, col, row.cells[col.id])
  const initial = typeof v === 'number' ? fmt(v) : v
  const [text, setText] = useState<string | null>(null)
  const fixed = row.fixed?.includes(col.id), locked = fixed || col.readOnly || (col.id === 'id' && !!row.key)
  const commit = () => {
    if (text === null || text === initial) return setText(null)
    const parsed = parseCell(col, text, u.parse)
    setText(null)
    if (parsed === undefined) onError(`${col.header}: "${text}" is not a valid value.`)
    else onCommit(parsed)
  }
  const focus = (dr: number) => (document.querySelector(`[data-cell="${r + dr}:${c}"]`) as HTMLInputElement | null)?.focus()
  // A locked cell is a read-only input, so a paste can still start there (from the id column: rows by id).
  return (
    <input data-cell={`${r}:${c}`} title={col.tip} value={text ?? (fixed && !initial ? '—' : initial)} readOnly={locked} onChange={(e) => setText(e.target.value)} onBlur={commit} onPaste={onPaste}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { setText(null); e.stopPropagation() }
        else if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); commit(); focus(1) }
        else if (e.key === 'ArrowUp') { e.preventDefault(); commit(); focus(-1) }
      }}
      className={`w-full min-w-14 bg-transparent px-1 outline-none focus:ring-1 focus:ring-ring ${locked ? (fixed ? 'text-muted-foreground/40' : 'text-muted-foreground') : 'focus:bg-background'} ${typeof v === 'number' || col.type !== 'text' ? 'text-right' : ''}`} />
  )
}

