import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search, BookOpen, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ChevronsLeft, ChevronsRight, Diff, House, ListFilter, Palette, Pause, Play } from 'lucide-react'
import { Button, buttonVariants } from '@/app/components/ui/button'
import { Separator } from '@/app/components/ui/separator'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/app/components/ui/dropdown-menu'
import { deriveProperties } from '@/app/lib/editor/properties'
import { elementsInView, elementsOfType, elementsWithMaterial, similarElements } from '@/app/lib/editor/selectBy'
import { PiscesLogo } from '@/app/components/icons/PiscesLogo'
import { patternColor } from '@/app/components/r3f/utils'
import { useAppStore } from '@/app/store/useAppStore'
import { useHotkeyRegistry, type HotkeyBinding } from '@/app/lib/hotkeys'
import { useCurrentCase } from '@/app/lib/resultsStorage/useCases'
import { comboCases } from '@/app/lib/combos'
import { resolveComboPick } from '@/app/types/combos'
import type { CaseInfo } from '@/app/lib/resultsStorage/stepFrames'
import { cn } from '@/app/lib/utils'
import { COMMANDS, RIBBON_TABS, currentView, formatHotkey, parseHotkey, runCommand, type CommandId, type RibbonCommand, type RibbonGroupDef } from './commands'
import { FileGroup } from './FileGroup'
import { RibbonAction, Tip } from './parts'

const COLLAPSED_KEY = 'pysees.ribbon.collapsed'
const TAB_KEY = 'pysees.ribbon.tab'
const readPref = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const writePref = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* storage unavailable */ } }

function RibbonButton({ id, compact }: { id: CommandId; compact: boolean }) {
  const cmd: RibbonCommand = COMMANDS[id]
  const active = useAppStore((s) => cmd.isActive?.(s) ?? false)
  const enabled = useAppStore((s) => cmd.enabled?.(s) ?? true)
  const visible = useAppStore((s) => cmd.visible?.(s) ?? true)
  if (!visible) return null
  return <RibbonAction label={cmd.label} tip={cmd.tip} icon={cmd.icon} hotkey={cmd.hotkey?.[0]} disabled={!enabled} compact={compact} pressed={cmd.isActive ? active : undefined} onClick={() => runCommand(id)} />
}

/** Story / grid picker for plan and elevation views, with up/down stepping. */
function StoriesControl({ compact }: { compact: boolean }) {
  const mode = useAppStore(currentView)
  const levels = useAppStore((s) => s.levels)
  const gridlines = useAppStore((s) => s.gridlines)
  const ndm = useAppStore((s) => s.model.config?.ndm)
  const setViewMode = useAppStore((s) => s.setViewMode)
  const items = mode.kind === 'plan'
    ? [...levels.map((l, i) => ({ value: String(i), label: l.label })).reverse(), { value: '-1', label: 'Base' }]
    : mode.kind === 'elevation' && ndm === 3 ? gridlines.map((g) => ({ value: String(g.id), label: `Grid ${g.label}` })) : []
  const value = mode.kind === 'plan' ? String(mode.level) : mode.kind === 'elevation' && mode.gridId !== null ? String(mode.gridId) : ''
  const pick = (v: string | null) => { if (v === null) return; setViewMode(mode.kind === 'plan' ? { kind: 'plan', level: Number(v) } : { kind: 'elevation', gridId: Number(v) }) }
  return (
    <div className={cn('flex items-center gap-0.5', !compact && 'h-11')}>
      <Select items={items} value={value} onValueChange={pick} disabled={items.length === 0}>
        <SelectTrigger size="sm" className="h-7 w-28 rounded-none text-xs"><SelectValue placeholder={mode.kind === '3d' ? '3D view' : '—'} /></SelectTrigger>
        <SelectContent>{items.map((it) => <SelectItem key={it.value} value={it.value}>{it.label}</SelectItem>)}</SelectContent>
      </Select>
      <div className="flex flex-col">
        <RibbonButton id="viewNext" compact />
        {!compact && <RibbonButton id="viewPrev" compact />}
      </div>
      {compact && <RibbonButton id="viewPrev" compact />}
    </div>
  )
}

/** Load pattern visibility, as a dropdown beside the load toggles. */
function LoadPatternsControl({ compact }: { compact: boolean }) {
  const patterns = useAppStore((s) => s.model.patterns)
  const hidden = useAppStore((s) => s.hiddenLoadPatterns)
  const toggle = useAppStore((s) => s.toggleLoadPatternVisible)
  const sorted = useMemo(() => [...patterns.values()].sort((a, b) => a.id - b.id), [patterns])
  const ids = sorted.map((p) => p.id)
  return (
    <DropdownMenu>
      <Tip text="Load patterns shown">
        <DropdownMenuTrigger disabled={sorted.length === 0} render={
          <Button variant="ghost" aria-label="Load patterns shown" className={cn('rounded-none', compact ? 'size-7 p-0' : 'h-11 min-w-11 flex-col gap-1 px-1.5')}>
            <Palette className="size-4" />{!compact && <span className="text-[10px] leading-none">Patterns</span>}
          </Button>
        } />
      </Tip>
      <DropdownMenuContent>
        {sorted.map((p) => (
          <DropdownMenuCheckboxItem key={p.id} checked={!hidden.includes(p.id)} onCheckedChange={() => toggle(p.id)}>
            <span className="inline-block size-2 rounded-full" style={{ background: patternColor(ids, p.id) }} />
            {p.name ?? `Pattern ${p.id}`}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Step through the current case: first / previous / play / next / last. */
function PlaybackControl({ compact }: { compact: boolean }) {
  const rv = useAppStore((s) => s.resultsView)
  const set = useAppStore((s) => s.setResultsView)
  const { current, series } = useCurrentCase()
  const first = series?.first ?? 0
  const last = series ? series.first + series.count - 1 : 0
  const modal = current?.kind === 'modal'
  const combo = useAppStore((s) => resolveComboPick(s.resultsView.combo, s.comboSet) !== null)
  const disabled = !rv.runId || !series || combo
  const goto = (step: number) => set({ step: Math.min(last, Math.max(first, step)), stepFrac: 0, playing: false })
  const btn = (label: string, icon: React.ReactNode, onClick: () => void, off = false) => (
    <Tip text={label}><Button variant="ghost" aria-label={label} disabled={disabled || off} onClick={onClick} className="size-7 p-0 rounded-none">{icon}</Button></Tip>
  )
  return (
    <div className={cn('flex items-center gap-0.5', !compact && 'h-11')}>
      {!modal && btn('First step', <ChevronsLeft className="size-4" />, () => goto(first), rv.step <= first)}
      {!modal && btn('Previous step', <ChevronLeft className="size-4" />, () => goto(rv.step - 1), rv.step <= first)}
      {btn(rv.playing ? 'Pause' : modal ? 'Animate mode' : 'Play', rv.playing ? <Pause className="size-4" /> : <Play className="size-4" />, () => set({ playing: !rv.playing }))}
      {!modal && btn('Next step', <ChevronRight className="size-4" />, () => goto(rv.step + 1), rv.step >= last)}
      {!modal && btn('Last step', <ChevronsRight className="size-4" />, () => goto(last), rv.step >= last)}
      <span className="px-1 text-[10px] tabular-nums text-muted-foreground w-14 text-center">
        {combo ? 'combo' : disabled ? '—' : modal ? `mode ${rv.mode + 1}` : `${rv.step - first} / ${last - first}`}
      </span>
    </div>
  )
}

const caseLabel = (c: CaseInfo, names: Map<string, string>) => `${names.get(c.stageId) ?? c.stageId} · ${c.kind === 'modal' ? 'modal' : `${Math.max(0, c.count - 1)} steps`}`

/** The case (analysis stage) shown, or a load combination / envelope side, and whether to show a case alone: each step's change since the end of the stage before it. */
function CaseControl({ compact }: { compact: boolean }) {
  const rv = useAppStore((s) => s.resultsView)
  const set = useAppStore((s) => s.setResultsView)
  const model = useAppStore((s) => s.model)
  const history = useAppStore((s) => s.analysisHistory)
  const comboSet = useAppStore((s) => s.comboSet)
  const { cases, current, series } = useCurrentCase()
  const names = useMemo(() => new Map(comboCases(model, history).map((c) => [c.stageId, c.name])), [model, history])
  const pickKey = resolveComboPick(rv.combo, comboSet) ? rv.combo : null
  const items = [
    ...(cases ?? []).map((c) => ({ value: `s${c.stageIndex}`, label: caseLabel(c, names) })),
    ...(cases?.length ? comboSet.combos.map((c) => ({ value: `c${c.id}`, label: `Σ ${c.name}` })) : []),
    ...(cases?.length ? comboSet.envelopes.flatMap((e) => (['max', 'min'] as const).map((side) => ({ value: `e${e.id}:${side}`, label: `⇕ ${e.name} (${side})` }))) : []),
  ]
  const pick = (v: string | null) => {
    if (v && !v.startsWith('s')) { set({ combo: v, playing: false, stepFrac: 0, type: rv.type === 'mode' || rv.type === 'none' ? 'deformed' : rv.type }); return }
    const c = cases?.find((x) => `s${x.stageIndex}` === v)
    if (!c) return
    set(c.kind === 'modal'
      ? { combo: null, caseStage: c.stageIndex, playing: false, phase: 0, mode: 0, type: 'mode' }
      : { combo: null, caseStage: c.stageIndex, playing: false, phase: 0, step: c.first + c.count - 1, stepFrac: 0, type: rv.type === 'mode' || rv.type === 'none' ? 'deformed' : rv.type })
  }
  return (
    <div className={cn('flex items-center gap-0.5', !compact && 'h-11')}>
      <Select items={items} value={pickKey ?? (current ? `s${current.stageIndex}` : '')} onValueChange={pick} disabled={!items.length}>
        <SelectTrigger size="sm" className="h-7 w-48 rounded-none text-xs"><SelectValue placeholder="No results" /></SelectTrigger>
        <SelectContent>{items.map((it) => <SelectItem key={it.value} value={it.value}>{it.label}</SelectItem>)}</SelectContent>
      </Select>
      <RibbonAction label="Case only" tip="This case only: each step's change since the end of the previous stage (its loads on what was held), not the total" icon={Diff} compact={compact}
        disabled={!!pickKey || !series || series.first === 0 || current?.kind === 'modal'} pressed={rv.caseOnly && !pickKey} onClick={() => set({ caseOnly: !rv.caseOnly })} />
      <RibbonButton id="combos" compact={compact} />
    </div>
  )
}

/** Select by element type, property, material or story (a story is what its plan shows), or like the selected element; shift adds to the selection. */
function SelectByControl({ compact }: { compact: boolean }) {
  const model = useAppStore((s) => s.model)
  const levels = useAppStore((s) => s.levels)
  const gridlines = useAppStore((s) => s.gridlines)
  const selected = useAppStore((s) => s.selectedElementIds)
  const [open, setOpen] = useState(false)
  const groups = useMemo(() => {
    if (!open) return null
    const types = [...new Set([...model.elements.values()].map((e) => e.eleType))].sort()
    const props = deriveProperties(model)
    const mats = [...model.materials.values()].map((m) => ({ id: m.id, name: `${m.matType} ${m.id}`, ids: elementsWithMaterial(model, m.id) })).filter((m) => m.ids.length)
    const ndm = model.config?.ndm === 3 ? 3 : 2
    const stories = ndm === 3 ? levels.map((l, i) => ({ label: l.label, sel: elementsInView(model, { kind: 'plan', level: i }, levels, gridlines) })).reverse() : []
    return { types, props, mats, stories }
  }, [open, model, levels, gridlines])
  const pick = (sel: { nodes?: number[]; elements: number[] }, e: { shiftKey?: boolean } | undefined) => useAppStore.getState().setSceneSelection({ nodes: sel.nodes ?? [], elements: sel.elements }, !!e?.shiftKey)
  const sub = (label: string, items: { key: string | number; label: string; count: number; sel: { nodes?: number[]; elements: number[] } }[]) => (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={!items.length}>{label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
        {items.map((it) => <DropdownMenuItem key={it.key} onClick={(e) => pick(it.sel, e)}>{it.label}<span className="ml-auto pl-3 text-muted-foreground">{it.count}</span></DropdownMenuItem>)}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tip text="Select by type, property, material or story (Shift adds)">
        <DropdownMenuTrigger disabled={!model.elements.size} render={
          <Button variant="ghost" aria-label="Select by" className={cn('rounded-none', compact ? 'size-7 p-0' : 'h-11 min-w-11 flex-col gap-1 px-1.5')}>
            <ListFilter className="size-4" />{!compact && <span className="text-[10px] leading-none">Select by</span>}
          </Button>
        } />
      </Tip>
      {groups && <DropdownMenuContent>
        <DropdownMenuItem disabled={selected.length !== 1} onClick={(e) => pick({ elements: similarElements(model, selected[0]) }, e)}>Similar to selected</DropdownMenuItem>
        {sub('Element type', groups.types.map((t) => { const ids = elementsOfType(model, t); return { key: t, label: t, count: ids.length, sel: { elements: ids } } }))}
        {sub('Property', groups.props.map((p) => ({ key: p.key, label: p.name, count: p.elementIds.length, sel: { elements: p.elementIds } })))}
        {sub('Material', groups.mats.map((m) => ({ key: m.id, label: m.name, count: m.ids.length, sel: { elements: m.ids } })))}
        {sub('Story', groups.stories.flatMap((st, i) => (st.sel ? [{ key: i, label: st.label, count: st.sel.elements.length, sel: st.sel }] : [])))}
      </DropdownMenuContent>}
    </DropdownMenu>
  )
}

const CUSTOM = { stories: StoriesControl, loadPatterns: LoadPatternsControl, playback: PlaybackControl, file: FileGroup, case: CaseControl, selectBy: SelectByControl }

function RibbonGroup({ group, compact, first }: { group: RibbonGroupDef; compact: boolean; first: boolean }) {
  const Custom = group.custom ? CUSTOM[group.custom] : null
  // A group whose every command is hidden (Stud walls in a model without walls) goes with them.
  const shown = useAppStore((s) => !!Custom || (group.commands ?? []).some((id) => (COMMANDS[id] as RibbonCommand).visible?.(s) ?? true))
  if (!shown) return null
  return (<>
    {!first && <Separator orientation="vertical" className="self-stretch my-1" />}
    <div className="flex flex-col items-center px-1">
      <div className="flex items-center gap-0.5 py-0.5">
        {group.commands?.map((id) => <RibbonButton key={id} id={id} compact={compact} />)}
        {Custom && <Custom compact={compact} />}
      </div>
      {!compact && <span className="text-[10px] text-muted-foreground pb-0.5">{group.label}</span>}
    </div>
  </>)
}

/** Hotkeys for every command that declares one (`mod` = Ctrl, or Cmd on macOS). */
function useCommandHotkeys() {
  const bindings = useMemo<HotkeyBinding[]>(() => Object.values(COMMANDS as Record<string, RibbonCommand>).flatMap((cmd) => (cmd.hotkey ?? []).map((hk) => {
    const { key, mod, shift, alt, isMac } = parseHotkey(hk)
    return { id: `ribbon.${cmd.id}.${hk}`, description: cmd.tip ?? cmd.label, key, shift, alt, ctrl: mod && !isMac, meta: mod && isMac, action: () => runCommand(cmd.id as CommandId) }
  })), [])
  useHotkeyRegistry(bindings)
}

/**
 * The app's menu and toolbar in one: a header row (logo, File, tabs, links) over the active tab's groups of commands from
 * `commands.ts`. The groups collapse to one icon row. Finishing an analysis run switches to the Results tab.
 */
export function Ribbon() {
  const [tab, setTab] = useState(() => { const t = readPref(TAB_KEY); return RIBBON_TABS.some((x) => x.id === t) ? t! : 'model' })
  const [collapsed, setCollapsed] = useState(() => readPref(COLLAPSED_KEY) === '1')
  useCommandHotkeys()
  const current = RIBBON_TABS.find((t) => t.id === tab) ?? RIBBON_TABS[0]
  const pickTab = (id: string) => { setTab(id); writePref(TAB_KEY, id) }
  const toggleCollapsed = () => { setCollapsed(!collapsed); writePref(COLLAPSED_KEY, collapsed ? '0' : '1') }

  const runStatus = useAppStore((s) => s.carapaceRun.status)
  const [seenStatus, setSeenStatus] = useState(runStatus)
  if (seenStatus !== runStatus) {
    setSeenStatus(runStatus)
    if (runStatus === 'done' && tab !== 'results') setTab('results')
  }
  useEffect(() => { writePref(TAB_KEY, tab) }, [tab])

  return (
    <header className="border-b shrink-0 select-none">
      <div className="flex items-center h-8 px-2 gap-1 border-b">
        <Link to="/" className="flex items-center gap-1.5 pr-2 text-sm font-semibold" aria-label="PySees home">
          <PiscesLogo className="size-4 text-primary" aria-hidden="true" />
          PySees
        </Link>
        {RIBBON_TABS.map((t) => (
          <Button key={t.id} variant="ghost" className={cn('h-6 px-3 rounded-none text-[11px]', t.id === current.id && 'bg-accent text-accent-foreground')} onClick={() => pickTab(t.id)}>{t.label}</Button>
        ))}
        <Button variant="ghost" size="icon" className="size-6 rounded-none" aria-label={collapsed ? 'Expand toolbar' : 'Collapse toolbar'} onClick={toggleCollapsed}>
          {collapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </Button>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="outline" size="sm" className="h-6 w-48 justify-start px-2 text-xs text-muted-foreground" onClick={() => runCommand('palette')}>
            <Search className="size-3.5" />Search commands<span className="ml-auto text-[10px] opacity-70">{formatHotkey('mod+k')}</span>
          </Button>
          <Link to="/" className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'h-6 px-2 text-xs' })}><House />Home</Link>
          <a href="/docs" target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'h-6 px-2 text-xs' })}><BookOpen />Docs</a>
        </div>
      </div>
      <div className="flex items-stretch px-1 overflow-x-auto">
        {current.groups.map((g, i) => <RibbonGroup key={g.label} group={g} compact={collapsed} first={i === 0} />)}
      </div>
    </header>
  )
}
