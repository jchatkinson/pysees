import type { LucideIcon } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import { Toggle } from '@/app/components/ui/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/app/components/ui/tooltip'
import { cn } from '@/app/lib/utils'
import { useContext } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import { COMMANDS, formatHotkey, type CommandId } from './commands'
import { KeyTipBadge } from './KeyTips'
import { hotkeysOf, keyTipOn, type UserKeymap } from './keymap'
import { RibbonTabContext } from './keyTipsState'

/**
 * A ribbon tooltip: the text, then every way to reach the item from the keyboard: its shortcuts (a command's current keymap) and its
 * key tip on the tab shown. `keyTip` names the command or control part.
 */
export function Tip({ text, keyTip, children }: { text: string; keyTip?: string; children: React.ReactElement }) {
  const tab = useContext(RibbonTabContext)
  // Select the keymap itself (a stable reference); a selector that builds a new array every call re-renders forever.
  const user = useAppStore((s) => s.userKeymap) as UserKeymap
  const chords = keyTip && keyTip in COMMANDS ? hotkeysOf(keyTip as CommandId, user) : []
  const path = keyTip ? keyTipOn(tab, keyTip) : null
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>
        {text}
        {chords.length > 0 && <span className="ml-2 opacity-60">{chords.map((c) => formatHotkey(c)).join(' or ')}</span>}
        {path && <span className="ml-2 opacity-60">{chords.length ? '· ' : ''}{path}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

/** One ribbon button: icon over a label (icon only when `compact`, a small icon when `mini`: four fill a large button's height); a toggle
 * when `pressed` is given; its key tip over it while key tips show. */
export function RibbonAction({ label, tip, icon: Icon, onClick, disabled, compact, mini, pressed, keyTip }: {
  label: string; tip?: string; icon: LucideIcon; onClick: () => void; disabled?: boolean; compact: boolean; mini?: boolean; pressed?: boolean
  /** The command or control part whose key tip shows over the button. */
  keyTip?: string
}) {
  const body = mini ? <Icon className="size-3.5" /> : compact ? <Icon className="size-4" /> : <><Icon className="size-4" /><span className="text-[10px] leading-none">{label}</span></>
  const cls = mini ? 'size-[22px] p-0 rounded-none' : compact ? 'size-7 p-0 rounded-none' : 'h-11 min-w-11 flex-col gap-1 px-1.5 rounded-none'
  const trigger = pressed !== undefined
    ? <Toggle aria-label={tip ?? label} pressed={pressed} disabled={disabled} onPressedChange={onClick} className={cn(cls, 'aria-pressed:bg-muted aria-pressed:text-foreground aria-pressed:shadow-[inset_0_-2px_0_var(--primary)]')}>{body}</Toggle>
    : <Button variant="ghost" aria-label={tip ?? label} disabled={disabled} onClick={onClick} className={cls}>{body}</Button>
  return <span className="relative inline-flex"><Tip text={mini && tip ? `${label}: ${tip}` : tip ?? label} keyTip={keyTip}>{trigger}</Tip>{keyTip && <KeyTipBadge id={keyTip} />}</span>
}
