import { useEffect } from 'react'
import { Cpu, Unplug } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/app/components/ui/alert-dialog'
import { Button } from '@/app/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover'
import { useAppStore } from '@/app/store/useAppStore'
import { acceptPairing, declinePairing, engineMismatch, forget, startCompanionClient, useCompanion } from '@/app/lib/companion/client'

/** Asks before pairing with the companion a `#pair=` link pointed at, and connects to a paired one on load. */
export function CompanionPairing() {
  const offer = useCompanion((s) => s.pairOffer)
  useEffect(() => {
    startCompanionClient()
    const mirror = (s: ReturnType<typeof useCompanion.getState>) => useAppStore.setState({ nativeReady: s.status === 'paired' && !engineMismatch(s.info) })
    mirror(useCompanion.getState())
    return useCompanion.subscribe(mirror)
  }, [])
  return (
    <AlertDialog open={offer !== null} onOpenChange={(o) => { if (!o) declinePairing() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Allow the local companion?</AlertDialogTitle>
          <AlertDialogDescription>
            pysees-mcp on this computer (port {offer?.port}) asks to pair with this tab. Paired, the Studio sends it models to run natively
            and reads their results from the folders it writes. Allow only a companion you started yourself.
          </AlertDialogDescription>
        </AlertDialogHeader>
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
  const { status, info, port, error, runs } = useCompanion()
  if (status === 'off') return null
  const mismatch = engineMismatch(info)
  const running = runs.filter((r) => r.status === 'running' || r.status === 'queued').length
  const dot = status === 'paired' ? (mismatch ? 'bg-amber-500' : 'bg-emerald-500') : status === 'connecting' ? 'bg-muted-foreground' : 'bg-destructive'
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
        {info && <p className="text-muted-foreground break-all">Runs in {info.root} · {info.cores} cores · {info.maxRuns} run(s) at a time</p>}
        <Button size="sm" variant="outline" onClick={() => forget()}><Unplug className="size-3.5" />Forget this companion</Button>
      </PopoverContent>
    </Popover>
  )
}
