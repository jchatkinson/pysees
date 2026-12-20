/// <reference types="node" />
// Native parity: every verification case through the native CLI's store (`carapace run --store`, what a native run is) against the bundled
// wasm's store, read with the same reader PySees uses. Needs a native build: `CARAPACE_BIN=../carapace/target/release/carapace npx vitest run
// src/app/lib/carapace/native`. The CLI must be the wasm's engine (same release, or same commit for development builds).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, openSync, readSync, closeSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import * as wasm from '@/app/carapace/wasm/carapace_wasm.js'
import buildInfo from '@/app/carapace/wasm/build-info.json'
import { compileInputV1 } from './compileInputV1'
import { CASES } from '@/app/lib/verification/cases'
import { MemoryStore, StoreReader, type ByteSource, type StoreFile } from '@/app/lib/resultsStore/reader'

const BIN = process.env.CARAPACE_BIN

class DirSource implements ByteSource {
  dir: string
  constructor(dir: string) { this.dir = dir }
  async size(file: StoreFile) { try { return statSync(join(this.dir, file)).size } catch { return 0 } }
  async read(file: StoreFile, at: number, length: number) {
    const fd = openSync(join(this.dir, file), 'r'), out = Buffer.alloc(length)
    try { readSync(fd, out, 0, length, at) } finally { closeSync(fd) }
    return out.buffer.slice(out.byteOffset, out.byteOffset + length)
  }
}

/** Every frame of a store, one array of its columns per recorded sample. */
async function frames(r: StoreReader): Promise<Float64Array[]> {
  const n = r.recordedSamples, c = r.columns, all = await r.rows(0, n)
  return Array.from({ length: n }, (_, s) => Float64Array.from(all.subarray(s * c, (s + 1) * c)))
}

describe.skipIf(!BIN)('native runs match the wasm', () => {
  const root = mkdtempSync(join(tmpdir(), 'pysees-native-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('is the bundled wasm’s engine', () => {
    const v = JSON.parse(execFileSync(BIN!, ['version'], { encoding: 'utf8' }))
    const w = buildInfo as { release: string | null; commit?: string | null }
    if (w.release) expect(v.release).toBe(w.release); else expect(v.commit).toBe(w.commit)
  })

  for (const c of CASES.filter((x) => !x.modes)) {
    it(c.id, async () => {
      const { model, history } = c.build()
      const input = compileInputV1(model, history).input!
      // The wasm, into memory.
      const memory = new MemoryStore(), session = wasm.decodeInput(input as never)
      session.attachStore(memory.sink(), { precision: 'f64' })
      for (;;) { const o = session.advance(256) as { done: boolean }; if (o.done) break }
      session.finishStore('complete', undefined)
      // The CLI, into a folder.
      const dir = join(root, c.id)
      writeFileSync(`${dir}.json`, JSON.stringify(input))
      const report = JSON.parse(execFileSync(BIN!, ['run', '--store', dir, '--precision', 'f64', `${dir}.json`], { encoding: 'utf8' }))
      expect(report.status).toBe('complete')
      const a = await StoreReader.open(memory), b = await StoreReader.open(new DirSource(dir))
      expect(b.manifest.columns).toBe(a.manifest.columns)
      expect(b.manifest.recordedSamples).toBe(a.manifest.recordedSamples)
      expect(b.manifest.channels).toEqual(a.manifest.channels)
      const fa = await frames(a), fb = await frames(b)
      // Same engine and input, but the native build may sum in another order (threads, SIMD): equal to within round-off of the largest value
      // of each column's channel (a column that stays near zero holds only round-off).
      const scale = new Float64Array(a.columns)
      for (const ch of a.manifest.channels) {
        let m = 0
        for (const f of fa) for (let k = ch.column; k < ch.column + ch.width; k++) m = Math.max(m, Math.abs(f[k]))
        scale.fill(m, ch.column, ch.column + ch.width)
      }
      let worst = 0, first: string | null = null
      fa.forEach((f, s) => f.forEach((v, k) => {
        if (!(scale[k] > 0)) return
        const d = Math.abs(v - fb[s][k]) / scale[k]
        if (d > 1e-6 && !first) first = `sample ${s} (stage ${a.chunkOf(s)?.stage}) column ${k}: wasm ${v}, native ${fb[s][k]}`
        worst = Math.max(worst, d)
      }))
      expect(worst, first ?? "").toBeLessThan(1e-6)
    })
  }
})
