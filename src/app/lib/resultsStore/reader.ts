// A reader of Carapace's results store (Carapace `docs/results-store.md`, writer `carapace-input::store`): the manifest,
// row chunks (frames), column tiles (histories), per-stage summaries and the step table, read from any `ByteSource`
// (OPFS, a folder the user picked, memory in tests). Keep in step with the Rust reader (`input/src/store/reader.rs`).

/** The store's files, in the order Carapace's `StoreSink` numbers them (`storeFiles()` in the wasm). */
export const STORE_FILES = ['manifest.json', 'steps.dat', 'frames.dat', 'frames.idx', 'tiles.dat', 'tiles.idx', 'summary.dat', 'modal.json', 'attempts.jsonl', 'events.jsonl'] as const
export type StoreFile = (typeof STORE_FILES)[number]
export const STORE_VERSION = 1
const INDEX_RECORD = 32, STEP_RECORD = 32, SUMMARY_HEADER = 16
export const STEP_RECORDED = 1, STEP_CUTBACK = 2, STEP_INITIAL = 4, STEP_CARRIED = 2048
/** A step's verdict (flags bits 8–10): the verdict on its last failed attempt, 0 when none failed. */
export const stepVerdict = (flags: number): number => (flags >>> 8) & 7
export const VERDICTS = ['', 'diverging', 'oscillating', 'stalling', 'slow', 'singular'] as const
export type Verdict = Exclude<(typeof VERDICTS)[number], ''>
/** `recoveryDetail` unpacked: the deepest halving, the halving the step ended at (carried on) and the fallback rung that converged last. */
export const unpackRecoveryDetail = (d: number) => ({ deepest: d & 31, end: (d >>> 5) & 31, rung: (d >>> 10) & 63 })

/** One iteration of an attempt: the correction norm, the residual norm (null when a displacement test passed before reassembly), the
 * line-search factor and whether the tangent was factored. */
export interface IterationEntry { du: number; residual: number | null; eta: number; factored: boolean }
export interface HotDof { node: number; dof: number; du: number; residual: number }
export interface BlamedElement { elementKind: string; row: number; flips: number; hot: number; tangentRatio: number; regime: number }
export interface CostSplit { assembly: number; factorization: number; solve: number; commit: number }
/** A failed attempt at a transient step (`attempts.jsonl`, Carapace `AttemptDetail` plus its stage). `stageStep` is 1-based. */
export interface AttemptEntry {
  stage: number; stageStep: number; index: number; halvings: number; rung: number; algorithm: string; maxIter: number; iterations: number
  converged: boolean; verdict?: Verdict; seconds: number; record?: IterationEntry[]; hot?: HotDof[]; blame?: BlamedElement[]; cost?: CostSplit
}
/** A transient step's events at high diagnostics (`events.jsonl`): nonlinear elements entering each regime at that step. */
export interface EventEntry { stage: number; stageStep: number; yielded: number; flat: number; softening: number; unloaded: number; cost?: CostSplit }
export interface AlgorithmCost { algorithm: string; attempts: number; converged: number; secondsConverged: number; secondsFailed: number }
/** A transient stage's recovery totals (manifest `convergence`); `verdicts` counts recovered steps by verdict code 1–5. */
export interface StageConvergence { stage: number; recoveredSteps: number; failedAttempts: number; deepestHalving: number; verdicts: number[]; algorithms: AlgorithmCost[] }
/** A pre-flight warning (Carapace `modelOutput().warnings`): Carapace node indices, `[kind, row]` elements, material indices. */
export interface PreflightWarning { kind: string; message: string; nodes: number[]; elements: [string, number][]; materials: number[] }
/** A node only staged elements reach (manifest `installState`): the stage that installs it and the node a staged spring ties it to. */
export interface InstallState { node: number; stage: number; partner?: number }

/** Random-access reads of a store's files. `size` is 0 for a file that doesn't exist (yet). */
export interface ByteSource {
  size(file: StoreFile): Promise<number>
  read(file: StoreFile, at: number, length: number): Promise<ArrayBuffer>
}

export interface StoreChannel { recorder: number; kind: string; column: number; width: number; rows?: number; points?: number; components?: number }
export interface StoreStage { index: number; id: string; kind: string; plannedSteps: number; recordEvery: number }
export interface StoreManifest {
  format: string; storeVersion: number; schemaVersion: number; engineVersion: string; ndm: number; inputHash: string
  precision: 'f32' | 'f64'; codec: string; columns: number; chunkSamples: number; tileSamples: number; tileColumns: number
  channels: StoreChannel[]; stages: StoreStage[]; summaries: { stage: number; block: number; complete: boolean }[]
  engineSamples: number; recordedSamples: number; status: 'running' | 'complete' | 'failed' | 'cancelled'; error?: unknown; modal: boolean
  diagnostics?: 'normal' | 'high'; convergence?: StageConvergence[]; installState?: InstallState[]; warnings?: PreflightWarning[]
}
export interface FrameChunk { firstSample: number; count: number; stage: number; crc: number; offset: number; length: number }
export interface Tile { firstColumn: number; columns: number; firstSample: number; count: number; offset: number; length: number; crc: number }
/** A stage's summary over every sample it produced; `argmin` / `argmax` are engine sample indices (step-table records). */
export interface StageSummary { stage: number; complete: boolean; samples: number; firstSample: number; initial: Float64Array; last: Float64Array; min: Float64Array; max: Float64Array; argmin: Float64Array; argmax: Float64Array }
/** The step table, one entry per sample the engine produced; `recorded` is its frame index or -1. */
export interface StepTable { count: number; stage: Uint32Array; flags: Uint32Array; time: Float64Array; recorded: Int32Array; iterations: Uint16Array; factorizations: Uint16Array; retries: Uint16Array; recoveryDetail: Uint16Array; elapsed: Float32Array }

let crcTable: Uint32Array | null = null
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[i] = c >>> 0 }
  }
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const u64 = (v: DataView, at: number) => Number(v.getBigUint64(at, true))

export class StoreReader {
  readonly source: ByteSource
  manifest: StoreManifest
  frames: FrameChunk[] = []
  tiles: Tile[] = []

  private constructor(source: ByteSource, manifest: StoreManifest) { this.source = source; this.manifest = manifest }

  /** Reads the manifest and both indexes as they are now. A store still being written grows: `refresh` rereads. */
  static async open(source: ByteSource): Promise<StoreReader> {
    const reader = new StoreReader(source, await readManifest(source))
    await reader.readIndexes()
    return reader
  }

  async refresh(): Promise<void> {
    this.manifest = await readManifest(this.source)
    await this.readIndexes()
  }

  private async records(file: StoreFile, size: number): Promise<DataView | null> {
    const length = Math.floor((await this.source.size(file)) / size) * size
    return length ? new DataView(await this.source.read(file, 0, length)) : null
  }

  private async readIndexes() {
    const f = await this.records('frames.idx', INDEX_RECORD), t = await this.records('tiles.idx', INDEX_RECORD)
    this.frames = []
    for (let at = 0; f && at < f.byteLength; at += INDEX_RECORD) this.frames.push({ firstSample: f.getUint32(at, true), count: f.getUint32(at + 4, true), stage: f.getUint32(at + 8, true), crc: f.getUint32(at + 12, true), offset: u64(f, at + 16), length: u64(f, at + 24) })
    this.tiles = []
    for (let at = 0; t && at < t.byteLength; at += INDEX_RECORD) this.tiles.push({ firstColumn: t.getUint32(at, true), columns: t.getUint32(at + 4, true), firstSample: t.getUint32(at + 8, true), count: t.getUint32(at + 12, true), offset: u64(t, at + 16), length: t.getUint32(at + 24, true), crc: t.getUint32(at + 28, true) })
  }

  get columns(): number { return this.manifest.columns }
  private get valueBytes(): number { return this.manifest.precision === 'f64' ? 8 : 4 }

  /** Recorded samples readable now. */
  get recordedSamples(): number {
    const last = this.frames[this.frames.length - 1]
    return last ? last.firstSample + last.count : 0
  }

  /** The row chunk holding recorded sample `sample`. */
  chunkOf(sample: number): FrameChunk | null {
    let lo = 0, hi = this.frames.length
    while (lo < hi) { const mid = (lo + hi) >> 1; const f = this.frames[mid]; if (f.firstSample + f.count <= sample) lo = mid + 1; else hi = mid }
    const f = this.frames[lo]
    return f && f.firstSample <= sample ? f : null
  }

  private decode(buffer: ArrayBuffer): Float32Array | Float64Array {
    return this.manifest.precision === 'f64' ? new Float64Array(buffer) : new Float32Array(buffer)
  }

  private async checked(file: StoreFile, offset: number, length: number, crc: number): Promise<ArrayBuffer> {
    const buffer = await this.source.read(file, offset, length)
    if (crc32(new Uint8Array(buffer)) !== crc) throw new Error(`${file}: checksum mismatch at ${offset}`)
    return buffer
  }

  /** Rows `first .. first + count - 1` (recorded samples), row-major, every column. Reads only those rows' bytes (a partial
   * chunk read isn't checksummed). */
  async rows(first: number, count: number): Promise<Float32Array | Float64Array> {
    const c = this.columns, vb = this.valueBytes
    const out = this.manifest.precision === 'f64' ? new Float64Array(count * c) : new Float32Array(count * c)
    let sample = first
    while (sample < first + count) {
      const chunk = this.chunkOf(sample)
      if (!chunk) throw new Error(`sample ${sample} not written`)
      const n = Math.min(chunk.firstSample + chunk.count, first + count) - sample
      const at = chunk.offset + (sample - chunk.firstSample) * c * vb
      out.set(this.decode(await this.source.read('frames.dat', at, n * c * vb)), (sample - first) * c)
      sample += n
    }
    return out
  }

  /** Each column's value at every recorded sample: from tiles where written, the rest from row chunks. */
  async columnValues(columns: number[]): Promise<Float64Array[]> {
    const n = this.recordedSamples
    const out = columns.map(() => new Float64Array(n).fill(NaN))
    let tiled = 0
    for (const tile of this.tiles) {
      tiled = Math.max(tiled, tile.firstSample + tile.count)
      const wanted = columns.flatMap((col, k) => (col >= tile.firstColumn && col < tile.firstColumn + tile.columns ? [k] : []))
      if (!wanted.length || tile.firstSample >= n) continue
      const values = this.decode(await this.checked('tiles.dat', tile.offset, tile.length, tile.crc))
      const count = Math.min(tile.count, n - tile.firstSample)
      for (const k of wanted) { const at = (columns[k] - tile.firstColumn) * tile.count; out[k].set(values.subarray(at, at + count), tile.firstSample) }
    }
    if (tiled < n) {
      const c = this.columns, rows = await this.rows(tiled, n - tiled)
      for (let r = 0; r < n - tiled; r++) for (let k = 0; k < columns.length; k++) out[k][tiled + r] = rows[r * c + columns[k]]
    }
    return out
  }

  /** Every stage summary written so far, in stage order (a running stage's is partial: `complete` false). */
  async summaries(): Promise<StageSummary[]> {
    const c = this.columns, block = SUMMARY_HEADER + 48 * c
    const available = Math.floor((await this.source.size('summary.dat')) / block)
    const out: StageSummary[] = []
    for (const entry of this.manifest.summaries) {
      if (entry.block >= available) continue
      const b = await this.source.read('summary.dat', entry.block * block, block)
      const head = new DataView(b, 0, SUMMARY_HEADER)
      const array = (k: number) => new Float64Array(b.slice(SUMMARY_HEADER + k * c * 8, SUMMARY_HEADER + (k + 1) * c * 8))
      out.push({ stage: head.getUint32(0, true), complete: head.getUint32(4, true) !== 0, samples: head.getUint32(8, true), firstSample: head.getUint32(12, true), initial: array(0), last: array(1), min: array(2), max: array(3), argmin: array(4), argmax: array(5) })
    }
    return out
  }

  async steps(): Promise<StepTable> {
    const v = await this.records('steps.dat', STEP_RECORD)
    const count = v ? v.byteLength / STEP_RECORD : 0
    const t: StepTable = { count, stage: new Uint32Array(count), flags: new Uint32Array(count), time: new Float64Array(count), recorded: new Int32Array(count), iterations: new Uint16Array(count), factorizations: new Uint16Array(count), retries: new Uint16Array(count), recoveryDetail: new Uint16Array(count), elapsed: new Float32Array(count) }
    for (let i = 0; i < count; i++) {
      const at = i * STEP_RECORD
      t.stage[i] = v!.getUint32(at, true); t.flags[i] = v!.getUint32(at + 4, true); t.time[i] = v!.getFloat64(at + 8, true); t.recorded[i] = v!.getInt32(at + 16, true)
      t.iterations[i] = v!.getUint16(at + 20, true); t.factorizations[i] = v!.getUint16(at + 22, true); t.retries[i] = v!.getUint16(at + 24, true); t.recoveryDetail[i] = v!.getUint16(at + 26, true); t.elapsed[i] = v!.getFloat32(at + 28, true)
    }
    return t
  }

  /** The failed attempts the run logged (`attempts.jsonl`; none on a clean run). A line still being written is left out. */
  async attempts(): Promise<AttemptEntry[]> { return this.jsonLines('attempts.jsonl') as Promise<AttemptEntry[]> }

  /** Per-step events (`events.jsonl`, high diagnostics only). */
  async events(): Promise<EventEntry[]> { return this.jsonLines('events.jsonl') as Promise<EventEntry[]> }

  private async jsonLines(file: StoreFile): Promise<unknown[]> {
    const size = await this.source.size(file)
    if (!size) return []
    const text = new TextDecoder().decode(await this.source.read(file, 0, size))
    const out: unknown[] = []
    for (const line of text.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line)) } catch { break } }
    return out
  }

  /** The modal results the run wrote (`{ stages: ModalStageResult[] }`), or null. */
  async modal(): Promise<unknown> {
    const size = await this.source.size('modal.json')
    return size ? JSON.parse(new TextDecoder().decode(await this.source.read('modal.json', 0, size))) : null
  }
}

async function readManifest(source: ByteSource): Promise<StoreManifest> {
  // A live store's manifest is rewritten in place: a read that catches it half written is retried.
  for (let attempt = 0; ; attempt++) {
    const size = await source.size('manifest.json')
    if (!size) throw new Error('not a results store: no manifest.json')
    try {
      const manifest = JSON.parse(new TextDecoder().decode(await source.read('manifest.json', 0, size))) as StoreManifest
      if (manifest.format !== 'carapace-results') throw new Error('not a results store')
      if (manifest.storeVersion !== STORE_VERSION) throw new Error(`results store version ${manifest.storeVersion} (this version of PySees reads ${STORE_VERSION})`)
      return manifest
    } catch (e) {
      if (attempt >= 3 || !(e instanceof SyntaxError)) throw e
      await new Promise((r) => setTimeout(r, 20))
    }
  }
}

/** A store held in memory: Carapace's `StoreSink` writing into byte arrays, and a `ByteSource` over them (tests, Node). */
export class MemoryStore implements ByteSource {
  files = new Map<StoreFile, Uint8Array>()
  sink() {
    const grow = (file: StoreFile, end: number) => {
      const old = this.files.get(file) ?? new Uint8Array(0)
      if (old.length >= end) return old
      const next = new Uint8Array(Math.max(end, old.length * 2)); next.set(old)
      this.files.set(file, next)
      this.sizes.set(file, this.sizes.get(file) ?? old.length)
      return next
    }
    return {
      write: (file: number, at: number, bytes: Uint8Array) => { const name = STORE_FILES[file]; grow(name, at + bytes.length).set(bytes, at); this.sizes.set(name, Math.max(this.sizes.get(name) ?? 0, at + bytes.length)) },
      replace: (file: number, bytes: Uint8Array) => { const name = STORE_FILES[file]; this.files.set(name, bytes.slice()); this.sizes.set(name, bytes.length) },
      flush: () => {},
    }
  }
  private sizes = new Map<StoreFile, number>()
  async size(file: StoreFile) { return this.sizes.get(file) ?? 0 }
  async read(file: StoreFile, at: number, length: number) {
    const data = this.files.get(file)
    if (!data || at + length > (this.sizes.get(file) ?? 0)) throw new Error(`${file}: read past the end`)
    return data.slice(at, at + length).buffer
  }
}
