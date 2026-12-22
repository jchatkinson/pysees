import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { useAppStore } from '@/app/store/useAppStore'
import { resultsSize } from '@/app/lib/carapace/resultsSize'
import { formatBytes, storeEstimate } from '@/app/lib/carapace/runOptions'
import { companion, useCompanion } from '@/app/lib/companion/client'

const PRECISIONS = [{ value: 'f32', label: 'f32: half the size' }, { value: 'f64', label: 'f64: full precision at every step' }]
const DIAGNOSTICS = [{ value: 'normal', label: 'Normal: no extra cost' }, { value: 'high', label: 'High: names trouble spots, about 10% slower' }]

/** Results › Options: precision, the time-history recording interval, native threads and the diagnostics level (saved with the project), with the size of
 * the results against browser storage and the companion's disk; runs from here with a label. */
export function RunOptionsDialog() {
  const open = useAppStore((s) => s.runOptionsOpen)
  const setOpen = useAppStore((s) => s.setRunOptionsOpen)
  const options = useAppStore((s) => s.runOptions)
  const setOptions = useAppStore((s) => s.setRunOptions)
  const model = useAppStore((s) => s.model)
  const history = useAppStore((s) => s.analysisHistory)
  const nativeReady = useAppStore((s) => s.nativeReady)
  const info = useCompanion((s) => s.info)
  const [label, setLabel] = useState('')
  const [quota, setQuota] = useState<number | null>(null)
  const [disk, setDisk] = useState<number | null>(null)

  // Counted once the dialog has painted: a large model that was never meshed takes a while.
  const [counted, setCounted] = useState<{ model: typeof model; history: typeof history; size: ReturnType<typeof resultsSize> } | null>(null)
  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => setCounted({ model, history, size: resultsSize(model, history) }), 50)
    return () => clearTimeout(t)
  }, [open, model, history])
  const size = counted && counted.model === model && counted.history === history ? counted.size : null
  const estimate = size?.plan.length ? storeEstimate(size.plan, size.width, options) : null
  const hasTransient = !!size?.plan.some((s) => s.kind === 'transient')
  const canRun = size ? size.plan.length > 0 : history.commands.slice(0, history.cursor + 1).some((c) => !c.disabled)

  useEffect(() => {
    if (!open) return
    navigator.storage?.estimate?.().then((e) => setQuota(e.quota !== undefined && e.usage !== undefined ? e.quota - e.usage : null)).catch(() => setQuota(null))
    if (nativeReady) companion.disk().then((d) => setDisk(d.free)).catch(() => setDisk(null))
  }, [open, nativeReady])

  const run = (native: boolean) => {
    setOpen(false)
    const s = useAppStore.getState()
    if (native) void s.runNative({ label: label.trim() || undefined }); else void s.runCarapace()
  }
  const fits = (free: number | null) => (estimate && free !== null ? (estimate.bytes < free * 0.8 ? 'fits' : 'too big') : null)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Run options</DialogTitle>
          <DialogDescription>Saved with the project. Extremes, case changes and combinations see every step whatever is kept.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[10rem_1fr] items-center gap-x-3 gap-y-2 text-xs">
          <Label htmlFor="run-precision">Precision</Label>
          <Select items={PRECISIONS} value={options.precision} onValueChange={(v) => setOptions({ precision: v as 'f32' | 'f64' })}>
            <SelectTrigger id="run-precision" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>{PRECISIONS.map((x) => <SelectItem key={x.value} value={x.value} className="pr-8">{x.label}</SelectItem>)}</SelectContent>
          </Select>
          <Label htmlFor="run-every">Keep every n-th step</Label>
          <div className="flex items-center gap-2">
            <Input id="run-every" type="number" min={1} className="h-7 w-24 text-xs" value={options.transientEvery} disabled={!hasTransient}
              onChange={(e) => { const n = Math.floor(Number(e.target.value)); if (n >= 1) setOptions({ transientEvery: n }) }} />
            <span className="text-muted-foreground">{hasTransient ? 'of time-history stages' : size ? 'no time-history stage' : ''}</span>
          </div>
          <Label htmlFor="run-diagnostics">Convergence diagnostics</Label>
          <Select items={DIAGNOSTICS} value={options.diagnostics} onValueChange={(v) => setOptions({ diagnostics: v as 'normal' | 'high' })}>
            <SelectTrigger id="run-diagnostics" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>{DIAGNOSTICS.map((x) => <SelectItem key={x.value} value={x.value} className="pr-8">{x.label}</SelectItem>)}</SelectContent>
          </Select>
          <Label htmlFor="run-threads">Threads (native run)</Label>
          <div className="flex items-center gap-2">
            <Input id="run-threads" type="number" min={0} className="h-7 w-24 text-xs" value={options.threads}
              onChange={(e) => { const n = Math.floor(Number(e.target.value)); if (n >= 0) setOptions({ threads: n }) }} />
            <span className="text-muted-foreground">0 = all{info ? ` ${info.cores}` : ''} cores</span>
          </div>
          <Label htmlFor="run-label">Label (native run)</Label>
          <Input id="run-label" className="h-7 text-xs" value={label} placeholder="e.g. record 3, 2% damping" onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
          <span>Results size</span>
          <span>{estimate ? `≈ ${formatBytes(estimate.bytes)} (${estimate.samples.toLocaleString()} steps kept × ${size!.width.toLocaleString()} values)` : size ? 'Nothing to run: no analysis is enabled' : 'Estimating…'}</span>
          {quota !== null && <><span>Browser storage free</span><span className={fits(quota) === 'too big' ? 'text-destructive' : ''}>{formatBytes(quota)}{fits(quota) === 'too big' ? ': too small for a browser run' : ''}</span></>}
          {nativeReady && disk !== null && <><span>Disk free (native run)</span><span className={fits(disk) === 'too big' ? 'text-destructive' : ''}>{formatBytes(disk)}{fits(disk) === 'too big' ? ': too small for a native run' : ''}</span></>}
        </div>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={!canRun} onClick={() => run(false)}>Run in the browser</Button>
          <Button size="sm" disabled={!canRun || !nativeReady} title={nativeReady ? undefined : 'Connect the PySees companion to run natively: click Native in the status bar'} onClick={() => run(true)}>Run natively</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
