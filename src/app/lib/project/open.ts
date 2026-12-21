import { importScript, detectLanguage } from '@/app/lib/scriptImport'
import { isProjectText, parseProject } from '@/app/lib/project/parse'
import type { ImportResult } from '@/app/lib/scriptImport/types'
import { importPerform, isPerformAnalysisEcho, isPerformEcho } from '@/app/lib/perform3d'
import type { InitParams } from '@/app/lib/ops/project'
import { importE2k, isE2k } from '@/app/lib/etabs'
import { loadAiscSections, type AiscSection } from '@/app/lib/sections/aisc'

/** Reads a file chosen to open or import: a saved PySees project restores fully, any other script goes through the model-only importer. */
export function readScriptFile(text: string, filename = ''): ImportResult {
  return detectLanguage(text, filename) === 'py' && isProjectText(text) ? parseProject(text) : importScript(text, filename)
}

const MAX_SCRIPT_BYTES = 5_000_000, MAX_ECHO_BYTES = 60_000_000

/**
 * Reads the files chosen to open or import: a script or saved project (one file), an ETABS model (`.e2k`), or a Perform-3D structure echo (`ECHO.txt`) with any
 * analysis echoes (`ECHO001.txt` …) chosen alongside it. Returns an error message instead when the choice cannot be read.
 */
export async function readImportFiles(files: File[]): Promise<{ fileName: string; result: ImportResult } | { error: string }> {
  if (!files.length) return { error: 'No file chosen.' }
  const heads = await Promise.all(files.map(async (f) => ({ f, head: await f.slice(0, 4000).text() })))
  const echo = heads.find((h) => isPerformEcho(h.head))
  if (echo) {
    const big = files.find((f) => f.size > MAX_ECHO_BYTES)
    if (big) return { error: `${big.name} is too large to import (limit ${MAX_ECHO_BYTES / 1e6} MB).` }
    const analyses = await Promise.all(heads.filter((h) => isPerformAnalysisEcho(h.head)).map((h) => h.f.text()))
    return { fileName: echo.f.name, result: importPerform(await echo.f.text(), analyses) }
  }
  const e2k = heads.find((h) => isE2k(h.head))
  if (e2k) {
    if (files.length > 1) return { error: 'Choose one ETABS .e2k file.' }
    if (e2k.f.size > MAX_ECHO_BYTES) return { error: `${e2k.f.name} is too large to import (limit ${MAX_ECHO_BYTES / 1e6} MB).` }
    // Library steel shapes (W14X22, HSS…) come from the AISC table; without it those members are reported and skipped.
    let aisc: AiscSection[] | undefined
    try { aisc = await loadAiscSections() } catch { aisc = undefined }
    return { fileName: e2k.f.name, result: importE2k(await e2k.f.text(), { aisc }) }
  }
  if (heads.some((h) => isPerformAnalysisEcho(h.head))) return { error: 'This is a Perform-3D analysis echo; choose the structure echo (ECHO.txt) together with it.' }
  if (files.length > 1) return { error: 'Choose one script or .e2k, or a Perform-3D ECHO.txt with its ECHO001.txt.' }
  const [file] = files
  if (file.size > MAX_SCRIPT_BYTES) return { error: `${file.name} is too large to import (limit ${MAX_SCRIPT_BYTES / 1e6} MB).` }
  return { fileName: file.name, result: readScriptFile(await file.text(), file.name) }
}

/** `project.init` parameters for an imported (not saved-project) result. */
export const initParamsOf = (r: ImportResult): InitParams => ({
  ndm: r.ndm, ndf: r.ndf, writes: r.writes, ...(r.units ? { units: r.units } : {}), ...(r.analysisCommands ? { analysisCommands: r.analysisCommands } : {}),
  ...(r.gridlines ? { gridlines: r.gridlines } : {}), ...(r.levels ? { levels: r.levels } : {}), ...(r.massSource ? { massSource: r.massSource } : {}), ...(r.comboSet ? { comboSet: r.comboSet } : {}),
})

/** Whether a read file has anything to open. */
export const canImport = (result: ImportResult) => !!result.project || result.writes.length > 0

/** A same-origin path to a script (`/verification/plate.pysees.py`), or null for anything else: no other sites, no protocols. */
export function openPath(search: string): string | null {
  const path = new URLSearchParams(search).get('open')
  return path && /^\/(?!\/)[\w./-]+\.(py|tcl)$/.test(path) && !path.includes('..') ? path : null
}
