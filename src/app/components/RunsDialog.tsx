import { useEffect, useState } from 'react'
import { FolderOpen, FileInput, Trash2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { useAppStore } from '@/app/store/useAppStore'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { inputHash, runInfoFor } from '@/app/lib/resultsStore/runInfo'
import { readText, RUN_PROJECT, runDir } from '@/app/lib/resultsStore/opfs'
import { deleteRun, listRuns, openFolder } from '@/app/lib/resultsStorage/resultsStorageClient'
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

/** Results › Runs: the runs kept in this browser (and folders opened this session), to show, reopen with their project, or delete. */
export function RunsDialog() {
  const open = useAppStore((s) => s.runsDialogOpen)
  const setOpen = useAppStore((s) => s.setRunsDialogOpen)
  const shown = useAppStore((s) => s.resultsView.runId)
  const [runs, setRuns] = useState<RunMetadata[] | null>(null)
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
    currentModel('current').then((m) => setHash(m?.hash ?? null)).catch(() => setHash(null))
  }, [open])

  const show = (run: RunMetadata) => { useAppStore.getState().showRun(run); setOpen(false) }
  const openWithProject = async (run: RunMetadata) => {
    const text = await readText(await runDir(run.runId), RUN_PROJECT)
    if (!text) { setError('This run has no stored project.'); return }
    const read = await readImportFiles([new File([text], `${run.label ?? 'run'}.py`, { type: 'text/x-python' })])
    if ('error' in read) { setError(read.error); return }
    useAppStore.getState().setPendingRun(run)
    useAppStore.getState().setImportPreview(read)
    setOpen(false)
  }
  const remove = async (run: RunMetadata) => {
    await deleteRun(run.runId)
    if (run.runId === shown) useAppStore.getState().clearResults()
    load()
  }
  const openResultsFolder = async () => {
    const files = await pickFolder()
    if (!files) return
    try {
      const runId = nextCarapaceRunId()
      const current = await currentModel(runId)
      const { run } = await openFolder(runId, files, current?.info ?? null)
      setRuns((r) => [run, ...(r ?? [])])
      show(run)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Runs</DialogTitle>
          <DialogDescription>
            Results kept in this browser, newest first (the last 5 runs). A run made from the current model opens directly; another opens with the project it was made from.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-auto border text-xs">
          <table className="w-full">
            <thead className="bg-muted sticky top-0 text-left">
              <tr><th className="px-2 py-1">Started</th><th className="px-2 py-1">Status</th><th className="px-2 py-1 text-right">Steps</th><th className="px-2 py-1">Model</th><th /></tr>
            </thead>
            <tbody>
              {runs?.map((run) => {
                const current = hash !== null && run.modelHash === hash
                return (
                  <tr key={run.runId} className={`border-t ${run.runId === shown ? 'bg-accent' : ''}`}>
                    <td className="px-2 py-1 tabular-nums">{new Date(run.startedAt).toLocaleString()}{run.label ? ` · ${run.label}` : ''}</td>
                    <td className="px-2 py-1">{run.status}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{run.sampleCount}</td>
                    <td className="px-2 py-1">{current ? 'current' : 'other'}</td>
                    <td className="px-2 py-1 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" disabled={!current || run.runId === shown} onClick={() => show(run)}>Show</Button>
                      <Button size="sm" variant="ghost" disabled={!run.hasProject} onClick={() => void openWithProject(run)} title="Open the project this run was made from, then show the run"><FileInput className="size-3.5" />Open project</Button>
                      <Button size="icon-sm" variant="ghost" onClick={() => void remove(run)} title="Delete this run"><Trash2 className="size-3.5" /></Button>
                    </td>
                  </tr>
                )
              })}
              {runs && !runs.length && <tr><td colSpan={5} className="text-muted-foreground px-2 py-3 text-center">No stored runs.</td></tr>}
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
