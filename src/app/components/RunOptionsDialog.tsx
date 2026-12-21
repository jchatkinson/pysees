import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { useAppStore } from '@/app/store/useAppStore'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { formatBytes, storeEstimate } from '@/app/lib/carapace/runOptions'
import { companion, useCompanion } from '@/app/lib/companion/client'

/** Results › Run options: precision, the time-history recording interval, native threads and the diagnostics level (saved with the project), with the size of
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

  const compiled = useMemo(() => (open ? compileInputV1(model, history) : null), [open, model, history])
  const estimate = compiled?.input ? storeEstimate(compiled.input, compiled.rowLayout.width, options) : null
  const hasTransient = !!compiled?.input?.sequence.stages.some((s) => s.kind === 'transient')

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
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Run options</DialogTitle>
          <DialogDescription>Saved with the project. Extremes, case changes and combinations see every step whatever is kept.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[10rem_1fr] items-center gap-x-3 gap-y-2 text-xs">
          <Label>Precision</Label>
          <Select value={options.precision} onValueChange={(v) => setOptions({ precision: v as 'f32' | 'f64' })}>
            <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="f32">f32 (half the size)</SelectItem>
              <SelectItem value="f64">f64 (full precision at every step)</SelectItem>
            </SelectContent>
          </Select>
          <Label htmlFor="run-every">Keep every n-th step</Label>
          <div className="flex items-center gap-2">
            <Input id="run-every" type="number" min={1} className="h-7 w-20 text-xs" value={options.transientEvery} disabled={!hasTransient}
              onChange={(e) => { const n = Math.floor(Number(e.target.value)); if (n >= 1) setOptions({ transientEvery: n }) }} />
            <span className="text-muted-foreground">{hasTransient ? 'of time-history stages' : 'no time-history stage'}</span>
          </div>
          <Label htmlFor="run-threads">Native threads</Label>
          <div className="flex items-center gap-2">
            <Input id="run-threads" type="number" min={0} className="h-7 w-20 text-xs" value={options.threads}
              onChange={(e) => { const n = Math.floor(Number(e.target.value)); if (n >= 0) setOptions({ threads: n }) }} />
            <span className="text-muted-foreground">0 = all{info ? ` ${info.cores}` : ''} cores</span>
          </div>
          <Label>Convergence diagnostics</Label>
          <Select value={options.diagnostics} onValueChange={(v) => setOptions({ diagnostics: v as 'normal' | 'high' })}>
            <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="normal">Normal (free)</SelectItem>
              <SelectItem value="high">High (hot spots, blame, events; about 10% slower)</SelectItem>
            </SelectContent>
          </Select>
          <Label htmlFor="run-label">Label (native run)</Label>
          <Input id="run-label" className="h-7 text-xs" value={label} placeholder="e.g. record 3, 2% damping" onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div className="text-muted-foreground space-y-0.5 text-xs">
          {estimate ? <p>Results ≈ {formatBytes(estimate.bytes)} ({estimate.samples.toLocaleString()} steps kept × {compiled!.rowLayout.width.toLocaleString()} values)</p> : <p>The model does not compile: see the Analysis panel.</p>}
          {quota !== null && <p className={fits(quota) === 'too big' ? 'text-destructive' : ''}>Browser storage free: {formatBytes(quota)}{fits(quota) === 'too big' ? ' — too small for a browser run' : ''}</p>}
          {nativeReady && disk !== null && <p className={fits(disk) === 'too big' ? 'text-destructive' : ''}>Disk free for native runs: {formatBytes(disk)}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={!estimate} onClick={() => run(false)}>Run in the browser</Button>
          <Button size="sm" disabled={!estimate || !nativeReady} title={nativeReady ? undefined : 'Pair the pysees-mcp companion to run natively'} onClick={() => run(true)}>Run natively</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
