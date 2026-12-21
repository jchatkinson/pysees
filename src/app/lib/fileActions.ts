import { useAppStore } from '@/app/store/useAppStore'
import { readImportFiles } from '@/app/lib/project/open'
import { captureProject } from '@/app/lib/project/types'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'

/** The files File › Open and File › Import (and the start dialog's Load and Import) offer. */
export const OPEN_ACCEPT = '.py,.txt', IMPORT_ACCEPT = '.tcl,.py,.txt,.e2k'

/** Ask for a file (works from a click or a hotkey: both count as a user gesture). Resolves null when the picker is dismissed. */
export function pickFile(accept: string): Promise<File | null> {
  return pickFiles(accept, false).then((fs) => fs?.[0] ?? null)
}

/** Ask for one or (with `multiple`) several files. Resolves null when the picker is dismissed. */
export function pickFiles(accept: string, multiple = true): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.addEventListener('change', () => resolve(input.files?.length ? [...input.files] : null), { once: true })
    input.addEventListener('cancel', () => resolve(null), { once: true })
    input.click()
  })
}

export function downloadText(text: string, filename: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Open a saved project or import an OpenSees script, an ETABS model (.e2k) or a Perform-3D echo (ECHO.txt, with ECHO001.txt selected alongside): read it,
 * then show the preview dialog, which runs `project.open` / `project.init`.
 */
export async function openScriptFile(accept: string) {
  const files = await pickFiles(accept)
  if (!files) return
  const read = await readImportFiles(files)
  if ('error' in read) return window.alert(read.error)
  useAppStore.getState().setImportPreview(read)
}

/** File > Save: the project as an annotated OpenSeesPy script, with the display state it was saved with. */
export function saveProject() {
  const s = useAppStore.getState()
  const r = s.runOp('project.save', { display: captureProject(s).display, activeSavedPlotId: s.activeSavedPlotId })
  if (r.output === undefined) return
  const name = s.projectFileName
  downloadText(r.output, /\.py$/i.test(name) ? name : `${name.replace(/\.[^.]*$/, '')}.py`, 'text/x-python')
  s.setStatus(`Saved ${name}.`)
}

export function exportScriptFile(lang: 'py' | 'tcl') {
  const r = useAppStore.getState().runOp('project.export', { lang })
  if (r.output !== undefined) downloadText(r.output, `model.${lang}`, lang === 'py' ? 'text/x-python' : 'text/plain')
}

/** File › Export input: the compiled model as Carapace input, to run natively (`carapace run --store <folder> <file>`). The file is
 * exactly the text PySees hashes, so the store's input hash (the CLI hashes the file by default) matches the model. */
export async function exportCarapaceInput() {
  const s = useAppStore.getState()
  const { input } = compileInputV1(s.model, s.analysisHistory)
  if (!input) return s.setStatus('The model does not compile: see Analysis › diagnostics.')
  const name = `${s.projectFileName.replace(/\.[^.]*$/, '') || 'model'}.carapace.json`
  downloadText(JSON.stringify(input), name, 'application/json')
  s.setStatus(`Exported ${name}. Run it with: carapace run --store <folder> --threads 0 ${name}, then open the folder from Results › Runs.`)
}
