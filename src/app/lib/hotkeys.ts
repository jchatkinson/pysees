import { useEffect, useRef } from 'react'

/**
 * Keyboard shortcuts: one window listener (`useHotkeyDispatcher`, mounted by the ribbon) for the command keymap and for the few
 * bindings components register (`useHotkeyRegistry`). Tools and fly mode keep their own capture listeners and consume the keys they use.
 *
 * Chords are written `mod+alt+shift+key` (`mod` = Ctrl, or ⌘ on macOS); letters and digits match by physical key, so Alt and Shift
 * combinations work on any layout. A chord's scope follows from it: a bare key or a Shift/Alt + key (no `mod`, a printable key) is a
 * **viewport** key, which does nothing while a dialog or menu is open; everything else is **global**. Neither fires in a text field.
 */
export type HotkeyScope = 'global' | 'viewport'

export interface HotkeyBinding {
  id: string
  description: string
  chord: string
  when?: () => boolean
  action: () => void
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const CODE_KEYS: Record<string, string> = { Equal: '=', Minus: '-', Period: '.', Comma: ',', Slash: '/', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Space: 'space' }

/** The key part of a chord for an event: a letter or digit by physical key, punctuation by code, anything else by name (`pageup`, `f5`). */
export function keyName(e: Pick<KeyboardEvent, 'code' | 'key'>): string {
  const c = e.code ?? ''
  if (/^Key[A-Z]$/.test(c)) return c.slice(3).toLowerCase()
  if (/^Digit\d$/.test(c)) return c.slice(5)
  if (/^Numpad\d$/.test(c)) return c.slice(6)
  if (c in CODE_KEYS) return CODE_KEYS[c]
  return e.key.toLowerCase()
}

const MODIFIER_KEYS = new Set(['control', 'shift', 'alt', 'meta', 'os', 'altgraph'])
export const isModifierOnly = (e: Pick<KeyboardEvent, 'key'>) => MODIFIER_KEYS.has(e.key.toLowerCase())

/** The chord an event types, in canonical order. */
export function chordOf(e: Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, mac = isMac): string {
  const parts: string[] = []
  if (mac ? e.metaKey : e.ctrlKey) parts.push('mod')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey) parts.push('shift')
  parts.push(keyName(e))
  return parts.join('+')
}

/** A chord written in any modifier order, in canonical order (`shift+mod+z` → `mod+shift+z`). */
export function normalizeChord(chord: string): string {
  const parts = chord.toLowerCase().split('+')
  const key = parts.pop()!
  return [...['mod', 'alt', 'shift'].filter((m) => parts.includes(m)), key].join('+')
}

export function chordScope(chord: string): HotkeyScope {
  const parts = chord.split('+')
  const key = parts[parts.length - 1]
  return !parts.includes('mod') && (key.length === 1) ? 'viewport' : 'global'
}

/** Chords the browser or OS keeps (or that users expect to keep their usual meaning); defaults never use them. */
export const RESERVED_CHORDS = new Set([
  'mod+n', 'mod+t', 'mod+w', 'mod+q', 'mod+r', 'mod+l', 'mod+f', 'mod+p', 'mod+h', 'mod+m', 'mod+d', 'mod+c', 'mod+v', 'mod+x', 'mod+tab', 'mod+0', 'mod+=', 'mod+-',
  'mod+shift+n', 'mod+shift+t', 'mod+shift+w', 'mod+shift+r', 'mod+shift+i', 'mod+shift+j', 'mod+shift+c', 'mod+shift+delete', 'alt+f4', 'f11', 'f12', 'f1',
])

/** Display form of a chord: `Ctrl+Shift+Z` / `⌘⇧Z`. */
export function formatChord(chord: string, mac = isMac): string {
  const parts = chord.split('+')
  const raw = parts.pop()!
  const key = raw === 'space' ? 'Space' : raw.length === 1 ? raw.toUpperCase() : raw[0].toUpperCase() + raw.slice(1)
  if (mac) return parts.map((p) => (p === 'mod' ? '⌘' : p === 'shift' ? '⇧' : p === 'alt' ? '⌥' : p)).join('') + key
  return [...parts.map((p) => (p === 'mod' ? 'Ctrl' : p[0].toUpperCase() + p.slice(1))), key].join('+')
}

export function shouldIgnoreHotkeys(target: EventTarget | null) {
  const el = target as HTMLElement | null
  if (!el) return false
  if (el.closest?.('[data-hotkeys-ignore="true"]')) return true
  const tag = el.tagName?.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  if (el.isContentEditable) return true
  return false
}

/** Whether viewport keys apply: no dialog, menu or open list in the way. */
export function viewportKeysActive(): boolean {
  return typeof document === 'undefined' || !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-scene-menu], [data-keytips-active]')
}

const registered = new Set<{ current: HotkeyBinding[] }>()

/** Component bindings (e.g. the command form's Escape); they take precedence over the keymap. */
export function useHotkeyRegistry(bindings: HotkeyBinding[]) {
  const ref = useRef(bindings)
  useEffect(() => { ref.current = bindings })
  useEffect(() => { registered.add(ref); return () => { registered.delete(ref) } }, [])
}

/** The window listener: component bindings first, then `keymap` (chord → action, which returns false when it did nothing). */
export function useHotkeyDispatcher(keymap: () => Map<string, (() => boolean)[]>) {
  const map = useRef(keymap)
  useEffect(() => { map.current = keymap })
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isModifierOnly(e) || shouldIgnoreHotkeys(e.target)) return
      const chord = chordOf(e)
      if (chordScope(chord) === 'viewport' && !viewportKeysActive()) return
      for (const r of registered) for (const b of r.current) {
        if (normalizeChord(b.chord) === chord && (!b.when || b.when())) { e.preventDefault(); b.action(); return }
      }
      for (const run of map.current().get(chord) ?? []) if (run()) { e.preventDefault(); return }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
