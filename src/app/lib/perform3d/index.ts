import { buildModel } from '@/app/lib/scriptImport/build'
import type { ImportResult } from '@/app/lib/scriptImport/types'
import { buildPerform, type PerformBuildOptions } from '@/app/lib/perform3d/build'
import { isPerformAnalysisEcho, isPerformEcho, parsePerformEcho } from '@/app/lib/perform3d/parse'

export { isPerformAnalysisEcho, isPerformEcho }

/**
 * Imports a Perform-3D model from its structure echo (`ECHO.txt`) and, optionally, analysis echoes (`ECHO001.txt` …) for the load patterns
 * and gravity case. Diagnostics carry the echo's line numbers.
 */
export function importPerform(echo: string, analysisEchoes: string[] = [], opts: PerformBuildOptions = {}): ImportResult {
  const parsed = parsePerformEcho(echo, analysisEchoes)
  const built = buildPerform(parsed, opts)
  const result = buildModel(built.calls, 'perform3d', built.diagnostics)
  if (!analysisEchoes.length) result.diagnostics.push({ severity: 'info', message: 'No analysis echo (ECHO001.txt) given: load patterns and the gravity case are not imported. Select it together with ECHO.txt.' })
  return { ...result, units: built.units, analysisCommands: built.analysisCommands }
}
