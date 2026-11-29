import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { useAppStore } from '@/app/store/useAppStore'
import { chordOf, chordScope, formatChord, isModifierOnly, RESERVED_CHORDS } from '@/app/lib/hotkeys'
import { cn } from '@/app/lib/utils'
import { COMMANDS, RIBBON_TABS, type CommandId } from './commands'
import { chordMap, defaultHotkeys, hotkeysOf, keyTipPath, type UserKeymap } from './keymap'

/** Commands by where they live: each ribbon tab in order, then the ones only the palette and keys reach. */
function sections(): { title: string; ids: CommandId[] }[] {
  const seen = new Set<CommandId>()
  const out = RIBBON_TABS.map((t) => ({ title: t.label, ids: t.groups.flatMap((g) => g.commands ?? []).filter((id) => !seen.has(id) && seen.add(id)) }))
  return [...out, { title: 'Other', ids: (Object.keys(COMMANDS) as CommandId[]).filter((id) => !seen.has(id)) }].filter((s) => s.ids.length)
}

/**
 * Every command with its key tip and shortcuts. Click a shortcut slot and press a key combination to change it (Esc cancels,
 * Backspace clears); a chord already used elsewhere is offered to move. Changes are kept in this browser.
 */
export function ShortcutsDialog() {
  const open = useAppStore((s) => s.shortcutsOpen)
  const setOpen = useAppStore((s) => s.setShortcutsOpen)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {open && (
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Tap Alt (or press /) for key tips on the ribbon. Letter keys act in the viewport; Ctrl (⌘) keys work anywhere outside a text field.</DialogDescription>
          </DialogHeader>
          <ShortcutsBody />
        </DialogContent>
      )}
    </Dialog>
  )
}

function ShortcutsBody() {
  const user = useAppStore((s) => s.userKeymap) as UserKeymap
  const setUser = useAppStore((s) => s.setUserKeymap)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<CommandId | null>(null)
  const [pending, setPending] = useState<{ id: CommandId; chord: string; owners: CommandId[] } | null>(null)
  const map = useMemo(() => chordMap(user), [user])
  const all = useMemo(sections, [])
  const q = query.trim().toLowerCase()

  const bind = (id: CommandId, chord: string, steal: CommandId[] = []) => {
    const next: UserKeymap = { ...user, [id]: [chord] }
    for (const o of steal) next[o] = hotkeysOf(o, user).filter((c) => c !== chord)
    setUser(next as Record<string, string[]>)
  }

  useEffect(() => {
    if (!editing) return
    const key = (e: KeyboardEvent) => {
      if (isModifierOnly(e)) return
      e.preventDefault(); e.stopImmediatePropagation()
      if (e.key === 'Escape') return setEditing(null)
      if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { setUser({ ...user, [editing]: [] } as Record<string, string[]>); return setEditing(null) }
      const chord = chordOf(e)
      const owners = (map.get(chord) ?? []).filter((o) => o !== editing)
      setEditing(null)
      if (owners.length) setPending({ id: editing, chord, owners })
      else bind(editing, chord)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  return (
    <div className="grid gap-2" data-hotkeys-ignore="true">
      <div className="flex gap-2">
        <Input className="h-7 text-xs" placeholder="Filter commands…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button variant="outline" size="sm" className="h-7 text-xs" disabled={!Object.keys(user).length} onClick={() => setUser({})}>Reset all</Button>
      </div>
      {pending && (
        <div className="flex items-center gap-2 rounded-sm border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-xs">
          <span className="flex-1">{formatChord(pending.chord)} is used by {pending.owners.map((o) => COMMANDS[o].label).join(', ')}. Move it to {COMMANDS[pending.id].label}?</span>
          <Button size="sm" className="h-6 text-xs" onClick={() => { bind(pending.id, pending.chord, pending.owners); setPending(null) }}>Move</Button>
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setPending(null)}>Cancel</Button>
        </div>
      )}
      <div className="max-h-[60vh] overflow-y-auto text-xs">
        {all.map((sec) => {
          const ids = sec.ids.filter((id) => !q || `${COMMANDS[id].label} ${COMMANDS[id].tip ?? ''}`.toLowerCase().includes(q))
          if (!ids.length) return null
          return (
            <div key={sec.title} className="pb-2">
              <div className="sticky top-0 bg-background py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{sec.title}</div>
              {ids.map((id) => {
                const cmd = COMMANDS[id], chords = hotkeysOf(id, user), changed = id in user
                const Icon = cmd.icon
                return (
                  <div key={id} className="flex items-center gap-2 border-b py-1 last:border-0">
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate" title={cmd.tip}>{cmd.tip ?? cmd.label}</span>
                    <span className="w-20 shrink-0 text-right font-mono text-[10px] text-muted-foreground">{keyTipPath(id) ?? ''}</span>
                    <button type="button" onClick={() => { setPending(null); setEditing(editing === id ? null : id) }}
                      className={cn('w-32 shrink-0 rounded-sm border px-1.5 py-0.5 text-left font-mono text-[11px] hover:bg-accent', editing === id && 'border-primary ring-1 ring-primary', changed && 'font-semibold')}>
                      {editing === id ? 'Press keys…' : chords.length ? chords.map((c) => formatChord(c)).join(', ') : <span className="text-muted-foreground">—</span>}
                    </button>
                    <span className="w-14 shrink-0 text-[10px] text-muted-foreground">{chords.length ? chordScope(chords[0]) : ''}{chords.some((c) => RESERVED_CHORDS.has(c) || (map.get(c)?.length ?? 0) > 1) && <span className="text-amber-600"> ⚠</span>}</span>
                    <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[10px]" disabled={!changed} title={`Default: ${defaultHotkeys(id).map((c) => formatChord(c)).join(', ') || 'none'}`}
                      onClick={() => { const { [id]: _drop, ...rest } = user; void _drop; setUser(rest as Record<string, string[]>) }}>Reset</Button>
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
