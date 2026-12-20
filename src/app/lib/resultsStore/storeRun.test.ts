/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import * as wasm from '@/app/carapace/wasm/carapace_wasm.js'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { TEMPLATE_FIXTURES } from '@/app/lib/commands/testkit'
import { recorderRows, type RecorderOutput } from '@/app/lib/resultsStorage/recorderRows'
import { MemoryStore, STORE_FILES, StoreReader } from './reader'
import { runInfoFor } from './runInfo'
import { blockRows, StoreRun } from './storeRun'

/** The fixture run twice: rows through `recorderRows` (the per-call gather the store replaces), and into a memory store. */
function runBoth(name: string, config: Record<string, unknown> = {}) {
  const fixture = TEMPLATE_FIXTURES.find((f) => f.name === name)!
  const compiled = compileInputV1(fixture.model, fixture.history), input = compiled.input!
  const stride = compiled.rowLayout.width + 1
  const plain = wasm.decodeInput(input as never), rows: Float64Array[] = [], stages: number[] = []
  for (;;) {
    const outcome = plain.advance(64) as RecorderOutput & { done: boolean }
    const r = recorderRows(outcome, compiled.rowLayout, input.sequence.stages)
    for (let f = 0; f < (r?.count ?? 0); f++) { rows.push(r!.data.slice(f * stride, (f + 1) * stride)); stages.push(r!.stageIndex) }
    if (outcome.done) break
  }
  const memory = new MemoryStore()
  const session = wasm.decodeInput(input as never)
  session.attachStore(memory.sink(), { precision: 'f64', ...config })
  let checkpoints = 0
  for (;;) {
    const outcome = session.advance(64) as { done: boolean; error: unknown; recorderSamples?: unknown }
    expect(outcome.error ?? null).toBeNull()
    expect(outcome.recorderSamples).toBeUndefined()
    if (++checkpoints % 5 === 0) session.checkpointStore()
    if (outcome.done) break
  }
  session.finishStore('complete', undefined)
  const info = runInfoFor('test', { ...compiled, input }, 'hash')
  return { rows, stages, memory, info, stride, input }
}

const same = (a: number, b: number) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b))

describe('results store', () => {
  it('names its files as the wasm does', () => {
    expect(wasm.storeFiles()).toEqual([...STORE_FILES])
  })

  it('gives back the rows recorderRows builds, by block, column, extents and stage ends', async () => {
    const { rows, stages, memory, info, stride } = runBoth('frame-elastic')
    const run = await StoreRun.open(memory, info)
    expect(run.reader.manifest.status).toBe('complete')
    expect(run.sampleCount).toBe(rows.length)
    expect([...run.stage]).toEqual(stages)
    // Blocks: every row, every column, pseudo-time included.
    for (let s = 0; s < rows.length; s += blockRows(stride)) {
      const block = (await run.block(s))!
      const data = new Float64Array(block.data)
      for (let i = 0; i < block.sampleCount; i++) {
        const expected = rows[block.firstSample + i]
        for (let c = 0; c < stride; c++) if (!same(data[i * stride + c], expected[c])) throw new Error(`sample ${block.firstSample + i} column ${c}: ${data[i * stride + c]} vs ${expected[c]}`)
      }
    }
    // Columns (from tiles and the tail): a spread of row indices.
    const picks = [0, 1, 2, stride - 1, Math.floor(stride / 2)]
    const { data, pseudoTime } = await run.columns(picks)
    picks.forEach((p, k) => rows.forEach((row, s) => expect(same(data[k][s], row[p])).toBe(true)))
    expect([...pseudoTime]).toEqual(rows.map((r) => r[0]))
    // Extents over the whole run and over one stage, against a brute-force pass.
    const brute = (first: number, last: number) => {
      const out: Record<string, Record<string, number>> = {}
      for (const rec of info.recorders) {
        const bucket = (out[rec.kind ?? 'disp'] ??= {})
        rec.componentLayout.forEach((label, c) => {
          for (let s = first; s <= last; s++) { const v = Math.abs(rows[s][1 + (rec.columnOffset ?? 0) + c]); if (v > (bucket[label] ?? 0)) bucket[label] = v }
          bucket[label] ??= 0
        })
      }
      return out
    }
    const ext = await run.extents()
    for (const [kind, labels] of Object.entries(brute(0, rows.length - 1))) for (const [label, v] of Object.entries(labels)) expect(ext[kind as 'disp'][label]).toBeCloseTo(v, 12)
    const ranges = run.stageRanges()
    const [stage, r] = [...ranges].find(([, x]) => x.last > x.first)!
    const part = await run.extents({ first: r.first + 1, last: r.last })
    for (const [label, v] of Object.entries(brute(r.first + 1, r.last).disp)) expect(part.disp[label]).toBeCloseTo(v, 12)
    // Stage ends: the stage's first and last rows.
    const ends = (await run.stageEnds(stage))!
    for (let c = 1; c < stride; c++) { expect(same(ends.initial[c], rows[r.first][c])).toBe(true); expect(same(ends.last[c], rows[r.last][c])).toBe(true) }
    expect((await run.modal()).stages.map((s) => s.stageId)).toEqual(['eigen'])
  })

  it('keeps every n-th frame with a recording interval, and summaries of every sample', async () => {
    const { rows, stages, memory, info, input } = runBoth('frame-elastic', { recordEvery: input0().sequence.stages.map(() => 10) })
    const reader = await StoreReader.open(memory)
    expect(reader.manifest.stages.every((s) => s.recordEvery === 10)).toBe(true)
    expect(reader.recordedSamples).toBeLessThan(rows.length / 5)
    const steps = await reader.steps()
    expect(steps.count).toBe(rows.length)
    const run = await StoreRun.open(memory, info)
    // Each stage's last sample is kept, and its row is the engine's.
    for (const [stage, r] of run.stageRanges()) {
      const lastEngine = stages.lastIndexOf(stage)
      const block = (await run.block(r.last))!
      const row = new Float64Array(block.data, (r.last - block.firstSample) * 8 * run.stride, run.stride)
      expect(same(row[1], rows[lastEngine][1])).toBe(true)
    }
    expect(input.sequence.stages.length).toBeGreaterThan(1)
  })
})

function input0() {
  const fixture = TEMPLATE_FIXTURES.find((f) => f.name === 'frame-elastic')!
  return compileInputV1(fixture.model, fixture.history).input!
}
