// One run's results as PySees reads them, over a Carapace results store (`reader.ts`): the store keeps Carapace's recorder
// columns; PySees' dense step row (`[pseudoTime, ...columns]`, the layout `compileInputV1`'s recorder plans and `rowLayout`
// describe) is built here at read time. Extents and case changes come from the store's per-stage summaries, so they never
// scan the run. Used by the results worker; pure (no DOM, no OPFS), so tests run it in Node.
import type { JointDisplacementRow, ModalStageResult, RecorderKind, RecorderMetadata, ResultBlock, RunExtents, RunMetadata, StageMetadata } from '@/app/types/resultsStorage'
import { recorderTagOf } from '@/app/lib/resultsStorage/recorderRows'
import { withSharedShapes } from '@/app/lib/modal'
import { StoreReader, type ByteSource, type StageSummary } from './reader'

/** What PySees writes next to a store (`pysees.json`): its run metadata and how its row is laid out. */
export interface PyseesRunInfo {
  run: RunMetadata
  stages: StageMetadata[]
  recorders: RecorderMetadata[]
  /** `rowLayout.columns`: per wire recorder, the PySees data column of each of its values. */
  rowColumns: number[][]
  /** PySees data columns (the row is `1 + width` wide). */
  width: number
  /** A label for the run list. */
  label?: string
  /** Element tag of each row of each wire element table, and material tag of each wire material: maps Carapace's diagnostics to the model. */
  elementRows?: Record<string, number[]>
  materialTags?: number[]
  /** High diagnostics: the wire recorders of Carapace's `nonlinearity` quantity (not in PySees' rows). */
  nonlinearity?: { recorder: number; kind: string; rows: number[] }[]
}

interface JointOffset { stage: number; columns: number[]; values: number[] }

export interface ColumnsResult { sampleCount: number; pseudoTime: Float64Array; stage: Uint16Array; data: Float64Array[] }

/** Rows per block handed to the main thread (about 2 MB of f64 rows), so its block cache stays small. */
export const blockRows = (stride: number) => Math.max(1, Math.floor((2 << 20) / (stride * 8)))

export class StoreRun {
  readonly reader: StoreReader
  readonly info: PyseesRunInfo
  /** Store column of each PySees data column, or -1 when no recorder fills it. */
  readonly storeOf: Int32Array
  pseudoTime = new Float64Array(0)
  stage = new Uint16Array(0)
  private summaryCache: Promise<StageSummary[]> | null = null

  private constructor(reader: StoreReader, info: PyseesRunInfo) {
    this.reader = reader
    this.info = info
    this.storeOf = new Int32Array(info.width).fill(-1)
    const channels = reader.manifest.channels
    info.rowColumns.forEach((columns, i) => {
      const ch = channels[i]
      if (!ch) return
      columns.forEach((p, k) => { if (k < ch.width && p >= 0 && p < info.width) this.storeOf[p] = ch.column + k })
    })
  }

  static async open(source: ByteSource, info: PyseesRunInfo): Promise<StoreRun> {
    const run = new StoreRun(await StoreReader.open(source), info)
    await run.readTimeline()
    return run
  }

  /** Rereads a store that is still being written. */
  async refresh(): Promise<void> {
    await this.reader.refresh()
    this.summaryCache = null
    this.jointCache = null
    await this.readTimeline()
  }

  private async readTimeline() {
    const steps = await this.reader.steps(), n = this.reader.recordedSamples
    this.pseudoTime = new Float64Array(n)
    this.stage = new Uint16Array(n)
    for (let i = 0; i < steps.count; i++) {
      const r = steps.recorded[i]
      if (r >= 0 && r < n) { this.pseudoTime[r] = steps.time[i]; this.stage[r] = steps.stage[i] }
    }
  }

  get stride(): number { return 1 + this.info.width }
  get sampleCount(): number { return this.pseudoTime.length }

  /** Run metadata with the store's live counts and status. */
  metadata(): RunMetadata {
    const m = this.reader.manifest
    const status = m.status === 'running' ? 'running' : m.status
    return { ...this.info.run, sampleCount: this.sampleCount, status, ...(m.error ? { errorDetail: JSON.stringify(m.error) } : {}) }
  }

  private summaries(): Promise<StageSummary[]> {
    return (this.summaryCache ??= this.reader.summaries())
  }

  private jointCache: Promise<JointOffset[]> | null = null
  /** Staged joints (manifest `installState`): a node only staged elements reach joins stress-free at the deformed state, so Carapace
   * measures it from installation. Its displacement columns get its partner's displacement at installation added for the samples
   * after it, so a staged joint is drawn (and tabled) where its partner is instead of leaving a gap. */
  private jointOffsets(): Promise<JointOffset[]> {
    return (this.jointCache ??= (async () => {
      const install = (this.reader.manifest.installState ?? []).filter((s) => s.partner !== undefined)
      if (!install.length) return []
      const tags = this.info.run.nodeTags ?? []
      const dispAt = new Map(this.info.recorders.filter((r) => (r.kind ?? 'disp') === 'disp').map((r) => [r.recorderId, { offset: r.columnOffset ?? r.nodeIndex * this.info.run.dofsPerNode, width: r.componentLayout.length }]))
      const summaries = await this.summaries()
      const out: JointOffset[] = []
      for (const s of install) {
        const own = dispAt.get(String(tags[s.node])), partner = dispAt.get(String(tags[s.partner!]))
        // The partner's displacement at installation: the last state of the stage before the one that installs.
        const before = summaries.filter((x) => x.stage < s.stage).pop()
        if (!own || !partner || !before) continue
        const columns: number[] = [], values: number[] = []
        for (let k = 0; k < Math.min(own.width, partner.width); k++) {
          const store = this.storeOf[partner.offset + k]
          const v = store >= 0 ? before.last[store] : NaN
          if (Number.isFinite(v) && v !== 0) { columns.push(own.offset + k); values.push(v) }
        }
        if (columns.length) out.push({ stage: s.stage, columns, values })
      }
      return out
    })())
  }

  /** PySees rows for recorded samples `first .. first + count - 1`. */
  async pyseesRows(first: number, count: number): Promise<Float64Array> {
    const stride = this.stride, c = this.reader.columns, raw = await this.reader.rows(first, count), storeOf = this.storeOf
    const out = new Float64Array(count * stride).fill(NaN)
    const joints = await this.jointOffsets()
    for (let r = 0; r < count; r++) {
      const at = r * stride, from = r * c
      out[at] = this.pseudoTime[first + r]
      for (let p = 0; p < storeOf.length; p++) { const s = storeOf[p]; if (s >= 0) out[at + 1 + p] = raw[from + s] }
      for (const j of joints) if (this.stage[first + r] > j.stage) j.columns.forEach((p, k) => { out[at + 1 + p] += j.values[k] })
    }
    return out
  }

  /** The block (aligned, about 2 MB) holding recorded sample `sample`. */
  async block(sample: number): Promise<ResultBlock | null> {
    if (sample < 0 || sample >= this.sampleCount) return null
    const rows = blockRows(this.stride), blockIndex = Math.floor(sample / rows), first = blockIndex * rows
    const count = Math.min(rows, this.sampleCount - first)
    const data = await this.pyseesRows(first, count)
    return { blockIndex, firstSample: first, sampleCount: count, stageIndex: this.stage[first], data: data.buffer as ArrayBuffer }
  }

  /** Every recorded sample's value of each PySees row index (0 is pseudo-time). */
  async columns(rowIndices: number[]): Promise<ColumnsResult> {
    const n = this.sampleCount
    const wanted = rowIndices.map((i) => (i >= 1 ? this.storeOf[i - 1] : -1))
    const fetched = await this.reader.columnValues(wanted.filter((s) => s >= 0))
    let k = 0
    const data = rowIndices.map((i, j) => (i === 0 ? this.pseudoTime.slice() : wanted[j] >= 0 ? fetched[k++].subarray(0, n) : new Float64Array(n).fill(NaN)))
    for (const joint of await this.jointOffsets()) {
      joint.columns.forEach((p, k) => {
        const j = rowIndices.indexOf(p + 1)
        if (j < 0) return
        const d = data[j] = data[j].slice()
        for (let s = 0; s < n; s++) if (this.stage[s] > joint.stage) d[s] += joint.values[k]
      })
    }
    return { sampleCount: n, pseudoTime: this.pseudoTime.slice(), stage: this.stage.slice(), data }
  }

  /** Each stage's recorded sample range, by stage index. */
  stageRanges(): Map<number, { first: number; last: number }> {
    const out = new Map<number, { first: number; last: number }>()
    for (let i = 0; i < this.stage.length; i++) {
      const r = out.get(this.stage[i])
      if (r) r.last = i; else out.set(this.stage[i], { first: i, last: i })
    }
    return out
  }

  /** Max |value| per recorder kind and component label over the recorded samples `range` (inclusive; default all), for
   * `kinds` (default all). Stages wholly inside the range read their summaries (which see every engine sample); a stage the
   * range cuts scans just its part. */
  async extents(range?: { first: number; last: number }, kinds?: RecorderKind[]): Promise<RunExtents> {
    const extents: RunExtents = { disp: {}, vel: {}, accel: {}, reaction: {}, force: {}, shell: {}, studWall: {}, joistFloor: {} }
    const recorders = this.info.recorders.filter((r) => !kinds || kinds.includes(r.kind ?? 'disp'))
    if (!recorders.length || !this.sampleCount) return extents
    const first = range?.first ?? 0, last = Math.min(range?.last ?? this.sampleCount - 1, this.sampleCount - 1)
    const maxima = recorders.map((r) => new Float64Array(r.componentLayout.length))
    const observe = (k: number, c: number, v: number) => { const a = Math.abs(v); if (a > maxima[k][c]) maxima[k][c] = a }
    const summaries = new Map((await this.summaries()).filter((s) => s.complete).map((s) => [s.stage, s]))
    for (const [stage, r] of this.stageRanges()) {
      const a = Math.max(first, r.first), b = Math.min(last, r.last)
      if (a > b) continue
      const summary = a === r.first && b === r.last ? summaries.get(stage) : undefined
      if (summary) {
        recorders.forEach((rec, k) => rec.componentLayout.forEach((_, c) => {
          const s = this.storeOf[(rec.columnOffset ?? 0) + c]
          if (s >= 0) { observe(k, c, summary.min[s]); observe(k, c, summary.max[s]) }
        }))
        continue
      }
      const step = blockRows(this.stride)
      for (let s0 = a; s0 <= b; s0 += step) {
        const n = Math.min(step, b - s0 + 1), rows = await this.pyseesRows(s0, n), stride = this.stride
        for (let i = 0; i < n; i++) recorders.forEach((rec, k) => {
          const base = i * stride + 1 + (rec.columnOffset ?? 0)
          for (let c = 0; c < rec.componentLayout.length; c++) observe(k, c, rows[base + c])
        })
      }
    }
    recorders.forEach((rec, k) => {
      const bucket = extents[rec.kind ?? 'disp']
      rec.componentLayout.forEach((label, c) => { bucket[label] = Math.max(bucket[label] ?? 0, maxima[k][c]) })
    })
    return extents
  }

  /** A stage's first and last sample as PySees rows (pseudo-time NaN), from its summary; null while it has none. */
  async stageEnds(stageIndex: number): Promise<{ initial: Float64Array; last: Float64Array } | null> {
    const summary = (await this.summaries()).find((s) => s.stage === stageIndex && s.complete)
    if (!summary) return null
    const row = (values: Float64Array) => {
      const out = new Float64Array(this.stride).fill(NaN)
      this.storeOf.forEach((s, p) => { if (s >= 0) out[1 + p] = values[s] })
      return out
    }
    return { initial: row(summary.initial), last: row(summary.last) }
  }

  async modal(): Promise<{ nodeTags: number[]; stages: ModalStageResult[] }> {
    const modal = (await this.reader.modal()) as { stages: ModalStageResult[] } | null
    return { nodeTags: this.info.run.nodeTags ?? [], stages: withSharedShapes(modal?.stages ?? []) }
  }

  /** One row per (recorder of `kind`, recorded sample): the results data table. Scales with recorders × samples. */
  /** Every node's row at every step, for the results table; past `maxRows` rows only evenly spaced steps plus each stage's first and
   * last (`stepsShown` of `sampleCount`): a large run would otherwise build millions of row objects. */
  async jointDisplacements(kind: RecorderKind = 'disp', maxRows = 200_000): Promise<{ recorders: RecorderMetadata[]; rows: JointDisplacementRow[]; stepsShown: number }> {
    const selected = this.info.recorders.filter((r) => (r.kind ?? 'disp') === kind).sort((a, b) => (a.columnOffset ?? 0) - (b.columnOffset ?? 0))
    const rows: JointDisplacementRow[] = [], stride = this.stride, n = this.sampleCount
    const every = Math.max(1, Math.ceil((n * selected.length) / maxRows))
    const keep = (s: number) => s % every === 0 || s === n - 1 || this.stage[s] !== this.stage[s + 1] || this.stage[s] !== this.stage[s - 1]
    const emit = (s: number, data: Float64Array, i: number) => {
      for (const rec of selected) {
        const base = i * stride + 1 + (rec.columnOffset ?? 0)
        rows.push({ runId: this.info.run.runId, stageIndex: this.stage[s], step: s, pseudoTime: data[i * stride], node: recorderTagOf(rec.recorderId), components: Array.from(data.subarray(base, base + rec.componentLayout.length)) })
      }
    }
    let shown = 0
    if (every === 1) {
      const step = blockRows(stride)
      for (let s0 = 0; s0 < n; s0 += step) { const c = Math.min(step, n - s0), data = await this.pyseesRows(s0, c); for (let i = 0; i < c; i++) emit(s0 + i, data, i) }
      shown = n
    } else for (let s = 0; s < n; s++) if (keep(s)) { emit(s, await this.pyseesRows(s, 1), 0); shown++ }
    return { recorders: selected, rows, stepsShown: shown }
  }
}
