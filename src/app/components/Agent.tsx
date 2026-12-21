import { useEffect } from 'react'
import { Bot, Pause, Play, RotateCcw } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/app/components/ui/alert-dialog'
import { Button } from '@/app/components/ui/button'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Label } from '@/app/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover'
import { ScrollArea } from '@/app/components/ui/scroll-area'
import { setAgentPrefs, useAgent } from '@/app/lib/llm/agentState'
import { loadReplaced } from '@/app/lib/llm/replaced'
import { versions } from '@/app/lib/llm/versions'
import { TAB_CHANNEL } from '@/app/lib/companion/channel'
import { useCompanion } from '@/app/lib/companion/client'
import { MCPB_URL } from '@/app/lib/companion/latest'
import { ConnectHelp } from '@/app/components/Companion'

/** The agent's questions to the user: access for a client, and confirmations (replacing the model, a long run). */
export function AgentQuestions() {
  const ask = useAgent((s) => s.ask)
  // A browser with WebMCP gets the tools too (loaded only there).
  useEffect(() => {
    if ('modelContext' in document || 'modelContext' in navigator) void import('@/app/lib/llm/webmcp').then((m) => m.registerWebMcp())
    void loadReplaced()
  }, [])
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

const restore = () => void import('@/app/lib/llm/storeHost').then((h) => h.restoreReplaced(true))

/** Status bar: the agents connected through the companion, what they did, the user's choices about them, a pause switch and Restore
 * for a project an agent replaced. Greyed out while no agent is connected, with how to connect one. */
export function AgentStatus() {
  const { clients, paused, busy, log, allowed, askClients, askBefore, replaced } = useAgent()
  useCompanion((s) => s.info) // the versions line follows the companion
  const paired = useCompanion((s) => s.status === 'paired'), connected = clients.length > 0, dev = TAB_CHANNEL === 'dev'
  const v = versions()
  const dot = paused ? 'bg-amber-500' : busy ? 'bg-sky-500 animate-pulse' : 'bg-emerald-500'
  return (
    <Popover>
      <PopoverTrigger render={<button className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent ${connected || paused || busy ? '' : 'opacity-50'}`} aria-label="Agent access" title={connected ? `Agent: ${clients.join(', ')}` : 'Agent: not connected. Click to connect'} />}>
        <Bot className="size-3.5" />{(connected || paused || busy) && <span className={`size-1.5 rounded-full ${dot}`} />}
        <span>{paused ? 'Agent paused' : busy ? `Agent: ${busy.tool}` : 'Agent'}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="max-h-[70vh] w-96 space-y-2 overflow-auto text-xs">
        <div className="flex items-center gap-2">
          <p className="flex-1 font-medium">{clients.length ? `Connected: ${clients.join(', ')}` : 'No agent connected'}</p>
          {(connected || paused) && <Button size="sm" variant="outline" onClick={() => useAgent.setState({ paused: !paused })}>{paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}{paused ? 'Resume' : 'Pause'}</Button>}
        </div>
        <p className="text-muted-foreground">Agents work on this project through pysees-mcp.</p>
        {!paired && <ConnectHelp />}
        {paired && !connected && (
          <div className="space-y-1 text-muted-foreground">
            <p>pysees-mcp is paired with this tab; no AI client is using it yet. Start one that is set up with PySees: it connects by itself. To set one up:</p>
            {dev ? <p>Claude Code: run <code className="text-foreground">npm run mcp:register</code> once in the PySees checkout, then start a new session.</p> : <>
              <p>Claude Desktop: <a className="underline" href={MCPB_URL}>download pysees.mcpb</a> and open it.</p>
              <p>Claude Code and others: <a className="underline" href="/docs/getting-started/connect-an-ai#claude-code-and-other-clients" target="_blank" rel="noreferrer">register pysees-mcp</a>.</p>
            </>}
          </div>
        )}
        {replaced.length > 0 && (
          <div className="flex items-center gap-2 border p-2">
            <p className="flex-1">An agent's {replaced[replaced.length - 1]} replaced the open project{replaced.length > 1 ? ` (${replaced.length} kept)` : ''}.</p>
            <Button size="sm" variant="outline" onClick={restore}><RotateCcw className="size-3.5" />Restore</Button>
          </div>
        )}
        {TAB_CHANNEL === 'release' && (
          <div className="space-y-1">
            {Object.entries(allowed).map(([c, ok]) => (
              <div key={c} className="flex items-center gap-2">
                <span className="flex-1 truncate">{c}: {ok ? 'allowed' : 'declined'}</span>
                <Button size="sm" variant="ghost" onClick={() => setAgentPrefs({ allowed: { ...allowed, [c]: !ok } })}>{ok ? 'Revoke' : 'Allow'}</Button>
              </div>
            ))}
            <Label className="flex items-center gap-2 text-xs font-normal"><Checkbox checked={askClients} onCheckedChange={(c) => setAgentPrefs({ askClients: Boolean(c) })} />Ask me before each new AI client</Label>
            <Label className="flex items-center gap-2 text-xs font-normal"><Checkbox checked={askBefore} onCheckedChange={(c) => setAgentPrefs({ askBefore: Boolean(c) })} />Ask me before an agent replaces the open model or starts a long run</Label>
          </div>
        )}
        <p className="break-all text-muted-foreground">{Object.entries(v.versions).map(([k, x]) => `${k} ${x}`).join(' · ')}</p>
        {v.warnings.map((w) => <p key={w} className="text-amber-600">{w}</p>)}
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
