import { createContext, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import { isModifierOnly, keyName, shouldIgnoreHotkeys, viewportKeysActive } from '@/app/lib/hotkeys'
import { COMMANDS, runCommand, type CommandId } from './commands'
import { KEY_TIPS } from './keymap'

/** Key tips: off, showing tab letters, or showing a tab's item letters (with the letters typed so far). */
export type KeyTipState = null | { level: 'tabs' } | { level: 'items'; tab: string; typed: string }

export const KeyTipContext = createContext<KeyTipState>(null)
/** The ribbon tab shown, so tooltips name the key tip that works there. */
export const RibbonTabContext = createContext<string>('')

const actions = new Map<string, { current: () => void }>()

/** A custom ribbon control's part (`CUSTOM_PARTS`) registers what its key tip does, e.g. open its picker. */
export function useKeyTipAction(id: string, fn: () => void) {
  const ref = useRef(fn)
  useEffect(() => { ref.current = fn })
  useEffect(() => { actions.set(id, ref); return () => { if (actions.get(id) === ref) actions.delete(id) } }, [id])
}

function runItem(id: string): boolean {
  if (id in COMMANDS) return runCommand(id as CommandId)
  const a = actions.get(id)
  if (!a) return false
  a.current()
  return true
}

/**
 * Tap Alt (or press `/`) to show key tips: a letter on each tab, then on each item of the chosen tab. Typing an item's letters runs it;
 * Esc backs out one level, a click or any other key closes them.
 */
export function useKeyTips(setTab: (id: string) => void): KeyTipState {
  const [state, setState] = useState<KeyTipState>(null)
  const live = useRef(state)
  useEffect(() => { live.current = state }, [state])
  const tabRef = useRef(setTab)
  useEffect(() => { tabRef.current = setTab })

  useEffect(() => {
    let altDown = false, altUsed = false
    const set = (s: KeyTipState) => { live.current = s; setState(s) }
    const onTipKey = (e: KeyboardEvent) => {
      const cur = live.current!
      e.preventDefault(); e.stopImmediatePropagation()
      if (e.key === 'Escape') return set(cur.level === 'items' ? (cur.typed ? { ...cur, typed: '' } : { level: 'tabs' }) : null)
      const letter = keyName(e).toUpperCase()
      if (!/^[A-Z]$/.test(letter) || e.ctrlKey || e.metaKey) return set(null)
      if (cur.level === 'tabs') {
        const t = KEY_TIPS.find((x) => x.letter === letter)
        if (!t) return set(null)
        tabRef.current(t.tab)
        return set({ level: 'items', tab: t.tab, typed: '' })
      }
      const typed = cur.typed + letter
      const tips = [...(KEY_TIPS.find((x) => x.tab === cur.tab)?.items ?? [])]
      const hit = tips.find(([, v]) => v === typed)
      if (hit) {
        set(null)
        if (!runItem(hit[0])) useAppStore.getState().setStatus(`${COMMANDS[hit[0] as CommandId]?.label ?? 'That'} is not available now.`)
        return
      }
      set(tips.some(([, v]) => v.startsWith(typed)) ? { ...cur, typed } : null)
    }
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Alt') { altDown = true; altUsed = false; return }
      if (altDown) altUsed = true
      if (live.current) { if (!isModifierOnly(e)) onTipKey(e); return }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !shouldIgnoreHotkeys(e.target) && viewportKeysActive()) { e.preventDefault(); e.stopImmediatePropagation(); set({ level: 'tabs' }) }
    }
    const up = (e: KeyboardEvent) => {
      if (e.key !== 'Alt') return
      if (altDown && !altUsed && !shouldIgnoreHotkeys(e.target) && (live.current || viewportKeysActive())) { e.preventDefault(); set(live.current ? null : { level: 'tabs' }) }
      altDown = false
    }
    const close = () => { altDown = false; if (live.current) set(null) }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('blur', close)
    }
  }, [])
  return state
}
