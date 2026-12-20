import { useEffect } from 'react'
import { Cpu, Unplug } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/app/components/ui/alert-dialog'
import { Button } from '@/app/components/ui/button'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Label } from '@/app/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover'
import { useAppStore } from '@/app/store/useAppStore'
import { acceptPairing, declinePairing, engineMismatch, forget, startCompanionClient, useCompanion } from '@/app/lib/companion/client'
import { setAgentPrefs, useAgent } from '@/app/lib/llm/agentState'
import { INSTALL_PS1, INSTALL_SH, MCPB_URL, updateNotice } from '@/app/lib/companion/latest'

/** Asks once before pairing with the companion a `#pair=` link pointed at (which also lets the AI clients connected to it work, unless
 * the user asks to be asked per client), and connects to a paired one on load. The dev Studio pairs without asking. */
export function CompanionPairing() {
  const offer = useCompanion((s) => s.pairOffer)
  const askClients = useAgent((s) => s.askClients)
  useEffect(() => {
    startCompanionClient()
    const mirror = (s: ReturnType<typeof useCompanion.getState>, p?: ReturnType<typeof useCompanion.getState>) => {
      useAppStore.setState({ nativeReady: s.status === 'paired' && !engineMismatch(s.info) })
      // A pairing refused while unpaired (a link to the other channel's companion) has no status-bar item to show it: the status line does.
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

/** Status bar: the companion's state, with its engine, folder and a way to forget it. Hidden until one was paired. */
export function CompanionStatus() {
  const { status, info, port, error, runs, latest } = useCompanion()
  if (status === 'off') return null
  const mismatch = engineMismatch(info), update = updateNotice(info?.version, latest)
  const running = runs.filter((r) => r.status === 'running' || r.status === 'queued').length
  const dot = status === 'paired' ? (mismatch || update ? 'bg-amber-500' : 'bg-emerald-500') : status === 'connecting' ? 'bg-muted-foreground' : 'bg-destructive'
  return (
    <Popover>
      <PopoverTrigger render={<button className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent" aria-label="Native runs companion" />}>
        <Cpu className="size-3.5" /><span className={`size-1.5 rounded-full ${dot}`} />
        <span>Native{running ? ` · ${running} running` : ''}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-80 space-y-2 text-xs">
        <p className="font-medium">pysees-mcp {info?.version ?? ''} {port !== null ? `on port ${port}` : ''}</p>
        <p className="text-muted-foreground">
          {status === 'paired' ? 'Paired.' : status === 'connecting' ? 'Connecting…' : 'Not reachable: start it again (the Studio reconnects on its own).'}
          {error ? ` ${error}` : ''}
        </p>
        {info?.carapace && <p className="text-muted-foreground break-all">Carapace {info.carapace.release ?? `development build ${info.carapace.commit?.slice(0, 7) ?? ''}${info.carapace.dirty ? ' (uncommitted changes)' : ''}`}: {info.carapace.path}</p>}
        {mismatch && status === 'paired' && <p className="text-amber-600">{mismatch}</p>}
        {update && (
          <div className="space-y-1 text-amber-600">
            <p>{update} Claude Desktop: <a className="underline" href={MCPB_URL}>download pysees.mcpb</a> and open it. Otherwise run:</p>
            <code className="block break-all text-foreground">{INSTALL_SH}</code>
            <p>Windows PowerShell: <code className="break-all text-foreground">{INSTALL_PS1}</code></p>
          </div>
        )}
        {info && <p className="text-muted-foreground break-all">Runs in {info.root} · {info.cores} cores · {info.maxRuns} run(s) at a time</p>}
        <Button size="sm" variant="outline" onClick={() => forget()}><Unplug className="size-3.5" />Forget this companion</Button>
      </PopoverContent>
    </Popover>
  )
}
