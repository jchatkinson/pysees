import { buildModel } from '@/app/lib/scriptImport/build'
import { parsePython } from '@/app/lib/scriptImport/python'
import { parseTcl } from '@/app/lib/scriptImport/tcl'
import type { ImportDiagnostic, ImportResult } from '@/app/lib/scriptImport/types'

export type { ImportDiagnostic, ImportResult } from '@/app/lib/scriptImport/types'

/** `.tcl` / `.py` by extension, otherwise by content (OpenSeesPy scripts import `openseespy` or call `ops.`). */
export function detectLanguage(text: string, filename = ''): 'tcl' | 'py' {
  if (/\.tcl$/i.test(filename)) return 'tcl'
  if (/\.py$/i.test(filename)) return 'py'
  return /^\s*(import|from)\s+openseespy|\bops\.\w+\(/m.test(text) ? 'py' : 'tcl'
}

/**
 * Reads an OpenSees Tcl or OpenSeesPy script into PySees model writes. The script is parsed, never executed: constants
 * and arithmetic are substituted, but loops, conditionals and procedures are reported and skipped.
 */
export function importScript(text: string, filename = ''): ImportResult {
  const language = detectLanguage(text, filename)
  const skipped: ImportDiagnostic[] = []
  // Exported runtime calculations are analysis only. Preserve line numbers while skipping
  // the explicitly delimited blocks; model import never executes an eigensolve or a time history.
  const modelText = text.replace(/^[ \t]*# PySees: (modal damping|recovery) begin\r?\n[\s\S]*?^[ \t]*# PySees: \1 end[ \t]*\r?$/gm, (block, what: string, offset: number) => {
    const message = what === 'recovery' ? 'Time-history recovery loop skipped (model import only).' : 'Modal damping calculation skipped (model import only).'
    skipped.push({ severity: 'info', message, line: text.slice(0, offset).split('\n').length })
    return block.replace(/[^\r\n]/g, ' ')
  })
  const { calls, diagnostics } = language === 'tcl' ? parseTcl(modelText) : parsePython(modelText)
  return buildModel(calls, language, [...skipped, ...diagnostics])
}
