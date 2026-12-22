import { useEffect, useMemo, useState } from 'react'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { Link } from 'react-router-dom'
import { Search, BookOpen, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ChevronsLeft, ChevronsRight, Diff, Funnel, House, ListFilter, Palette, Pause, Play } from 'lucide-react'
import { Button, buttonVariants } from '@/app/components/ui/button'
import { Separator } from '@/app/components/ui/separator'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/app/components/ui/dropdown-menu'
import { deriveProperties } from '@/app/lib/editor/properties'
import { selectQuery } from '@/app/lib/ops/select'
import { elementsInView } from '@/app/lib/editor/selectBy'
import { boxActive, CATEGORY_LABEL, EMPTY_VIEW_FILTER, VIEW_CATEGORIES, filterCounts, isFilterActive } from '@/app/lib/editor/viewFilter'
import { PiscesLogo } from '@/app/components/icons/PiscesLogo'
import { patternColor } from '@/app/components/r3f/utils'
import { opContext, useAppStore } from '@/app/store/useAppStore'
import { useHotkeyDispatcher } from '@/app/lib/hotkeys'
import { useCurrentCase } from '@/app/lib/resultsStorage/useCases'
import { useModalResults } from '@/app/lib/resultsStorage/useModalResults'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { modePeriod } from '@/app/lib/modal'
import { comboCases } from '@/app/lib/combos'
import { resolveComboPick } from '@/app/types/combos'
import type { CaseInfo } from '@/app/lib/resultsStorage/stepFrames'
import { cn } from '@/app/lib/utils'
import { COMMANDS, RIBBON_TABS, currentView, formatHotkey, runCommand, type CommandId, type RibbonCommand, type RibbonGroupDef } from './commands'
import { chordMap, hotkeysOf, KEY_TIPS, type UserKeymap } from './keymap'
import { KeyTipBadge, TabKeyTip } from './KeyTips'
import { KeyTipContext, RibbonTabContext, useKeyTipAction, useKeyTips } from './keyTipsState'
import { RibbonAction, Tip } from './parts'
import { RibbonScroller } from './RibbonScroller'

const COLLAPSED_KEY = 'pysees.ribbon.collapsed'
const TAB_KEY = 'pysees.ribbon.tab'
const readPref = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const writePref = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* storage unavailable */ } }

function RibbonButton({ id, compact, mini }: { id: CommandId; compact: boolean; mini?: boolean }) {
  const cmd: RibbonCommand = COMMANDS[id]
  const active = useAppStore((s) => cmd.isActive?.(s) ?? false)
  const enabled = useAppStore((s) => cmd.enabled?.(s) ?? true)
  const visible = useAppStore((s) => cmd.visible?.(s) ?? true)
  if (!visible) return null
  return <RibbonAction label={cmd.label} tip={cmd.tip} icon={cmd.icon} disabled={!enabled} compact={compact} mini={mini} pressed={cmd.isActive ? active : undefined} onClick={() => runCommand(id)} keyTip={id} />
}

/** Story / grid picker for plan and elevation views, with up/down stepping. `above`: a row of buttons over the picker (a condensed View group). */
function StoriesControl({ compact, above }: { compact: boolean; above?: React.ReactNode }) {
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
  const [open, setOpen] = useState(false)
  useKeyTipAction('stories.pick', () => { if (items.length) setOpen(true) })
  const picker = (
    <Tip text={mode.kind === 'plan' ? 'Story shown' : mode.kind === 'elevation' ? 'Grid shown' : 'Story or grid (plan and elevation views)'} keyTip="stories.pick"><span className="relative inline-flex">
      <Select items={items} value={value} onValueChange={pick} disabled={items.length === 0} open={open} onOpenChange={setOpen}>
        <SelectTrigger size="sm" className={cn('rounded-none text-xs', above ? 'h-[22px] w-full' : 'h-7 w-28')}><SelectValue placeholder={mode.kind === '3d' ? '3D view' : '—'} /></SelectTrigger>
        <SelectContent>{items.map((it) => <SelectItem key={it.value} value={it.value}>{it.label}</SelectItem>)}</SelectContent>
      </Select>
      <KeyTipBadge id="stories.pick" />
    </span></Tip>
  )
  return (
    <div className={cn('flex items-center gap-0.5', !compact && 'h-11')}>
      {above ? <div className="flex flex-col">{above}{picker}</div> : picker}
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
  const { colors } = useSceneStyle()
  const [open, setOpen] = useState(false)
  useKeyTipAction('loadPatterns.pick', () => { if (sorted.length) setOpen(true) })
  return (
    <span className="relative inline-flex">
    <KeyTipBadge id="loadPatterns.pick" />
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tip text="Load patterns shown" keyTip="loadPatterns.pick">
        <DropdownMenuTrigger disabled={sorted.length === 0} render={
          <Button variant="ghost" aria-label="Load patterns shown" className={cn('rounded-none', compact ? 'size-7 p-0' : 'h-11 min-w-11 flex-col gap-1 px-1.5')}>
            <Palette className="size-4" />{!compact && <span className="text-[10px] leading-none">Patterns</span>}
          </Button>
        } />
      </Tip>
      <DropdownMenuContent>
        {sorted.map((p) => (
          <DropdownMenuCheckboxItem key={p.id} checked={!hidden.includes(p.id)} onCheckedChange={() => toggle(p.id)}>
            <span className="inline-block size-2 rounded-full" style={{ background: patternColor(ids, p.id, colors) }} />
            {p.name ?? `Pattern ${p.id}`}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
    </span>
  )
}

/** Step through the current case: first / previous / play / next / last; a modal case steps through its modes, picked from a list. */
function PlaybackControl({ compact }: { compact: boolean }) {
  const rv = useAppStore((s) => s.resultsView)
  const set = useAppStore((s) => s.setResultsView)
  const { current, series } = useCurrentCase()
  const modalResults = useModalResults(rv.runId)
  const rf = useResultFormat()
  const modal = current?.kind === 'modal'
  const modes = (modal && modalResults?.stages.find((st) => st.stageIndex === current.stageIndex)?.modes) || []
  const combo = useAppStore((s) => resolveComboPick(s.resultsView.combo, s.comboSet) !== null)
  const disabled = !rv.runId || combo || (modal ? !modes.length : !series)
  // In a modal case the position is the mode shown, else the step.
  const [first, last, at] = modal ? [0, Math.max(0, modes.length - 1), Math.min(rv.mode, Math.max(0, modes.length - 1))] : [series?.first ?? 0, series ? series.first + series.count - 1 : 0, rv.step]
  const goto = (k: number) => { const v = Math.min(last, Math.max(first, k)); set(modal ? { mode: v, phase: 0 } : { step: v, stepFrac: 0, playing: false }) }
  const btn = (label: string, icon: React.ReactNode, onClick: () => void, off = false, part = '') => (
    <span className="relative inline-flex">
      <Tip text={label} keyTip={part || undefined}><Button variant="ghost" aria-label={label} disabled={disabled || off} onClick={onClick} className="size-7 p-0 rounded-none">{icon}</Button></Tip>
      {part && <KeyTipBadge id={part} />}
    </span>
  )
  const when = (ok: boolean, fn: () => void) => () => { if (!disabled && ok) fn() }
  const [pickOpen, setPickOpen] = useState(false)
  useKeyTipAction('playback.first', when(at > first, () => goto(first)))
  useKeyTipAction('playback.prev', when(at > first, () => goto(at - 1)))
  useKeyTipAction('playback.play', when(true, () => set({ playing: !rv.playing })))
  useKeyTipAction('playback.next', when(at < last, () => goto(at + 1)))
  useKeyTipAction('playback.last', when(at < last, () => goto(last)))
  useKeyTipAction('playback.mode', when(modal, () => setPickOpen(true)))
  const what = modal ? 'mode' : 'step'
  const items = modes.map((m, i) => ({ value: String(i), label: `Mode ${i + 1} · T = ${rf.value(modePeriod(m.frequency), 0, false)} s` }))
  return (
    <div className={cn('flex items-center gap-0.5', !compact && 'h-11')}>
      {btn(`First ${what}`, <ChevronsLeft className="size-4" />, () => goto(first), at <= first, 'playback.first')}
      {btn(`Previous ${what}`, <ChevronLeft className="size-4" />, () => goto(at - 1), at <= first, 'playback.prev')}
      {btn(rv.playing ? 'Pause' : modal ? 'Animate mode' : 'Play', rv.playing ? <Pause className="size-4" /> : <Play className="size-4" />, () => set({ playing: !rv.playing }), false, 'playback.play')}
      {btn(`Next ${what}`, <ChevronRight className="size-4" />, () => goto(at + 1), at >= last, 'playback.next')}
      {btn(`Last ${what}`, <ChevronsRight className="size-4" />, () => goto(last), at >= last, 'playback.last')}
      {modal && !combo
        ? <Tip text="Mode shown" keyTip="playback.mode"><span className="relative inline-flex">
            <Select items={items} value={String(at)} onValueChange={(v) => { if (v !== null) goto(Number(v)) }} disabled={disabled} open={pickOpen} onOpenChange={setPickOpen}>
              <SelectTrigger size="sm" className="h-7 w-40 rounded-none text-xs"><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>{items.map((it) => <SelectItem key={it.value} value={it.value}>{it.label}</SelectItem>)}</SelectContent>
            </Select>
            <KeyTipBadge id="playback.mode" />
          </span></Tip>
        : <span className="px-1 text-[10px] tabular-nums text-muted-foreground w-14 text-center">
            {combo ? 'combo' : disabled ? '—' : series?.kind === 'responseSpectrum' ? `mode ${rv.step - first + 1}` : `${rv.step - first} / ${last - first}`}
          </span>}
    </div>
  )
}

const caseLabel = (c: CaseInfo, names: Map<string, string>) => `${names.get(c.stageId) ?? c.stageId} · ${c.kind === 'modal' ? 'modal' : c.kind === 'responseSpectrum' ? `${c.count} modes` : `${Math.max(0, c.count - 1)} steps`}`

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
  // A response spectrum case also offers its modes combined; a combination holding one has a max and a min side.
  const spectral = new Set((cases ?? []).filter((c) => c.kind === 'responseSpectrum').map((c) => c.stageId))
  const items = [
    ...(cases ?? []).flatMap((c) => [{ value: `s${c.stageIndex}`, label: caseLabel(c, names) }, ...(c.kind === 'responseSpectrum' ? [{ value: `r:${c.stageId}`, label: `⊕ ${names.get(c.stageId) ?? c.stageId} · modes combined` }] : [])]),
    ...(cases?.length ? comboSet.combos.flatMap((c) => (Object.keys(c.factors).some((id) => c.factors[id] && spectral.has(id))
      ? (['max', 'min'] as const).map((side) => ({ value: `c${c.id}:${side}`, label: `Σ ${c.name} (${side})` }))
      : [{ value: `c${c.id}`, label: `Σ ${c.name}` }])) : []),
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
  const [open, setOpen] = useState(false)
  const onlyOff = !!pickKey || !series || series.first === 0 || current?.kind === 'modal' || current?.kind === 'responseSpectrum'
  useKeyTipAction('case.pick', () => { if (items.length) setOpen(true) })
  useKeyTipAction('case.only', () => { if (!onlyOff) set({ caseOnly: !rv.caseOnly }) })
  return (
    <div className={cn('flex items-center gap-0.5', !compact && 'h-11')}>
      <Tip text="Case, combination or envelope shown" keyTip="case.pick"><span className="relative inline-flex">
        <Select items={items} value={pickKey ?? (current ? `s${current.stageIndex}` : '')} onValueChange={pick} disabled={!items.length} open={open} onOpenChange={setOpen}>
          <SelectTrigger size="sm" className="h-7 w-48 rounded-none text-xs"><SelectValue placeholder="No results" /></SelectTrigger>
          <SelectContent>{items.map((it) => <SelectItem key={it.value} value={it.value}>{it.label}</SelectItem>)}</SelectContent>
        </Select>
        <KeyTipBadge id="case.pick" />
      </span></Tip>
      <RibbonAction label="Case only" tip="This case only: each step's change since the end of the previous stage (its loads on what was held), not the total" icon={Diff} compact={compact}
        disabled={onlyOff} pressed={rv.caseOnly && !pickKey} onClick={() => set({ caseOnly: !rv.caseOnly })} keyTip="case.only" />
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
    const ctx = opContext(useAppStore.getState())
    const props = deriveProperties(model)
    const mats = [...model.materials.values()].map((m) => ({ id: m.id, name: `${m.matType} ${m.id}`, ids: selectQuery.withMaterial(ctx, m.id).elements })).filter((m) => m.ids.length)
    const ndm = model.config?.ndm === 3 ? 3 : 2
    const stories = ndm === 3 ? levels.map((l, i) => ({ label: l.label, sel: elementsInView(model, { kind: 'plan', level: i }, levels, gridlines) })).reverse() : []
    return { types, props, mats, stories }
  }, [open, model, levels, gridlines])
  const pick = (sel: { nodes?: number[]; elements: number[] }, e: { shiftKey?: boolean } | undefined) => useAppStore.getState().setSceneSelection({ nodes: sel.nodes ?? [], elements: sel.elements }, !!e?.shiftKey)
  useKeyTipAction('selectBy.pick', () => { if (model.elements.size) setOpen(true) })
  const sub = (label: string, items: { key: string | number; label: string; count: number; sel: { nodes?: number[]; elements: number[] } }[]) => (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={!items.length}>{label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
        {items.map((it) => <DropdownMenuItem key={it.key} onClick={(e) => pick(it.sel, e)}>{it.label}<span className="ml-auto pl-3 text-muted-foreground">{it.count}</span></DropdownMenuItem>)}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
  return (
    <span className="relative inline-flex">
    <KeyTipBadge id="selectBy.pick" />
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tip text="Select by type, property, material or story (Shift adds)" keyTip="selectBy.pick">
        <DropdownMenuTrigger disabled={!model.elements.size} render={
          <Button variant="ghost" aria-label="Select by" className={cn('rounded-none', compact ? 'size-7 p-0' : 'h-11 min-w-11 flex-col gap-1 px-1.5')}>
            <ListFilter className="size-4" />{!compact && <span className="text-[10px] leading-none">Select by</span>}
          </Button>
        } />
      </Tip>
      {groups && <DropdownMenuContent>
        <DropdownMenuItem disabled={selected.length !== 1} onClick={(e) => pick(selectQuery.similar(opContext(useAppStore.getState()), selected[0]), e)}>Similar to selected</DropdownMenuItem>
        {sub('Element type', groups.types.map((t) => { const ids = selectQuery.ofType(opContext(useAppStore.getState()), t).elements; return { key: t, label: t, count: ids.length, sel: { elements: ids } } }))}
        {sub('Property', groups.props.map((p) => ({ key: p.key, label: p.name, count: p.elementIds.length, sel: { elements: p.elementIds } })))}
        {sub('Material', groups.mats.map((m) => ({ key: m.id, label: m.name, count: m.ids.length, sel: { elements: m.ids } })))}
        {sub('Story', groups.stories.flatMap((st, i) => (st.sel ? [{ key: i, label: st.label, count: st.sel.elements.length, sel: st.sel }] : [])))}
      </DropdownMenuContent>}
    </DropdownMenu>
    </span>
  )
}

/** The view filter: categories (with counts), element types and stories shown, the section box and clearing it. */
function ViewFilterControl({ compact }: { compact: boolean }) {
  const model = useAppStore((s) => s.model)
  const levels = useAppStore((s) => s.levels)
  const filter = useAppStore((s) => s.viewFilter)
  const setFilter = useAppStore((s) => s.setViewFilter)
  const handles = useAppStore((s) => s.sectionBoxHandles)
  const hasSelection = useAppStore((s) => s.selectedNodeIds.length + s.selectedElementIds.length > 0)
  const [open, setOpen] = useState(false)
  const ndm = model.config?.ndm === 3 ? 3 : 2
  const counts = useMemo(() => (open ? filterCounts(model.nodes, model.elements, ndm) : null), [open, model, ndm])
  const active = isFilterActive(filter)
  const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const stories = ndm === 3 && levels.length ? [...levels.map((l) => ({ id: l.id, label: l.label })).reverse(), { id: -1, label: 'Base' }] : []
  const toggleStory = (id: number) => setFilter((f) => {
    const next = flip(f.stories ?? stories.map((st) => st.id), id)
    return { ...f, stories: next.length === stories.length ? null : next }
  })
  useKeyTipAction('viewFilter.pick', () => { if (model.elements.size) setOpen(true) })
  return (
    <span className="relative inline-flex">
    <KeyTipBadge id="viewFilter.pick" />
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tip text="Filter the view: categories, element types, stories, section box" keyTip="viewFilter.pick">
        <DropdownMenuTrigger disabled={!model.elements.size} render={
          <Button variant="ghost" aria-label="Filter the view" aria-pressed={active} className={cn('rounded-none', active && 'bg-accent text-accent-foreground', compact ? 'size-7 p-0' : 'h-11 min-w-11 flex-col gap-1 px-1.5')}>
            <Funnel className="size-4" />{!compact && <span className="text-[10px] leading-none">Filter</span>}
          </Button>
        } />
      </Tip>
      {counts && <DropdownMenuContent>
        {VIEW_CATEGORIES.filter((c) => counts.categories.has(c) || filter.hiddenCategories.includes(c)).map((c) => (
          <DropdownMenuCheckboxItem key={c} checked={!filter.hiddenCategories.includes(c)} onCheckedChange={() => setFilter((f) => ({ ...f, hiddenCategories: flip(f.hiddenCategories, c) }))}>
            {CATEGORY_LABEL[c]}<span className="ml-auto pl-3 text-muted-foreground">{counts.categories.get(c) ?? 0}</span>
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Element types</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
            {[...new Set([...counts.types.keys(), ...filter.hiddenTypes])].sort().map((t) => (
              <DropdownMenuCheckboxItem key={t} checked={!filter.hiddenTypes.includes(t)} onCheckedChange={() => setFilter((f) => ({ ...f, hiddenTypes: flip(f.hiddenTypes, t) }))}>
                {t}<span className="ml-auto pl-3 text-muted-foreground">{counts.types.get(t) ?? 0}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!stories.length}>Stories</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
            <DropdownMenuItem disabled={filter.stories === null} onClick={() => setFilter((f) => ({ ...f, stories: null }))}>All stories</DropdownMenuItem>
            {stories.map((st) => (
              <DropdownMenuCheckboxItem key={st.id} checked={filter.stories === null || filter.stories.includes(st.id)} onCheckedChange={() => toggleStory(st.id)}>{st.label}</DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={boxActive(filter.box)} onCheckedChange={() => useAppStore.getState().toggleSectionBox()}>Section box</DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem disabled={!boxActive(filter.box)} checked={handles} onCheckedChange={(on) => useAppStore.getState().setSectionBoxHandles(on)}>Show the box and its arrows</DropdownMenuCheckboxItem>
        <DropdownMenuItem disabled={!hasSelection} onClick={() => useAppStore.getState().toggleSectionBox('selection')}>Section box around the selection</DropdownMenuItem>
        <DropdownMenuItem onClick={() => useAppStore.getState().setSectionBoxOpen(true)}>Section box limits…</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!active} onClick={() => setFilter(EMPTY_VIEW_FILTER)}>Clear filter</DropdownMenuItem>
      </DropdownMenuContent>}
    </DropdownMenu>
    </span>
  )
}

const CUSTOM: Record<NonNullable<RibbonGroupDef['custom']>, React.ComponentType<{ compact: boolean; above?: React.ReactNode }>> = { stories: StoriesControl, loadPatterns: LoadPatternsControl, playback: PlaybackControl, case: CaseControl, selectBy: SelectByControl, viewFilter: ViewFilterControl }

function RibbonGroup({ group, compact, first }: { group: RibbonGroupDef; compact: boolean; first: boolean }) {
  const Custom = group.custom ? CUSTOM[group.custom] : null
  // A group whose every command is hidden (Wood frame in a model without walls or floors) goes with them.
  const shown = useAppStore((s) => !!Custom || (group.commands ?? []).some((id) => (COMMANDS[id] as RibbonCommand).visible?.(s) ?? true))
  if (!shown) return null
  return (<>
    {!first && <Separator orientation="vertical" className="self-stretch my-1" />}
    <div className="flex flex-col items-center px-1">
      <div className="flex items-center gap-0.5 py-0.5">
        {group.grid && !compact
          ? (() => { const row = <div className="flex">{group.commands?.map((id) => <RibbonButton key={id} id={id} compact mini />)}</div>; return Custom ? <Custom compact={false} above={row} /> : row })()
          : <>{group.commands?.map((id) => <RibbonButton key={id} id={id} compact={compact} />)}{Custom && <Custom compact={compact} />}</>}
      </div>
      {!compact && <span className="text-[10px] text-muted-foreground pb-0.5">{group.label}</span>}
    </div>
  </>)
}

/** The keymap (defaults plus the user's changes) on the one hotkey dispatcher. */
function useCommandHotkeys() {
  const user = useAppStore((s) => s.userKeymap) as UserKeymap
  const runs = useMemo(() => new Map([...chordMap(user)].map(([chord, ids]) => [chord, ids.map((id) => () => runCommand(id))])), [user])
  useHotkeyDispatcher(() => runs)
}

/**
 * The app's menu and toolbar in one: a header row (logo, File, tabs, links) over the active tab's groups of commands from
 * `commands.ts`. The groups collapse to one icon row. Finishing an analysis run switches to the Results tab.
 */
export function Ribbon() {
  const [tab, setTab] = useState(() => { const t = readPref(TAB_KEY); return RIBBON_TABS.some((x) => x.id === t) ? t! : 'model' })
  const [collapsed, setCollapsed] = useState(() => readPref(COLLAPSED_KEY) === '1')
  useCommandHotkeys()
  const keyTips = useKeyTips((id) => { setTab(id); writePref(TAB_KEY, id) })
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
    <KeyTipContext.Provider value={keyTips}><RibbonTabContext.Provider value={current.id}>
    <header className="border-b shrink-0 select-none" {...(keyTips ? { 'data-keytips-active': '' } : {})}>
      <div className="flex items-center h-8 px-2 gap-1 border-b">
        <Link to="/" className="flex items-center gap-1.5 pr-2 text-sm font-semibold" aria-label="PySees home">
          <PiscesLogo className="size-4 text-primary" aria-hidden="true" />
          PySees
        </Link>
        {RIBBON_TABS.map((t) => (
          <span key={t.id} className="relative inline-flex">
            <Button variant="ghost" className={cn('h-6 px-3 rounded-none text-[11px]', t.id === current.id && 'bg-accent text-accent-foreground')} title={`${t.label} tab (Alt ${KEY_TIPS.find((k) => k.tab === t.id)?.letter ?? ''})`} onClick={() => pickTab(t.id)}>{t.label}</Button>
            <TabKeyTip tab={t.id} />
          </span>
        ))}
        <Button variant="ghost" size="icon" className="size-6 rounded-none" aria-label={collapsed ? 'Expand toolbar' : 'Collapse toolbar'} onClick={toggleCollapsed}>
          {collapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </Button>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="outline" size="sm" className="h-6 w-48 justify-start px-2 text-xs text-muted-foreground" onClick={() => runCommand('palette')}>
            <Search className="size-3.5" />Search commands<span className="ml-auto text-[10px] opacity-70">{formatHotkey(hotkeysOf('palette', useAppStore.getState().userKeymap as UserKeymap)[0] ?? 'mod+k')}</span>
          </Button>
          <Link to="/" className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'h-6 px-2 text-xs' })}><House />Home</Link>
          <a href="/docs" target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'h-6 px-2 text-xs' })}><BookOpen />Docs</a>
        </div>
      </div>
      <RibbonScroller>
        {current.groups.map((g, i) => <RibbonGroup key={g.label} group={g} compact={collapsed} first={i === 0} />)}
      </RibbonScroller>
    </header>
    </RibbonTabContext.Provider></KeyTipContext.Provider>
  )
}
