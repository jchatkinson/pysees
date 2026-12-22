import { getRunLayout, queryBlock, queryColumns, queryRunExtents, queryStageEnds } from './resultsStorageClient'
import type { RecorderKind, RecorderMetadata, ResultBlock, RunExtents, RunMetadata, StageMetadata } from '@/app/types/resultsStorage'
import { recorderTagOf } from './recorderRows'

const MAX_CACHED_BLOCKS = 8

/** Where each recorded target's columns sit in a dense step row (row index 0 is pseudoTime). */
export interface RunLayout {
  run: RunMetadata
  stride: number
  /** Every stage of the run, by wire stage index (the `stageIndex` of its samples). */
  stages: StageMetadata[]
  /** `kind` -> target tag (node or element) -> first row index and the recorder's component labels. */
  columns: Record<RecorderKind, Map<number, { offset: number; labels: string[] }>>
}

/** One analysis stage's results: its steps are samples `first`..`first + count - 1` (step 0 of the case is the stage's initial state
 * when the run recorded one). A modal case has no steps (`count` 0) — its modes live in the modal results. */
export interface CaseInfo {
  stageIndex: number
  stageId: string
  kind: string
  first: number
  count: number
}

/** The step a case's own change ("This case only") is measured from: its initial state, stored as its first step (as `caseChange` for
 * combinations). Not the step before it, which may be a response spectrum's mode. null for the first case and for a response spectrum. */
export const caseStart = (c: CaseInfo): number | null => (c.first > 0 && c.kind !== 'responseSpectrum' ? c.first : null)

/** Stages with steps belong on the timeline (a response spectrum stage's steps are its modes); modal results are stored separately. */
export function timelineCases(stage: Uint16Array, metadata: StageMetadata[]): CaseInfo[] {
  const out: CaseInfo[] = []
  const stages = new Map(metadata.map((s) => [s.stageIndex, s]))
  for (let i = 0; i < stage.length; i++) {
    const meta = stages.get(stage[i])
    if (!meta || (meta.kind !== 'static' && meta.kind !== 'transient' && meta.kind !== 'responseSpectrum')) continue
    const last = out[out.length - 1]
    if (last && last.stageIndex === stage[i] && last.first + last.count === i) last.count++
    else out.push({ stageIndex: stage[i], stageId: meta.stageId, kind: meta.kind, first: i, count: 1 })
  }
  return out
}

/** Pseudo-time and stage index of every step. */
export interface RunTimeline {
  pseudoTime: Float64Array
  stage: Uint16Array
}

export interface StepFrame {
  step: number
  pseudoTime: number
  /** The step's full dense row, a view into the cached block — don't hold it across `evict`. */
  row: Float64Array
}

export function buildLayout(run: RunMetadata, recorders: RecorderMetadata[], stages: StageMetadata[]): RunLayout {
  const columns: RunLayout['columns'] = { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map(), joistFloor: new Map() }
  for (const rec of recorders) {
    const kind = rec.kind ?? 'disp'
    const tag = Number(recorderTagOf(rec.recorderId))
    columns[kind].set(tag, { offset: 1 + (rec.columnOffset ?? rec.nodeIndex * run.dofsPerNode), labels: rec.componentLayout })
  }
  return { run, stride: 1 + (run.columnCount ?? run.nodeCount * run.dofsPerNode), stages, columns }
}

/**
 * Main-thread access to one run's steps. Blocks are fetched from the storage worker on demand and
 * kept in a small LRU, so stepping or playing through a run costs one fetch per block. `peek` is
 * the synchronous path for per-frame use (null until `get`/`prefetch` has loaded the block).
 */
export class StepFrameSource {
  readonly runId: string
  readonly layout: RunLayout
  private blocks = new Map<number, ResultBlock>() // blockIndex -> block, insertion order = LRU order
  private inflight = new Map<number, Promise<ResultBlock | null>>()
  private extentsByRange = new Map<string, Promise<RunExtents>>()
  private columnCache = new Map<number, Float64Array>()
  private columnInflight = new Map<number, Promise<void>>()
  private timelinePromise: Promise<RunTimeline> | null = null

  private constructor(runId: string, layout: RunLayout) {
    this.runId = runId
    this.layout = layout
  }

  static async open(runId: string): Promise<StepFrameSource | null> {
    const { run, recorders, stages } = await getRunLayout(runId)
    return run ? new StepFrameSource(runId, buildLayout(run, recorders, stages)) : null
  }

  get sampleCount(): number { return this.layout.run.sampleCount }

  private cached(step: number): ResultBlock | null {
    for (const [index, block] of this.blocks) {
      if (step >= block.firstSample && step < block.firstSample + block.sampleCount) {
        this.blocks.delete(index) // refresh LRU position
        this.blocks.set(index, block)
        return block
      }
    }
    return null
  }

  private frameFrom(block: ResultBlock, step: number): StepFrame {
    const { stride } = this.layout
    const row = new Float64Array(block.data, (step - block.firstSample) * stride * 8, stride)
    return { step, pseudoTime: row[0], row }
  }

  /** The step's frame if its block is already loaded, else null. */
  peek(step: number): StepFrame | null {
    const block = this.cached(step)
    return block ? this.frameFrom(block, step) : null
  }

  async get(step: number): Promise<StepFrame | null> {
    const hit = this.peek(step)
    if (hit) return hit
    if (step < 0 || step >= this.sampleCount) return null
    const block = await (this.inflight.get(step) ?? this.fetchBlock(step))
    return block && step >= block.firstSample && step < block.firstSample + block.sampleCount ? this.frameFrom(block, step) : null
  }

  /** The step's frame, or with `base` its change since step `base` (every column but pseudo-time; a new row, safe to hold). */
  async getSince(step: number, base: number | null): Promise<StepFrame | null> {
    if (base === null) return this.get(step)
    const [f, b] = await Promise.all([this.get(step), this.get(base)])
    if (!f || !b) return f
    const row = new Float64Array(f.row.length)
    for (let i = 1; i < row.length; i++) row[i] = f.row[i] - b.row[i]
    row[0] = f.pseudoTime
    for (const i of this.descriptive()) row[i] = f.row[i]
    return { step, pseudoTime: f.pseudoTime, row }
  }

  private descriptiveCache: number[] | null = null
  /** Row indices that describe rather than measure (a stud wall's member counts and positions), kept as they are in a difference. */
  descriptive(): number[] {
    return (this.descriptiveCache ??= [...this.layout.columns.studWall.values()].flatMap(({ offset, labels }) => labels.flatMap((l, k) => (l.startsWith('members.') || l.endsWith('.x') ? [offset + k] : []))))
  }

  /** Warm the cache for `step` and the `ahead` steps after it. Sequential, so each block is fetched once. */
  prefetch(step: number, ahead = 0): void {
    void (async () => {
      for (let s = step; s <= Math.min(step + ahead, this.sampleCount - 1); s++) if (!this.cached(s)) await this.get(s)
    })().catch(() => { /* a failed prefetch just means the later `get` retries */ })
  }

  private fetchBlock(step: number): Promise<ResultBlock | null> {
    const request = queryBlock(this.runId, step).then(({ block }) => {
      if (block) {
        this.blocks.set(block.blockIndex, block)
        while (this.blocks.size > MAX_CACHED_BLOCKS) this.blocks.delete(this.blocks.keys().next().value as number)
      }
      return block
    }).finally(() => this.inflight.delete(step))
    this.inflight.set(step, request)
    return request
  }

  /** Max |value| per kind/label over the whole run, or over one case's steps (`range`, inclusive), for the recorder `kinds` (default
   * all), computed once per range and kinds — what autoscale reads. */
  extents(range?: { first: number; last: number }, kinds?: RecorderKind[]): Promise<RunExtents> {
    const key = `${range ? `${range.first}:${range.last}` : 'all'}|${kinds?.join(',') ?? '*'}`
    let promise = this.extentsByRange.get(key)
    if (!promise) {
      promise = queryRunExtents(this.runId, range, kinds).then((r) => r.extents)
      promise.catch(() => this.extentsByRange.delete(key))
      this.extentsByRange.set(key, promise)
    }
    return promise
  }

  private endsCache = new Map<number, Promise<{ initial: Float64Array; last: Float64Array } | null>>()
  /** A stage's first and last rows from the store's summary (pseudo-time NaN), without reading its frames; null when the
   * stage has no summary. Shared, don't write to them. */
  stageEnds(stageIndex: number): Promise<{ initial: Float64Array; last: Float64Array } | null> {
    let p = this.endsCache.get(stageIndex)
    if (!p) { p = queryStageEnds(this.runId, stageIndex).then((r) => r.ends); p.catch(() => this.endsCache.delete(stageIndex)); this.endsCache.set(stageIndex, p) }
    return p
  }

  /** The run's time-history cases: each stage that produced steps, with its sample range (`first`..`first + count - 1`). */
  async cases(): Promise<CaseInfo[]> {
    const { stage } = await this.timeline()
    return timelineCases(stage, this.layout.stages)
  }

  /** Pseudo-time and stage index of every step, fetched once. */
  timeline(): Promise<RunTimeline> {
    return (this.timelinePromise ??= queryColumns(this.runId, []).then(({ pseudoTime, stage }) => ({ pseudoTime, stage })))
  }

  /**
   * Every step's value of each requested row index (the `offset`s in `layout.columns`), cached per
   * column so repeated or overlapping plots only fetch what they haven't seen. The returned arrays are
   * shared with the cache — don't write to them.
   */
  async columns(rowIndices: number[]): Promise<Float64Array[]> {
    const need = [...new Set(rowIndices)].filter((c) => !this.columnCache.has(c) && !this.columnInflight.has(c))
    if (need.length) {
      const request = queryColumns(this.runId, need).then(({ data, pseudoTime, stage }) => {
        need.forEach((c, i) => this.columnCache.set(c, data[i]))
        this.timelinePromise ??= Promise.resolve({ pseudoTime, stage })
      }).finally(() => need.forEach((c) => this.columnInflight.delete(c)))
      need.forEach((c) => this.columnInflight.set(c, request))
    }
    await Promise.all(rowIndices.map((c) => this.columnInflight.get(c)))
    return rowIndices.map((c) => this.columnCache.get(c) ?? new Float64Array(this.sampleCount))
  }
}
