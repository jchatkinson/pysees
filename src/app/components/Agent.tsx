import { useEffect } from 'react'
import { Bot, Pause, Play } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/app/components/ui/alert-dialog'
import { Button } from '@/app/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover'
import { ScrollArea } from '@/app/components/ui/scroll-area'
import { useAgent } from '@/app/lib/llm/agentState'

/** The agent's questions to the user: access for a client, and confirmations (replacing the model, a long run). */
export function AgentQuestions() {
  const ask = useAgent((s) => s.ask)
  // A browser with WebMCP gets the tools too (loaded only there).
  useEffect(() => { if ('modelContext' in document || 'modelContext' in navigator) void import('@/app/lib/llm/webmcp').then((m) => m.registerWebMcp()) }, [])
  return (
    <AlertDialog open={ask !== null} onOpenChange={(o) => { if (!o) ask?.resolve(false) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{ask?.title}</AlertDialogTitle>
          <AlertDialogDescription>{ask?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => ask?.resolve(false)}>Don't allow</AlertDialogCancel>
          <AlertDialogAction onClick={() => ask?.resolve(true)}>Allow</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** Status bar: the agents connected through the companion, what they did, and a pause switch. Hidden until one connects or acts. */
export function AgentStatus() {
  const { clients, paused, busy, log, allowed } = useAgent()
  if (!clients.length && !log.length) return null
  const dot = paused ? 'bg-amber-500' : busy ? 'bg-sky-500 animate-pulse' : clients.length ? 'bg-emerald-500' : 'bg-muted-foreground'
  return (
    <Popover>
      <PopoverTrigger render={<button className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent" aria-label="Agent access" />}>
        <Bot className="size-3.5" /><span className={`size-1.5 rounded-full ${dot}`} />
        <span>{paused ? 'Agent paused' : busy ? `Agent: ${busy.tool}` : 'Agent'}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-96 space-y-2 text-xs">
        <div className="flex items-center gap-2">
          <p className="flex-1 font-medium">{clients.length ? `Connected: ${clients.join(', ')}` : 'No agent connected'}</p>
          <Button size="sm" variant="outline" onClick={() => useAgent.setState({ paused: !paused })}>{paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}{paused ? 'Resume' : 'Pause'}</Button>
        </div>
        <p className="text-muted-foreground">
          Agents work on this project through pysees-mcp. Each change is an undo step (a turn's changes are one, labelled Agent).
          {Object.entries(allowed).filter(([, ok]) => !ok).length ? ` Declined: ${Object.entries(allowed).filter(([, ok]) => !ok).map(([c]) => c).join(', ')}.` : ''}
        </p>
        {log.length > 0 && (
          <ScrollArea className="h-64 border">
            <ul className="divide-y">
              {log.map((e) => (
                <li key={e.id} className="px-2 py-1">
                  <div className="flex gap-2"><span className="font-mono text-muted-foreground">{time(e.time)}</span><span className={`font-medium ${e.ok ? '' : 'text-destructive'}`}>{e.tool}</span><span className="ml-auto text-muted-foreground">{e.ms} ms</span></div>
                  <div className="truncate text-muted-foreground" title={e.args}>{e.args === '{}' ? '' : e.args}</div>
                  {e.summary !== 'done' && <div className={`line-clamp-2 ${e.ok ? '' : 'text-destructive'}`}>{e.summary}</div>}
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}
        {log.length > 0 && <Button size="sm" variant="ghost" onClick={() => useAgent.setState({ log: [] })}>Clear the log</Button>}
      </PopoverContent>
    </Popover>
  )
}
