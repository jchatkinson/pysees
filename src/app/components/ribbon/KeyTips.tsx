import { useContext } from 'react'
import { cn } from '@/app/lib/utils'
import { KEY_TIPS } from './keymap'
import { KeyTipContext } from './keyTipsState'

/** The letters over a ribbon item while key tips show for its tab; letters already typed are dimmed, items that no longer match fade. */
export function KeyTipBadge({ id }: { id: string }) {
  const state = useContext(KeyTipContext)
  if (state?.level !== 'items') return null
  const tip = KEY_TIPS.find((t) => t.tab === state.tab)?.items.get(id)
  if (!tip) return null
  const live = tip.startsWith(state.typed)
  return (
    <span className={cn('pointer-events-none absolute bottom-0 left-1/2 z-50 -translate-x-1/2 rounded-sm border bg-foreground px-1 font-mono text-[10px] leading-4 text-background shadow-sm', !live && 'opacity-25')}>
      <span className="opacity-50">{tip.slice(0, live ? state.typed.length : 0)}</span>{tip.slice(live ? state.typed.length : 0)}
    </span>
  )
}

export function TabKeyTip({ tab }: { tab: string }) {
  const state = useContext(KeyTipContext)
  if (state?.level !== 'tabs') return null
  const letter = KEY_TIPS.find((t) => t.tab === tab)?.letter
  return letter ? <span className="pointer-events-none absolute left-1/2 top-full z-50 -translate-x-1/2 -translate-y-1.5 rounded-sm border bg-foreground px-1 font-mono text-[10px] leading-4 text-background shadow-sm">{letter}</span> : null
}

