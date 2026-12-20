import type { Model } from '@/app/types/model'
import type { OpId, OutputOf, ParamsOf } from '@/app/lib/ops/registry'
import type { OpResult, ProjectState, Selection } from '@/app/lib/ops/types'
import type { ViewMode } from '@/app/lib/editor/viewSlice'
import type { CaseInfo, RunLayout, StepFrame } from '@/app/lib/resultsStorage/stepFrames'
import type { ModalStageResult, RecorderKind } from '@/app/types/resultsStorage'
import type { RunOptions } from '@/app/lib/carapace/runOptions'

/** A JSON Schema object, as MCP's `inputSchema` (draft 2020-12 subset). */
export type JsonSchema = Record<string, unknown>

export interface ToolImage { data: string; mimeType: string }

/** What a tool returns: JSON data for the model, optional images, and an error when nothing was applied. */
export interface ToolOut { data?: unknown; images?: ToolImage[]; error?: string }

/** A tool's arguments: JSON from the model, checked by the tool itself (`args.ts`), so read loosely. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Args = Record<string, any>

export interface ToolDef<A = Args> {
  name: string
  /** For the tool list; the first sentence is what clients show. */
  description: string
  input: JsonSchema
  /** Reads only (MCP `readOnlyHint`). */
  readOnly?: boolean
  /** Replaces or deletes (MCP `destructiveHint`). */
  destructive?: boolean
  run: (args: A, host: Host) => ToolOut | Promise<ToolOut>
}

/** A list of tools, each with its own argument type. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ToolDef<any>

/** One run's results, read the way the results views read them (a `StepFrameSource`, or a test's store reader). */
export interface RunResults {
  runId: string
  layout: RunLayout
  /** The model results are drawn on: the authored model plus what the compiler generated (meshed areas, split members, springs). */
  model: Model
  cases(): Promise<CaseInfo[]>
  getSince(step: number, base: number | null): Promise<StepFrame | null>
  descriptive(): number[]
  stageEnds?(stageIndex: number): Promise<{ initial: Float64Array; last: Float64Array } | null>
  /** Every step's pseudo-time and stage, and the values of these row indices (histories). */
  history(rowIndices: number[]): Promise<{ pseudoTime: Float64Array; stage: Uint16Array; data: Float64Array[] }>
  /** Max |value| per kind and component label over samples first..last (inclusive), from the store's stage summaries. */
  extents?(range: { first: number; last: number }, kinds: RecorderKind[]): Promise<Record<string, Record<string, number>>>
  /** Modal results: node tags of the mode shapes and each modal (or response spectrum) stage's modes. */
  modal(): Promise<{ nodeTags: number[]; stages: ModalStageResult[] }>
}

export type RunEngine = 'browser' | 'native'
export interface RunState {
  status: 'idle' | 'compiling' | 'running' | 'done' | 'error' | 'cancelled'
  runId: string | null
  engine?: RunEngine
  error?: string | null
  diagnostics?: { severity: string; message: string }[]
  /** Steps done of planned, elapsed and remaining seconds, steps per second, the last step's iterations. */
  progress?: { steps: number; planned: number; elapsed: number; remaining: number | null; rate: number | null; stage?: string; iterations?: number }
}

/** A view to show or capture: 3D, a story plan (level name or index) or a grid elevation (grid label). */
export interface ViewSpec { view?: '3d' | 'plan' | 'elevation'; level?: string | number; grid?: string; target?: { nodes: number[]; elements: number[] } }
/** A result drawn on a capture. */
export interface ResultSpec { type: 'deformed' | 'axial' | 'shear' | 'moment' | 'torsion' | 'contour' | 'mode' | 'reactions'; case?: string; step?: number; mode?: number; component?: string; combo?: string; scale?: number }

/** What tools act on: the tab's store, or an in-memory project in tests. Every model change goes through `op` (the registry), so the user's
 * undo, selection and validation rules apply. */
export interface Host {
  project(): ProjectState
  selection(): Selection
  view(): ViewMode
  /** Bumped by every change to the project, the user's included. */
  revision(): number
  fileName(): string
  op<K extends OpId>(id: K, params: ParamsOf<K>): OpResult<OutputOf<K>>
  /** Undo / redo model steps; the labels undone or redone. */
  undo(steps: number): string[]
  redo(steps: number): string[]
  /** The results of the run shown for the current model, if any (`stale` when the model changed since). */
  results(): Promise<RunResults | null>
  resultsStale(): boolean
  runOptions(): RunOptions
  /** Starts a run; resolves once it has started (or failed to compile). */
  startRun(engine: RunEngine, options?: Partial<RunOptions>): Promise<RunState>
  runState(): RunState
  /** Resolves when the run ends or after `ms`, with its state. */
  waitRun(ms: number): Promise<RunState>
  cancelRun(): void
  /** Asks the user in the tab; resolves to their answer (tests answer yes). */
  confirm(message: string): Promise<boolean>
  /** Captures the viewport at a view with an optional result; null where there is no viewport (tests). */
  screenshot(view: ViewSpec, result: ResultSpec | null, size: number): Promise<ToolImage | null>
  /** Selects and frames objects in the user's viewport. */
  show(target: { nodes: number[]; elements: number[] }): void
  /** PDF underlays (browser only): stores a PDF's bytes in this browser and gives its hash and page sizes in points; a page's text
   * with each run's position in page points (origin bottom left, as the underlay's placement takes them). */
  pdf?: {
    store(bytes: ArrayBuffer, name: string): Promise<{ hash: string; pages: [number, number][] }>
    text(hash: string, page: number): Promise<{ size: [number, number]; items: { str: string; x: number; y: number; h: number; cx?: number; cy?: number; w?: number }[] } | null>
  }
  /** Which Studio, companion and Carapace builds are talking (browser only), with warnings when they don't fit together. */
  versions?(): { versions: Record<string, string>; warnings: string[] }
  /** Reads a file under the companion's root (ground motions); null when there is no companion. */
  readFile?(path: string): Promise<string | null>
  /** Writes a file under the companion's root (reports, exports); the path written, or null without a companion. */
  writeFile?(path: string, text: string): Promise<string | null>
}
