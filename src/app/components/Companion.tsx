import { useEffect, useState } from 'react'
import { Cpu, Plug, Unplug } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/app/components/ui/alert-dialog'
import { Button } from '@/app/components/ui/button'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover'
import { useAppStore } from '@/app/store/useAppStore'
import { acceptPairing, declinePairing, disconnect, engineMismatch, forget, pairFromLink, reconnect, startCompanionClient, useCompanion } from '@/app/lib/companion/client'
import { TAB_CHANNEL } from '@/app/lib/companion/channel'
import { setAgentPrefs, useAgent } from '@/app/lib/llm/agentState'
import { INSTALL_PS1, INSTALL_SH, MCPB_URL, START_PS1, START_SH, updateNotice } from '@/app/lib/companion/latest'

/** Asks once before pairing with the companion a `#pair=` link pointed at (which also lets the AI clients connected to it work, unless
 * the user asks to be asked per client), and connects to a paired one on load. The dev Studio pairs without asking. */
export function CompanionPairing() {
  const offer = useCompanion((s) => s.pairOffer)
  const askClients = useAgent((s) => s.askClients)
  useEffect(() => {
    startCompanionClient()
    const mirror = (s: ReturnType<typeof useCompanion.getState>, p?: ReturnType<typeof useCompanion.getState>) => {
      useAppStore.setState({ nativeReady: s.status === 'paired' && !engineMismatch(s.info) })
      // A pairing refused or lost while its popover is closed (a link to the other channel's companion): the status line says so too.
      if (s.error && s.error !== p?.error && s.status === 'off') useAppStore.setState({ status: s.error })
    }
    mirror(useCompanion.getState())
    return useCompanion.subscribe(mirror)
  }, [])
  return (
    <AlertDialog open={offer !== null} onOpenChange={(o) => { if (!o) declinePairing() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Connect pysees-mcp?</AlertDialogTitle>
          <AlertDialogDescription>
            pysees-mcp on this computer (port {offer?.port}) asks to pair with this tab. Paired, it runs models natively, and AI clients
            connected to it (Claude and others) can read and change this project, run analyses and take screenshots. Every change can be
            undone, and Agent in the status bar pauses them or revokes a client. Allow only a pysees-mcp you started yourself.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Label className="flex items-center gap-2 text-xs font-normal"><Checkbox checked={askClients} onCheckedChange={(c) => setAgentPrefs({ askClients: Boolean(c) })} />Ask me before each new AI client</Label>
        <AlertDialogFooter>
          <AlertDialogCancel>Not now</AlertDialogCancel>
          <AlertDialogAction onClick={acceptPairing}>Allow</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const Cmd = ({ children }: { children: string }) => <code className="block border bg-muted/50 px-1.5 py-1 break-all text-foreground select-all">{children}</code>
const DocLink = ({ to, children }: { to: string; children: string }) => <a className="underline hover:text-foreground" href={to} target="_blank" rel="noreferrer">{children}</a>

/** How to get pysees-mcp connected from here, for the status bar's Native and Agent while it isn't: Reconnect when this browser has a
 * pairing, how to start pysees-mcp, and a box for its pairing link. */
export function ConnectHelp() {
  const { status, saved, error } = useCompanion()
  const [link, setLink] = useState(''), [bad, setBad] = useState(false)
  const dev = TAB_CHANNEL === 'dev', connecting = status === 'connecting'
  const pair = () => { const ok = pairFromLink(link); setBad(!ok); if (ok) setLink('') }
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground">
        {connecting ? 'Connecting…'
          : status === 'unreachable' ? `Paired with pysees-mcp on port ${saved}, but it isn't answering. The Studio keeps trying; start it if it isn't running.`
          : saved !== null ? `Disconnected from pysees-mcp on port ${saved}.` : 'No pysees-mcp paired with this browser.'}
      </p>
      {error && !connecting && <p className="text-amber-600">{error}</p>}
      {(saved !== null || dev) && <Button size="sm" disabled={connecting} onClick={reconnect}><Plug className="size-3.5" />{status === 'unreachable' ? 'Try now' : 'Reconnect'}</Button>}
      <div className="space-y-1 text-muted-foreground">
        <p className="font-medium text-foreground">Start pysees-mcp</p>
        {dev ? <><p>From the PySees checkout. This dev Studio then pairs by itself:</p><Cmd>npm run mcp:dev</Cmd></> : <>
          <p>An AI client set up with PySees, such as Claude Desktop with the extension, starts it. Or in a terminal:</p>
          <Cmd>{START_SH}</Cmd>
          <p>Windows PowerShell:</p>
          <Cmd>{START_PS1}</Cmd>
          <p>Not installed? <DocLink to="/docs/getting-started/connect-an-ai#installing">Install pysees-mcp</DocLink></p>
        </>}
      </div>
      {!dev && (
        <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); pair() }}>
          <Label className="text-xs" htmlFor="pairing-link">{saved === null ? 'Pair' : 'Or pair again'}</Label>
          <p className="text-muted-foreground">Open the pairing link pysees-mcp prints, or paste it here. An AI client can open it too: ask it to open PySees Studio.</p>
          <div className="flex gap-1">
            <Input id="pairing-link" className="h-7 text-xs" autoComplete="off" placeholder="https://pysees.app/studio#pair=…" value={link} onChange={(e) => { setLink(e.target.value); setBad(false) }} />
            <Button type="submit" size="sm" variant="outline" disabled={!link.trim()}>Pair</Button>
          </div>
          {bad && <p className="text-destructive">That isn't a pairing link: it ends in #pair= and a code.</p>}
        </form>
      )}
      {saved !== null && <Button size="sm" variant="ghost" onClick={forget}>Forget this pairing</Button>}
    </div>
  )
}

/** Status bar: the companion's state, with its engine and folder; greyed out while none is connected, with how to connect one. */
export function CompanionStatus() {
  const { status, info, port, error, runs, latest } = useCompanion()
  const paired = status === 'paired', mismatch = engineMismatch(info), update = updateNotice(info?.version, latest)
  const running = runs.filter((r) => r.status === 'running' || r.status === 'queued').length
  return (
    <Popover>
      <PopoverTrigger render={<button className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent ${paired ? '' : 'opacity-50'}`} aria-label="Native runs companion" title={paired ? 'Native runs: connected' : 'Native runs: not connected. Click to connect'} />}>
        <Cpu className="size-3.5" />{paired && <span className={`size-1.5 rounded-full ${mismatch || update ? 'bg-amber-500' : 'bg-emerald-500'}`} />}
        <span>Native{running ? ` · ${running} running` : ''}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="max-h-[70vh] w-80 space-y-2 overflow-auto text-xs">
        {!paired ? <>
          <p className="font-medium">Native runs: not connected</p>
          <p className="text-muted-foreground">pysees-mcp runs large models on this computer, outside the browser. <DocLink to="/docs/analysis/native-runs">About native runs</DocLink></p>
          <ConnectHelp />
        </> : <>
          <p className="font-medium">pysees-mcp {info?.version ?? ''} {port !== null ? `on port ${port}` : ''}</p>
          <p className="text-muted-foreground">Paired.{error ? ` ${error}` : ''}</p>
          {info?.carapace && <p className="text-muted-foreground break-all">Carapace {info.carapace.release ?? `development build ${info.carapace.commit?.slice(0, 7) ?? ''}${info.carapace.dirty ? ' (uncommitted changes)' : ''}`}: {info.carapace.path}</p>}
          {mismatch && <p className="text-amber-600">{mismatch} If you have updated it since pysees-mcp started, restart pysees-mcp.</p>}
          {update && (
            <div className="space-y-1 text-amber-600">
              <p>{update} Claude Desktop: <a className="underline" href={MCPB_URL}>download pysees.mcpb</a> and open it. Otherwise run:</p>
              <Cmd>{INSTALL_SH}</Cmd>
              <p>Windows PowerShell:</p>
              <Cmd>{INSTALL_PS1}</Cmd>
            </div>
          )}
          {info && <p className="text-muted-foreground break-all">Runs in {info.root} · {info.cores} cores · {info.maxRuns} run(s) at a time</p>}
          <Button size="sm" variant="outline" title="Stops native runs and agents in this browser until you reconnect here" onClick={disconnect}><Unplug className="size-3.5" />Disconnect</Button>
        </>}
      </PopoverContent>
    </Popover>
  )
}
