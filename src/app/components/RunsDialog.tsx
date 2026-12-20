import { useEffect, useState } from 'react'
import { FolderOpen, FileInput, Trash2, Square, FolderSearch } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { useAppStore } from '@/app/store/useAppStore'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { inputHash, runInfoFor } from '@/app/lib/resultsStore/runInfo'
import { RUN_PROJECT } from '@/app/lib/resultsStore/opfs'
import { deleteRun, getRunLayout, listRuns, openFolder, queryModal, runText } from '@/app/lib/resultsStorage/resultsStorageClient'
import { companion, nativeId, useCompanion } from '@/app/lib/companion/client'
import type { NativeRun } from '@/app/lib/companion/protocol'
import { readImportFiles } from '@/app/lib/project/open'
import { nextCarapaceRunId } from '@/app/lib/carapace/carapaceWorkerClient'
import type { RunMetadata } from '@/app/types/resultsStorage'

/** Asks for a folder; resolves with its files (read lazily by `File.slice`), or null when dismissed. */
function pickFolder(): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.setAttribute('webkitdirectory', '')
    input.addEventListener('change', () => resolve(input.files?.length ? [...input.files] : null), { once: true })
    input.addEventListener('cancel', () => resolve(null), { once: true })
    input.click()
  })
}

/** The current model compiled, its input hash and its run info (for a folder without its own `pysees.json`). */
async function currentModel(runId: string) {
  const { model, analysisHistory } = useAppStore.getState()
  const compiled = compileInputV1(model, analysisHistory)
  if (!compiled.input) return null
  const hash = await inputHash(compiled.input)
  return { hash, info: runInfoFor(runId, { ...compiled, input: compiled.input }, hash) }
}

const bytes = (n: number) => (n > 1 << 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : `${(n / 2 ** 20).toFixed(0)} MB`)

/** A row of the list: a browser run (OPFS or an opened folder) or a native run (the companion's). */
interface Row { id: string; engine: 'browser' | 'native'; startedAt: number; label?: string; status: string; steps: number | null; size?: number; hash: string; hasProject: boolean; native?: NativeRun; meta?: RunMetadata }
const browserRow = (r: RunMetadata): Row => ({ id: r.runId, engine: 'browser', startedAt: r.startedAt, label: r.label, status: r.status, steps: r.sampleCount, hash: r.modelHash, hasProject: !!r.hasProject, meta: r })
const nativeRow = (r: NativeRun): Row => ({ id: nativeId(r.runId), engine: 'native', startedAt: r.startedAt, label: r.label, status: r.status, steps: null, size: r.storeBytes, hash: r.inputHash, hasProject: r.hasProject, native: r })

/** Results › Runs: the runs kept in this browser (and folders opened this session), to show, reopen with their project, or delete. */
export function RunsDialog() {
  const open = useAppStore((s) => s.runsDialogOpen)
  const setOpen = useAppStore((s) => s.setRunsDialogOpen)
  const shown = useAppStore((s) => s.resultsView.runId)
  const followed = useAppStore((s) => (s.carapaceRun.status === 'running' ? s.carapaceRun.runId : null))
  const [runs, setRuns] = useState<RunMetadata[] | null>(null)
  const nativeRuns = useCompanion((s) => s.runs)
  const paired = useCompanion((s) => s.status === 'paired')
  const [hash, setHash] = useState<string | null>(null)
  const [usage, setUsage] = useState<StorageEstimate | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = () => {
    listRuns().then((r) => { setError(null); setRuns(r.runs) }).catch((e) => setError(String(e)))
    navigator.storage?.estimate?.().then(setUsage).catch(() => {})
  }
  useEffect(() => {
    if (!open) return
    load()
    if (useCompanion.getState().status === 'paired') void companion.refresh().catch(() => {})
    currentModel('current').then((m) => setHash(m?.hash ?? null)).catch(() => setHash(null))
  }, [open])

  /** What showing a run needs: its sample and modal stage counts (a native run's are read from its store). */
  const counts = async (row: Row) => {
    if (row.meta) return { runId: row.id, sampleCount: row.meta.sampleCount, modalStageCount: row.meta.modalStageCount }
    const { run } = await getRunLayout(row.id)
    return { runId: row.id, sampleCount: run?.sampleCount ?? 0, modalStageCount: (await queryModal(row.id)).stages.length }
  }
  const attempt = (f: () => Promise<void>) => () => { f().catch((e) => setError(e instanceof Error ? e.message : String(e))) }
  const show = async (row: Row) => { useAppStore.getState().showRun(await counts(row)); setOpen(false) }
  const openWithProject = async (row: Row) => {
    const { text } = await runText(row.id, RUN_PROJECT)
    if (!text) { setError('This run has no stored project.'); return }
    const read = await readImportFiles([new File([text], `${row.label ?? 'run'}.py`, { type: 'text/x-python' })])
    if ('error' in read) { setError(read.error); return }
    useAppStore.getState().setPendingRun(await counts(row))
    useAppStore.getState().setImportPreview(read)
    setOpen(false)
  }
  const remove = async (row: Row) => {
    if (row.native) await companion.remove(row.native.runId); else await deleteRun(row.id)
    if (row.id === shown) useAppStore.getState().clearResults()
    load()
  }
  const rows = [...(runs ?? []).map(browserRow), ...nativeRuns.map(nativeRow)].sort((a, b) => b.startedAt - a.startedAt)
  const openResultsFolder = async () => {
    const files = await pickFolder()
    if (!files) return
    try {
      const runId = nextCarapaceRunId()
      const current = await currentModel(runId)
      const { run } = await openFolder(runId, files, current?.info ?? null)
      setRuns((r) => [run, ...(r ?? [])])
      await show(browserRow(run))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Runs</DialogTitle>
          <DialogDescription>
            Results kept in this browser (the last 5 runs){paired ? ' and native runs in the companion\'s folder' : ''}, newest first. A run made from the current model shows directly; another opens with the project it was made from.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-auto border text-xs">
          <table className="w-full">
            <thead className="bg-muted sticky top-0 text-left">
              <tr><th className="px-2 py-1">Started</th><th className="px-2 py-1">Where</th><th className="px-2 py-1">Status</th><th className="px-2 py-1 text-right">Steps / size</th><th className="px-2 py-1">Model</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const current = hash !== null && row.hash === hash
                const going = row.status === 'running' || row.status === 'queued'
                const readable = row.status !== 'queued' && row.status !== 'failed' || row.engine === 'browser'
                return (
                  <tr key={row.id} className={`border-t ${row.id === shown ? 'bg-accent' : ''}`}>
                    <td className="px-2 py-1 tabular-nums">{new Date(row.startedAt).toLocaleString()}{row.label ? ` · ${row.label}` : ''}</td>
                    <td className="px-2 py-1">{row.engine === 'native' ? `native${row.native ? `, ${row.native.threads || 'all'} thr.` : ''}` : 'browser'}</td>
                    <td className="px-2 py-1" title={row.native?.error}>{row.status}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{row.steps ?? (row.size !== undefined ? bytes(row.size) : '')}</td>
                    <td className="px-2 py-1">{current ? 'current' : 'other'}</td>
                    <td className="px-2 py-1 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" disabled={!current || !readable || row.id === shown} onClick={attempt(() => show(row))}>Show</Button>
                      <Button size="sm" variant="ghost" disabled={!row.hasProject || !readable} onClick={attempt(() => openWithProject(row))} title="Open the project this run was made from, then show the run"><FileInput className="size-3.5" />Open project</Button>
                      {row.native && going && current && row.id !== followed && <Button size="sm" variant="ghost" onClick={() => { useAppStore.getState().followNativeRun(row.native!.runId); setOpen(false) }} title="Follow its progress here, then show its results">Follow</Button>}
                      {row.native && going && <Button size="icon-sm" variant="ghost" onClick={attempt(() => companion.cancel(row.native!.runId).then(() => {}))} title="Cancel this run"><Square className="size-3.5" /></Button>}
                      {row.native && <Button size="icon-sm" variant="ghost" onClick={attempt(() => companion.reveal(row.native!.runId).then(() => {}))} title={`Show the folder: ${row.native.dir}`}><FolderSearch className="size-3.5" /></Button>}
                      <Button size="icon-sm" variant="ghost" disabled={going} onClick={attempt(() => remove(row))} title={row.native ? 'Delete this run folder' : 'Delete this run'}><Trash2 className="size-3.5" /></Button>
                    </td>
                  </tr>
                )
              })}
              {runs && !rows.length && <tr><td colSpan={6} className="text-muted-foreground px-2 py-3 text-center">No stored runs.</td></tr>}
            </tbody>
          </table>
        </div>
        {error && <p className="text-destructive text-xs">{error}</p>}
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs">{usage?.usage !== undefined && usage.quota ? `Browser storage: ${bytes(usage.usage)} of ${bytes(usage.quota)}` : ''}</span>
          <Button size="sm" variant="outline" onClick={() => void openResultsFolder()} title="A results store from carapace run --store, read in place (this session only)"><FolderOpen className="size-3.5" />Open results folder…</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
