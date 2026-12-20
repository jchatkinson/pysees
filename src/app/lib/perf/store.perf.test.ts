/// <reference types="node" />
import { describe, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import * as wasm from '@/app/carapace/wasm/carapace_wasm.js'
import { frame3dTemplate } from '@/app/lib/templates'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { recorderRows, type RecorderOutput } from '@/app/lib/resultsStorage/recorderRows'
import { MemoryStore, STORE_FILES } from '@/app/lib/resultsStore/reader'
import { runInfoFor } from '@/app/lib/resultsStore/runInfo'
import { StoreRun } from '@/app/lib/resultsStore/storeRun'

/**
 * Results store benchmark (plan Phase 2): the 3D frame template (FRAME=stories,baysX,baysY; default 12,4,4) with its whole analysis and
 * the earthquake cut to STEPS steps (default 1000), run in wasm (Node) three ways: samples gathered into rows (the old path, no
 * storage), a store in f32 and one in f64. Then read latencies on the f32 store: a step's block, a 10-column history, whole-run extents
 * and a case change. `PERF=1 npx vitest run src/app/lib/perf/store`. DUMP=file.json writes the input for `carapace run --store`.
 */
describe.skipIf(!process.env.PERF)('results store benchmark', () => {
  it('writes and reads', async () => {
    const [stories, baysX, baysY] = (process.env.FRAME ?? '12,4,4').split(',').map(Number)
    const steps = Number(process.env.STEPS ?? 1000)
    const t = frame3dTemplate({ stories, storyH: 3.5, baysX, bayX: 6, baysY, bayY: 6 })
    const commands = t.analysisCommands.map((c) => c.type === 'ANALYSIS_BLOCK' && c.blockId === 'run-earthquake-analysis' ? { ...c, params: { ...c.params, nSteps: steps } } : c)
    const compiled = compileInputV1(modelFromWrites(t.ndm, t.ndf, t.writes), { commands, cursor: commands.length - 1 })
    const input = compiled.input!
    if (process.env.DUMP) writeFileSync(process.env.DUMP, JSON.stringify(input))
    const out: string[] = [`FRAME ${stories},${baysX},${baysY}, STEPS ${steps}: ${compiled.rowLayout.width} columns`]
    const ms = (t0: number) => `${(performance.now() - t0).toFixed(0)} ms`

    let t0 = performance.now(), samples = 0
    const plain = wasm.decodeInput(input as never)
    for (;;) {
      const o = plain.advance(64) as RecorderOutput & { done: boolean }
      samples += recorderRows(o, compiled.rowLayout, input.sequence.stages)?.count ?? 0
      if (o.done) break
    }
    out.push(`rows gathered (no storage): ${ms(t0)}, ${samples} samples, ${(samples * (compiled.rowLayout.width + 1) * 8 / 2 ** 20).toFixed(0)} MB as f64 rows`)

    const stores: Record<string, MemoryStore> = {}
    for (const precision of ['f32', 'f64'] as const) {
      t0 = performance.now()
      const memory = new MemoryStore(), session = wasm.decodeInput(input as never)
      session.attachStore(memory.sink(), { precision })
      let last = performance.now()
      for (;;) {
        const o = session.advance(64) as { done: boolean }
        if (performance.now() - last > 1000) { session.checkpointStore(); last = performance.now() }
        if (o.done) break
      }
      session.finishStore('complete', undefined)
      let bytes = 0
      for (const f of STORE_FILES) bytes += await memory.size(f)
      out.push(`store ${precision}: ${ms(t0)}, ${(bytes / 2 ** 20).toFixed(1)} MB`)
      stores[precision] = memory
    }

    const run = await StoreRun.open(stores.f32, runInfoFor('bench', { ...compiled, input }, 'hash'))
    const time = async (label: string, f: () => Promise<unknown>) => { await f(); const t1 = performance.now(); for (let i = 0; i < 5; i++) await f(); out.push(`${label}: ${((performance.now() - t1) / 5).toFixed(2)} ms`) }
    const mid = Math.floor(run.sampleCount / 2)
    const cols = Array.from({ length: 10 }, (_, k) => 1 + Math.floor((k * compiled.rowLayout.width) / 10))
    await time('block (one step)', () => run.block(mid))
    await time('10-column history', () => run.columns(cols))
    await time('extents, whole run', () => run.extents())
    const earthquake = [...run.stageRanges()].map(([stageIndex, r]) => ({ stageIndex, ...r })).reduce((a, r) => (r.last - r.first > a.last - a.first ? r : a))
    await time('extents, half a stage (scan)', () => run.extents({ first: earthquake.first, last: Math.floor((earthquake.first + earthquake.last) / 2) }))
    await time('case change (stage ends)', () => run.stageEnds(earthquake.stageIndex))
    process.stdout.write(out.join('\n') + '\n')
  }, 1_800_000)
})
