import { normalizeChord } from '@/app/lib/hotkeys'
import { COMMANDS, CUSTOM_PARTS, RIBBON_TABS, type CommandId, type RibbonGroupDef } from './commands'

/** The user's shortcut changes: command id → its chords (an empty list unbinds it). Commands left out keep their defaults. */
export type UserKeymap = Partial<Record<CommandId, string[]>>

export const defaultHotkeys = (id: CommandId): string[] => (COMMANDS[id].hotkey ?? []).map(normalizeChord)
export const hotkeysOf = (id: CommandId, user: UserKeymap): string[] => user[id] ?? defaultHotkeys(id)

/** Chord → the commands bound to it (more than one is a conflict). */
export function chordMap(user: UserKeymap): Map<string, CommandId[]> {
  const out = new Map<string, CommandId[]>()
  for (const id of Object.keys(COMMANDS) as CommandId[]) for (const c of hotkeysOf(id, user)) out.set(c, [...(out.get(c) ?? []), id])
  return out
}

// ── Key tips ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One thing on a ribbon tab a key tip reaches: a command, or a part of a custom control (`CUSTOM_PARTS`). */
export interface KeyTipItem { id: string; label: string; group: string; command?: CommandId }
export interface TabKeyTips { tab: string; letter: string; items: Map<string, string> }

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const lettersOf = (label: string) => [...new Set(label.toUpperCase().replace(/[^A-Z]/g, ''))]

/** Pick a letter for each label: a pinned one, else the first free letter of the label, else any free letter. */
function assignLetters(items: { key: string; label: string; pin?: string }[], taken = new Set<string>()): Map<string, string> {
  const out = new Map<string, string>()
  for (const it of items) if (it.pin && !taken.has(it.pin)) { out.set(it.key, it.pin); taken.add(it.pin) }
  for (const it of items) {
    if (out.has(it.key)) continue
    const l = [...lettersOf(it.label), ...LETTERS].find((c) => !taken.has(c))
    if (l) { out.set(it.key, l); taken.add(l) }
  }
  return out
}

export function tabItems(groups: RibbonGroupDef[]): KeyTipItem[] {
  const out: KeyTipItem[] = [], seen = new Set<string>()
  const add = (it: KeyTipItem) => { if (!seen.has(it.id)) { seen.add(it.id); out.push(it) } }
  for (const g of groups) {
    for (const id of g.commands ?? []) add({ id, label: COMMANDS[id].label, group: g.label, command: id })
    for (const p of g.custom ? CUSTOM_PARTS[g.custom] : []) add({ id: p.id, label: p.label, group: g.label, ...(p.id in COMMANDS ? { command: p.id as CommandId } : {}) })
  }
  return out
}

/**
 * Key tips for every ribbon tab, Office style: a letter per tab, then one letter per item (`Alt E C` = Edit › Copy). A tab with more
 * than 26 items gives its first 25 one letter each and the rest two, the one letter left over then a letter of the item's own
 * (`Alt R Z U`). Deterministic: the order and labels decide.
 */
export function ribbonKeyTips(tabs = RIBBON_TABS): TabKeyTips[] {
  const tabLetters = assignLetters(tabs.map((t) => ({ key: t.id, label: t.label })))
  return tabs.map((t) => {
    const items = tabItems(t.groups).map((it) => ({ key: it.id, label: it.label, pin: it.command ? COMMANDS[it.command].keytip : undefined }))
    if (items.length <= LETTERS.length) return { tab: t.id, letter: tabLetters.get(t.id)!, items: assignLetters(items) }
    const singles = assignLetters(items.slice(0, LETTERS.length - 1))
    const prefix = [...LETTERS].find((c) => ![...singles.values()].includes(c))!
    const doubles = assignLetters(items.slice(LETTERS.length - 1).map((it) => ({ ...it, pin: undefined })))
    return { tab: t.id, letter: tabLetters.get(t.id)!, items: new Map([...singles, ...[...doubles].map(([k, l]) => [k, prefix + l] as [string, string])]) }
  })
}

export const KEY_TIPS = ribbonKeyTips()

/** `Alt E C`: an item's key tip on a given tab (null when the tab doesn't show it). */
export function keyTipOn(tab: string, id: string): string | null {
  const t = KEY_TIPS.find((x) => x.tab === tab), tip = t?.items.get(id)
  return t && tip ? ['Alt', t.letter, ...tip].join(' ') : null
}

/** `Alt E C`: where a command is in the ribbon by key tip (its first tab), for the palette and the shortcuts list. */
export function keyTipPath(id: string): string | null {
  for (const t of KEY_TIPS) { const tip = t.items.get(id); if (tip) return ['Alt', t.letter, ...tip].join(' ') }
  return null
}
