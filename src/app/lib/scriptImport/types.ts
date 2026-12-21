import type { Val } from '@/app/lib/scriptImport/expr'
import type { ModelWrite } from '@/app/lib/modelWrite'
import type { Model } from '@/app/types/model'
import type { ProjectDocument } from '@/app/lib/project/types'

/** One OpenSees command found in a script, with constants already substituted. */
/** `comment` is a full-line `#` comment directly above the command (the exporter writes a pattern's name that way). */
export interface ParsedCall { fn: string; args: Val[]; line: number; comment?: string }

export interface ImportDiagnostic { severity: 'error' | 'warning' | 'info'; message: string; line?: number }

export interface ParseResult { calls: ParsedCall[]; diagnostics: ImportDiagnostic[] }

export interface ImportResult {
  language: 'tcl' | 'py' | 'perform3d' | 'etabs'
  ndm: 2 | 3
  ndf: number
  writes: ModelWrite[]
  /** The model those writes build, for callers that want it without replaying them. */
  model: Model
  diagnostics: ImportDiagnostic[]
  /** Entity counts for the preview, e.g. `{ Nodes: 12, Elements: 11 }`. */
  counts: Record<string, number>
  /** The model's base units, when the source states them (a Perform-3D echo). */
  units?: import('@/app/lib/units/units').BaseUnits
  /** Analysis blocks the source defines (a Perform-3D gravity case and modes). */
  analysisCommands?: import('@/app/types/analysisCommands').AnalysisCommand[]
  /** Layout, mass source and combinations the source defines (an ETABS model). */
  gridlines?: import('@/app/types/gridlines').GridlineEntity[]
  levels?: import('@/app/types/levels').LevelEntity[]
  massSource?: import('@/app/types/model').MassSource
  comboSet?: import('@/app/types/combos').ComboSet
  /** The program and version that wrote the source (an ETABS model). */
  source?: { program: string; version: string }
  /** Set when the file is a saved PySees project: opening restores all of it, not just the model. */
  project?: ProjectDocument
}
