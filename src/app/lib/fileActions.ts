import { useAppStore } from '@/app/store/useAppStore'
import { readScriptFile } from '@/app/lib/project/open'
import { captureProject } from '@/app/lib/project/types'

const MAX_IMPORT_BYTES = 5_000_000

/** Ask for a file (works from a click or a hotkey: both count as a user gesture). Resolves null when the picker is dismissed. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true })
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

/** Open a saved project or import an OpenSees script: read it, then show the preview dialog, which runs `project.open` / `project.init`. */
export async function openScriptFile(accept: string) {
  const file = await pickFile(accept)
  if (!file) return
  if (file.size > MAX_IMPORT_BYTES) return window.alert(`${file.name} is too large to import (limit ${MAX_IMPORT_BYTES / 1e6} MB).`)
  useAppStore.getState().setImportPreview({ fileName: file.name, result: readScriptFile(await file.text(), file.name) })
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
