import { useEffect, useRef, useState } from 'react'
import { opContext, useAppStore } from '@/app/store/useAppStore'
import { selectQuery } from '@/app/lib/ops/select'
import { COMMANDS, runCommand, type CommandId, type RibbonCommand } from '@/app/components/ribbon/commands'
import { takeMenuTarget, type MenuTarget } from './r3f/sceneMenu'
import { cn } from '@/app/lib/utils'
import { isShell } from '@/app/lib/commands/tables'

type Item = { label: string; run: () => void; disabled?: boolean; danger?: boolean } | 'sep' | { heading: string }
type Action = Extract<Item, { run: () => void }>

/** An accelerator letter per action, the first letter of its label not already taken (underlined in the menu). */
function accelerators(items: Item[]): Map<Action, number> {
  const taken = new Set<string>(), out = new Map<Action, number>()
  for (const it of items) {
    if (it === 'sep' || 'heading' in it) continue
    const i = [...it.label].findIndex((c) => /[a-z]/i.test(c) && !taken.has(c.toLowerCase()))
    if (i >= 0) { taken.add(it.label[i].toLowerCase()); out.set(it, i) }
  }
  return out
}

/**
 * Right-click menu in the viewport (select tool): on an element or node, its properties, select similar, isolate, assign and delete
 * (and the member detail once a run exists); on empty space, the selection commands. The object right-clicked joins the selection
 * if it isn't in it. A right-drag (panning) opens nothing.
 */
export function SceneContextMenu() {
  const anchor = useRef<HTMLSpanElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; target: MenuTarget | null } | null>(null)
  const keys = useRef(new Map<Action, number>())

  useEffect(() => {
    const host = anchor.current?.parentElement
    if (!host) return
    let down: { x: number; y: number } | null = null
    const onDown = (e: PointerEvent) => { if (e.button === 2) down = { x: e.clientX, y: e.clientY } }
    const onContext = (e: MouseEvent) => {
      const target = takeMenuTarget()
      const s = useAppStore.getState()
      const moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 : false
      down = null
      if (s.activeTool !== 'select' || s.flyMode || s.nodePickMode !== 'none' || !(e.target instanceof HTMLCanvasElement)) return
      e.preventDefault()
      if (moved) return
      if (target) {
        const sel = target.kind === 'element' ? s.selectedElementIds : s.selectedNodeIds
        if (!sel.includes(target.id)) s.setSceneSelection(target.kind === 'element' ? { nodes: [], elements: [target.id] } : { nodes: [target.id], elements: [] })
      }
      const r = host.getBoundingClientRect()
      setMenu({ x: e.clientX - r.left, y: e.clientY - r.top, target })
    }
    host.addEventListener('pointerdown', onDown, true)
    host.addEventListener('contextmenu', onContext)
    return () => { host.removeEventListener('pointerdown', onDown, true); host.removeEventListener('contextmenu', onContext) }
  }, [])

  useEffect(() => {
    if (!menu) return
    const close = (e: Event) => { if (!(e.target instanceof Node && anchor.current?.parentElement?.querySelector('[data-scene-menu]')?.contains(e.target))) setMenu(null) }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setMenu(null); return }
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return
      const hit = [...keys.current].find(([it, i]) => it.label[i].toLowerCase() === e.key.toLowerCase())
      if (!hit) return
      e.preventDefault(); e.stopImmediatePropagation()
      setMenu(null)
      if (!hit[0].disabled) hit[0].run()
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('wheel', close, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('wheel', close, true); window.removeEventListener('keydown', key, true) }
  }, [menu])

  const s = useAppStore.getState()
  const cmd = (id: CommandId, label: string, danger = false): Item => ({ label, run: () => runCommand(id), disabled: !((COMMANDS[id] as RibbonCommand).enabled?.(s) ?? true), danger })
  const items: Item[] = []
  if (menu?.target) {
    const { kind, id } = menu.target
    const el = kind === 'element' ? s.model.elements.get(id) : undefined
    items.push({ heading: kind === 'node' ? `Node ${id}` : el ? `${typeof el.args.label === 'string' ? el.args.label : el.eleType} · ${id}` : `Element ${id}` })
    items.push({ label: 'Properties', run: () => { s.setActivePanel('model'); s.setActiveRightPanel('command'); s.setSceneSelection(kind === 'element' ? { nodes: [], elements: [id] } : { nodes: [id], elements: [] }) } })
    if (kind === 'element') items.push({ label: 'Select similar', run: () => s.setSceneSelection(selectQuery.similar(opContext(s), id)) })
    if (kind === 'element' && s.resultsView.runId) items.push({ label: 'Member detail', run: () => s.setMemberDetailId(id) })
    items.push(cmd('isolate', 'Isolate'), 'sep', { heading: 'Assign' })
    items.push(kind === 'node' ? cmd('assignNodalLoad', 'Nodal load…') : cmd('assignMemberLoad', 'Member load…'))
    if (el && isShell(el.eleType)) items.push(cmd('editMesh', 'Mesh…'), cmd('editToArea', 'Merge into area'))
    if (el && el.eleType === 'area') items.push(cmd('editExplode', 'Explode to shells'))
    items.push(cmd('editMove', 'Move…'), cmd('editCopy', 'Copy…'), 'sep', cmd('deleteSelection', 'Delete', true))
  } else if (menu) {
    items.push(cmd('selectAll', 'Select all'), cmd('selectInvert', 'Invert selection'), cmd('selectPrevious', 'Previous selection'), cmd('selectInView', 'Select in view'), cmd('clearSelection', 'Clear selection'), 'sep')
    if (s.isolated) items.push(cmd('showAll', 'Show all'))
    items.push(cmd('fit', 'Zoom to fit'))
  }

  const acc = accelerators(items)
  useEffect(() => { keys.current = acc })
  const label = (it: Action) => { const i = acc.get(it); return i === undefined ? it.label : <>{it.label.slice(0, i)}<u>{it.label[i]}</u>{it.label.slice(i + 1)}</> }
  return (<>
    <span ref={anchor} hidden />
    {menu && (
      <div data-scene-menu className="absolute z-50 min-w-44 rounded-md border bg-popover p-1 text-xs text-popover-foreground shadow-md" style={{ left: menu.x, top: menu.y }} onContextMenu={(e) => e.preventDefault()}>
        {items.map((it, i) => it === 'sep' ? <div key={i} className="-mx-1 my-1 h-px bg-border" />
          : 'heading' in it ? <div key={i} className="px-2 py-1 text-[10px] font-medium text-muted-foreground truncate max-w-64">{it.heading}</div>
          : <button key={i} type="button" disabled={it.disabled} onClick={() => { setMenu(null); it.run() }}
            className={cn('flex w-full rounded-sm px-2 py-1 text-left hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50', it.danger && 'text-destructive')}>{label(it)}</button>)}
      </div>
    )}
  </>)
}
