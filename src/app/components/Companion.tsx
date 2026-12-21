import { useEffect, useState, type ReactNode } from 'react'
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

const Steps = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="space-y-1 border p-2 text-muted-foreground"><p className="font-medium text-foreground">{title}</p>{children}</div>
)

const ClaudeDesktopSteps = () => (
  <Steps title="With Claude Desktop">
    <p>1. <a className="underline hover:text-foreground" href={MCPB_URL}>Download the PySees extension</a> and open the file: Claude Desktop installs it, companion and engine included.</p>
    <p>2. Keep Claude Desktop open: it runs the companion.</p>
    <p>3. The first time, ask Claude to <span className="text-foreground">open PySees Studio</span>, and allow the pairing in the tab that opens.</p>
  </Steps>
)

/** A companion run by hand: all native runs need. */
const TerminalSteps = () => {
  const [windows, setWindows] = useState(() => /windows/i.test(navigator.userAgent))
  return (
    <Steps title="Without AI">
      <p>1. Install or update it, in {windows ? 'PowerShell' : 'a terminal'} (<button className="underline hover:text-foreground" onClick={() => setWindows(!windows)}>{windows ? 'macOS or Linux' : 'Windows'}?</button>):</p>
      <Cmd>{windows ? INSTALL_PS1 : INSTALL_SH}</Cmd>
      <p>2. Start it, and leave it running:</p>
      <Cmd>{windows ? START_PS1 : START_SH}</Cmd>
      <p>3. The first time, open the pairing link it prints and allow the pairing.</p>
    </Steps>
  )
}

/** For an AI client besides Claude Desktop: the client starts the companion once it is registered. */
const OtherClientSteps = () => (
  <Steps title="With Claude Code or another AI client">
    <p><DocLink to="/docs/getting-started/connect-an-ai#claude-code-and-other-clients">Install the companion and register it</DocLink> with the client, which then starts it. The first time, ask it to open PySees Studio.</p>
  </Steps>
)

/** The ways to set the companion up, for native runs or for an AI agent. The dev Studio pairs only with a companion run from the source,
 * so it shows that instead, with a look at what users of the released Studio see. */
export function SetupSteps({ use }: { use: 'native' | 'agent' }) {
  const [asUser, setAsUser] = useState(false)
  const steps = use === 'native' ? <><ClaudeDesktopSteps /><TerminalSteps /></> : <><ClaudeDesktopSteps /><OtherClientSteps /></>
  if (TAB_CHANNEL !== 'dev') return steps
  return (
    <>
      <Steps title="Development Studio only">
        {use === 'native'
          ? <><p>Run the companion from the PySees checkout; this tab pairs with it by itself:</p><Cmd>npm run mcp:dev</Cmd></>
          : <><p>Register the development companion with Claude Code once, from the PySees checkout, then start a new session there:</p><Cmd>npm run mcp:register</Cmd></>}
        <button className="underline hover:text-foreground" onClick={() => setAsUser(!asUser)}>{asUser ? 'Hide' : 'Show'} what users of pysees.app see</button>
      </Steps>
      {asUser && steps}
    </>
  )
}

/** Connecting the companion from here, for the status bar's Native and Agent while it isn't connected: Reconnect when this browser has a
 * pairing, how to set the companion up, and a box for its pairing link. */
export function ConnectHelp({ use }: { use: 'native' | 'agent' }) {
  const { status, saved, error } = useCompanion()
  const [link, setLink] = useState(''), [bad, setBad] = useState(false)
  const dev = TAB_CHANNEL === 'dev', connecting = status === 'connecting'
  const pair = () => { const ok = pairFromLink(link); setBad(!ok); if (ok) setLink('') }
  return (
    <div className="space-y-2">
      {(connecting || saved !== null) && (
        <p className="text-muted-foreground">
          {connecting ? 'Connecting…' : status === 'unreachable' ? "This browser is paired, but the companion isn't running. Start it, and the Studio reconnects by itself." : 'Disconnected. The pairing is saved.'}
        </p>
      )}
      {error && !connecting && <p className="text-amber-600">{error}</p>}
      {(saved !== null || dev) && <Button size="sm" disabled={connecting} onClick={reconnect}><Plug className="size-3.5" />{status === 'unreachable' ? 'Try now' : 'Reconnect'}</Button>}
      <SetupSteps use={use} />
      {!dev && (
        <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); pair() }}>
          <Label className="text-xs" htmlFor={`pairing-link-${use}`}>Have a pairing link?</Label>
          <div className="flex gap-1">
            <Input id={`pairing-link-${use}`} className="h-7 text-xs" autoComplete="off" placeholder="https://pysees.app/studio#pair=…" value={link} onChange={(e) => { setLink(e.target.value); setBad(false) }} />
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
          <p className="text-muted-foreground">Large models can run on this computer instead of in the browser, through the PySees companion (pysees-mcp). No AI is needed. <DocLink to="/docs/analysis/native-runs">About native runs</DocLink></p>
          <ConnectHelp use="native" />
        </> : <>
          <p className="font-medium">PySees companion (pysees-mcp) {info?.version ?? ''} {port !== null ? `on port ${port}` : ''}</p>
          <p className="text-muted-foreground">Paired.{error ? ` ${error}` : ''}</p>
          {info?.carapace && <p className="text-muted-foreground break-all">Carapace {info.carapace.release ?? `development build ${info.carapace.commit?.slice(0, 7) ?? ''}${info.carapace.dirty ? ' (uncommitted changes)' : ''}`}: {info.carapace.path}</p>}
          {mismatch && <p className="text-amber-600">{mismatch} If you have updated it since pysees-mcp started, restart the companion.</p>}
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
