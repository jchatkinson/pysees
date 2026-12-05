import type { StageSpec } from '@/app/types/carapaceInputV1'

/** The scalar recorders' samples from one `advance()` call, packed (Carapace's `RecorderSamples`): batch `k` is recorder
 * `recorderIndex[k]`'s samples from `firstSample[k]` on, at `offsets[k]`..`offsets[k + 1] - 1` of `progress` and `values`. Every
 * batch belongs to `stageIndex`; a bulk recorder never has one. Typed arrays across the wasm boundary. */
export interface RecorderSamples { stageIndex: number; recorderIndex: ArrayLike<number>; firstSample: ArrayLike<number>; offsets: ArrayLike<number>; progress: ArrayLike<number>; values: ArrayLike<number> }
/** A bulk recorder's frames from one `advance()` call: `values` is frame-major, `elements × points × components` per frame. */
export interface BulkBatch { recorderIndex: number; stageIndex: number; firstSample: number; elements: number; points: number; components: number; progress: ArrayLike<number>; values: ArrayLike<number> }
/** The recorder output of one `advance()` call. */
export interface RecorderOutput { recorderSamples: RecorderSamples; bulkBatches?: BulkBatch[] }

/** Where each wire recorder's values go in a stored step row `[pseudoTime, ...width columns]`: `columns[i][k]` is the column (counted
 * after pseudo-time) of value `k` of recorder `i`'s frame. A scalar recorder has one value per frame. */
export interface RowLayout { width: number; columns: Int32Array[] }
export const rowLayout = (width: number, columns: number[][]): RowLayout => ({ width, columns: columns.map((c) => Int32Array.from(c)) })

/** Dense step rows, flat: `count` rows of `1 + width` values. */
export interface StepRows { stageIndex: number; count: number; data: Float64Array }

/** One `advance()` call's samples as dense step rows, or null for a call that recorded no steps (modal and reset stages never do; a response spectrum stage records one per mode).
 * Reads the typed arrays in place (no per-sample objects). Recorders are aligned by frame position in the call, never by their own
 * sample counters. A column no recorder wrote stays NaN. */
export function recorderRows(out: RecorderOutput, layout: RowLayout, stages: StageSpec[]): StepRows | null {
  const scalars = out.recorderSamples, batches = scalars.recorderIndex.length, bulks = out.bulkBatches ?? []
  if (!bulks.length && !batches) return null
  const stageIndex = bulks.length ? bulks[0].stageIndex : scalars.stageIndex, kind = stages[stageIndex]?.kind
  if (kind !== 'static' && kind !== 'transient' && kind !== 'responseSpectrum') return null
  const count = bulks.length ? bulks[0].progress.length : scalars.offsets[1] - scalars.offsets[0]
  const times = bulks.length ? bulks[0].progress : scalars.progress
  const stride = 1 + layout.width
  const data = new Float64Array(count * stride).fill(NaN)
  for (let f = 0; f < count; f++) data[f * stride] = times[f]
  const seen = new Set<number>()
  const columnsOf = (recorderIndex: number, batchStage: number) => {
    const columns = layout.columns[recorderIndex]
    if (batchStage !== stageIndex || !columns || seen.has(recorderIndex)) throw new Error('Inconsistent recorder batches')
    seen.add(recorderIndex)
    return columns
  }
  for (const b of bulks) {
    const columns = columnsOf(b.recorderIndex, b.stageIndex), w = columns.length
    if (b.progress.length !== count || b.values.length !== count * w) throw new Error(`Bulk recorder ${b.recorderIndex} returned ${b.values.length} values for ${count} steps of ${w}`)
    for (let f = 0; f < count; f++) {
      if (b.progress[f] !== times[f]) throw new Error('Recorder sample times differ')
      const row = f * stride + 1, from = f * w
      for (let k = 0; k < w; k++) data[row + columns[k]] = b.values[from + k]
    }
  }
  const { offsets, progress, values } = scalars
  for (let k = 0; k < batches; k++) {
    const column = columnsOf(scalars.recorderIndex[k], scalars.stageIndex)[0] + 1, from = offsets[k]
    if (offsets[k + 1] - from !== count) throw new Error('Inconsistent recorder batches')
    for (let f = 0; f < count; f++) {
      if (progress[from + f] !== times[f]) throw new Error('Recorder sample times differ')
      data[f * stride + column] = values[from + f]
    }
  }
  return { stageIndex, count, data }
}

/** The target tag in a stored recorder id (`recorderIdFor`): a bare node tag for displacements, else `<kind>:<tag>`, where the kind may be
 * camel-cased (`studWall:5`). */
export const recorderTagOf = (recorderId: string) => recorderId.replace(/^[A-Za-z]+:/, '')
