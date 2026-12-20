// OPFS results-store spike: writer, reader and feature probes. A classic worker (no imports) so it runs in every browser.
// One instance per role; the main page drives it with { id, cmd, ... } messages and gets { id, ok, result | error } back.

const MB = 2 ** 20

const errName = (e) => (e && (e.name || e.constructor?.name)) + ': ' + (e && e.message)

async function runDir(name, create = true) {
  const root = await navigator.storage.getDirectory()
  const runs = await root.getDirectoryHandle('spike-runs', { create })
  return runs.getDirectoryHandle(name, { create })
}

// Synthetic data: smooth per-column signals, so compression and min/max behave like real histories.
function makeGenerator(C) {
  const phase = new Float64Array(C), amp = new Float64Array(C)
  for (let c = 0; c < C; c++) { phase[c] = (c * 0.6180339887) % (2 * Math.PI); amp[c] = 1 + (c % 97) / 10 }
  return (s, out, offset = 0) => { const t = s * 0.013; for (let c = 0; c < C; c++) out[offset + c] = amp[c] * Math.sin(phase[c] + t) }
}

async function features() {
  const out = { secureContext: self.isSecureContext, hasGetDirectory: !!navigator.storage?.getDirectory }
  try {
    const dir = await runDir('features')
    const fh = await dir.getFileHandle('probe.dat', { create: true })
    out.hasCreateSyncAccessHandle = typeof fh.createSyncAccessHandle === 'function'
    for (const mode of [undefined, 'read-only', 'readwrite-unsafe']) {
      const key = 'syncHandle_' + (mode ?? 'default')
      try {
        const h = mode ? await fh.createSyncAccessHandle({ mode }) : await fh.createSyncAccessHandle()
        // Some engines ignore an unknown option; record what the handle reports.
        out[key] = 'ok' + (h.mode ? ` (mode ${h.mode})` : '')
        h.close()
      } catch (e) { out[key] = errName(e) }
    }
    // Two default handles on one file at once.
    try {
      const a = await fh.createSyncAccessHandle()
      try { const b = await fh.createSyncAccessHandle(); out.twoDefaultHandles = 'ok'; b.close() } catch (e) { out.twoDefaultHandles = errName(e) }
      a.close()
    } catch (e) { out.twoDefaultHandles = 'first failed: ' + errName(e) }
  } catch (e) { out.error = errName(e) }
  out.estimate = navigator.storage?.estimate ? await navigator.storage.estimate() : null
  return out
}

// ---------------------------------------------------------------- OPFS writer (the planned store layout, in JS)

let paused = null
async function opfsWrite({ name, columns: C, steps: N, budgetMB, writerMode, pauseAt }) {
  const dir = await runDir(name)
  const open = async (file) => {
    const fh = await dir.getFileHandle(file, { create: true })
    const h = writerMode ? await fh.createSyncAccessHandle({ mode: writerMode }) : await fh.createSyncAccessHandle()
    h.truncate(0)
    return h
  }
  const frames = await open('frames.dat'), tiles = await open('tiles.dat'), summaryH = await open('summary.dat'), stepsH = await open('steps.dat')
  const gen = makeGenerator(C)
  const S = Math.max(1, Math.floor(16 * MB / (C * 4)))
  const T = Math.min(16384, Math.max(1, Math.floor(budgetMB * MB / (C * 4))))
  const G = 64
  const buffer = new Float32Array(T * C)
  const min = new Float64Array(C).fill(Infinity), max = new Float64Array(C).fill(-Infinity)
  const argmin = new Uint32Array(C), argmax = new Uint32Array(C), initial = new Float64Array(C), final = new Float64Array(C)
  const stepRecs = new DataView(new ArrayBuffer(32 * Math.max(S, 1)))
  let rows = 0, chunkStart = 0, frameAt = 0, tileAt = 0, stepAt = 0, stepRecCount = 0
  const t = { gen: 0, summary: 0, frameWrite: 0, transpose: 0, tileWrite: 0, steps: 0, flush: 0 }
  const tileIndex = []
  const started = performance.now()
  for (let s = 0; s < N; s++) {
    if (pauseAt !== undefined && s === pauseAt) { postMessage({ event: 'paused', name, step: s }); await new Promise((r) => (paused = r)) }
    let t0 = performance.now()
    const base = rows * C
    gen(s, buffer, base)
    let t1 = performance.now(); t.gen += t1 - t0
    for (let c = 0; c < C; c++) {
      const v = buffer[base + c]
      if (v < min[c]) { min[c] = v; argmin[c] = s }
      if (v > max[c]) { max[c] = v; argmax[c] = s }
    }
    if (s === 0) for (let c = 0; c < C; c++) initial[c] = buffer[c]
    t0 = performance.now(); t.summary += t0 - t1
    stepRecs.setUint32(stepRecCount * 32, s, true); stepRecs.setFloat64(stepRecCount * 32 + 8, s * 0.01, true); stepRecCount++
    rows++
    const last = s === N - 1
    if (rows - chunkStart === S || rows === T || last) {
      t1 = performance.now()
      const view = buffer.subarray(chunkStart * C, rows * C)
      frames.write(view, { at: frameAt }); frameAt += view.byteLength
      stepsH.write(new Uint8Array(stepRecs.buffer, 0, stepRecCount * 32), { at: stepAt }); stepAt += stepRecCount * 32; stepRecCount = 0
      t0 = performance.now(); t.frameWrite += t0 - t1
      chunkStart = rows
    }
    if (rows === T || last) {
      for (let g0 = 0; g0 < C; g0 += G) {
        const gc = Math.min(G, C - g0)
        t1 = performance.now()
        const tile = new Float32Array(gc * rows)
        for (let r = 0; r < rows; r++) { const src = r * C + g0; for (let k = 0; k < gc; k++) tile[k * rows + r] = buffer[src + k] }
        t0 = performance.now(); t.transpose += t0 - t1
        tiles.write(tile, { at: tileAt }); tileIndex.push([g0, s + 1 - rows, rows, tileAt]); tileAt += tile.byteLength
        t1 = performance.now(); t.tileWrite += t1 - t0
      }
      rows = 0; chunkStart = 0
    }
  }
  for (let c = 0; c < C; c++) final[c] = buffer[((N - 1) % T) * C + c]
  const t0 = performance.now()
  let at = 0
  for (const a of [initial, final, min, max]) { summaryH.write(a, { at }); at += a.byteLength }
  for (const a of [argmin, argmax]) { summaryH.write(a, { at }); at += a.byteLength }
  for (const h of [frames, tiles, summaryH, stepsH]) h.flush()
  t.flush = performance.now() - t0
  for (const h of [frames, tiles, summaryH, stepsH]) h.close()
  // The index as JSON (the real store appends binary records; the spike only needs to find things).
  const idx = await (await dir.getFileHandle('index.json', { create: true })).createWritable()
  await idx.write(JSON.stringify({ C, N, S, T, G, tileIndex })); await idx.close()
  const total = performance.now() - started
  const bytes = frameAt + tileAt + at + stepAt
  return { C, N, S, T, G, totalMs: total, writerMs: total - t.gen, breakdownMs: t, bytesMB: bytes / MB, writerMBps: bytes / MB / ((total - t.gen) / 1000), stepsPerSecExclGen: N / ((total - t.gen) / 1000) }
}

// ---------------------------------------------------------------- OPFS reader

async function opfsRead({ name, frames: nFrames = 50, historyColumns = 10 }) {
  const dir = await runDir(name, false)
  const idx = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text())
  const { C, N, T, G } = idx
  const out = { C, N }
  const rnd = (n) => Math.floor(Math.random() * n)
  // Frames through a sync handle (reader owns the file) and through File.slice (no handle).
  const fh = await dir.getFileHandle('frames.dat')
  const h = await fh.createSyncAccessHandle()
  const row = new Float32Array(C)
  let t0 = performance.now()
  for (let i = 0; i < nFrames; i++) h.read(row, { at: rnd(N) * C * 4 })
  out.frameSyncMs = (performance.now() - t0) / nFrames
  // Sequential playback: every step in order.
  t0 = performance.now()
  for (let s = 0; s < Math.min(N, 500); s++) h.read(row, { at: s * C * 4 })
  out.playbackFramesPerSecSync = Math.min(N, 500) / ((performance.now() - t0) / 1000)
  h.close()
  const file = await fh.getFile()
  t0 = performance.now()
  for (let i = 0; i < nFrames; i++) { const at = rnd(N) * C * 4; new Float32Array(await file.slice(at, at + C * 4).arrayBuffer()) }
  out.frameSliceMs = (performance.now() - t0) / nFrames
  // A history of `historyColumns` random columns over every step, from the tiles.
  const cols = Array.from({ length: historyColumns }, () => rnd(C))
  const th = await (await dir.getFileHandle('tiles.dat')).createSyncAccessHandle()
  t0 = performance.now()
  const hist = cols.map(() => new Float32Array(N))
  let bytesRead = 0
  for (const [g0, first, rows, at] of idx.tileIndex) {
    const gc = Math.min(G, C - g0)
    for (let k = 0; k < cols.length; k++) {
      const c = cols[k]
      if (c < g0 || c >= g0 + gc) continue
      const seg = new Float32Array(rows)
      th.read(seg, { at: at + (c - g0) * rows * 4 }); bytesRead += rows * 4
      hist[k].set(seg, first)
    }
  }
  out.historySyncMs = performance.now() - t0
  out.historyBytesReadKB = bytesRead / 1024
  th.close()
  // Extents from the summary: max |value| over all columns.
  t0 = performance.now()
  const sum = new Float64Array(await (await (await dir.getFileHandle('summary.dat')).getFile()).arrayBuffer(), 0, 4 * C)
  let ext = 0
  for (let c = 0; c < C; c++) ext = Math.max(ext, Math.abs(sum[2 * C + c]), Math.abs(sum[3 * C + c]))
  out.extentsFromSummaryMs = performance.now() - t0
  // Check: tile history equals the frame values at a few steps.
  const fh2 = await (await dir.getFileHandle('frames.dat')).getFile()
  let ok = true
  for (const s of [0, N - 1, rnd(N)]) {
    const r = new Float32Array(await fh2.slice(s * C * 4, (s + 1) * C * 4).arrayBuffer())
    cols.forEach((c, k) => { if (r[c] !== hist[k][s]) ok = false })
  }
  out.tilesMatchFrames = ok
  out.maxAbs = ext
  return out
}

// While a writer holds its handles: what can another worker do with the file?
async function liveRead({ name }) {
  const dir = await runDir(name, false)
  const fh = await dir.getFileHandle('frames.dat')
  const out = {}
  try { const f = await fh.getFile(); out.getFileSize = f.size; const b = await f.slice(0, Math.min(f.size, 4096)).arrayBuffer(); out.getFileSliceRead = 'ok ' + b.byteLength + ' bytes' } catch (e) { out.getFileSliceRead = errName(e) }
  for (const mode of [undefined, 'read-only', 'readwrite-unsafe']) {
    const key = 'syncHandle_' + (mode ?? 'default')
    try {
      const h = mode ? await fh.createSyncAccessHandle({ mode }) : await fh.createSyncAccessHandle()
      const b = new Uint8Array(16); const n = h.read(b, { at: 0 }); out[key] = `ok, read ${n} bytes` + (h.mode ? ` (mode ${h.mode})` : ''); h.close()
    } catch (e) { out[key] = errName(e) }
  }
  return out
}

async function cleanup() {
  const root = await navigator.storage.getDirectory()
  try { await root.removeEntry('spike-runs', { recursive: true }) } catch { /* none */ }
  return navigator.storage.estimate ? await navigator.storage.estimate() : null
}

// ---------------------------------------------------------------- IndexedDB path (today's design: f64 rows, ~1 MB blocks, a storage worker)

async function idbWrite({ columns: C, steps: N, port }) {
  const stride = 1 + C
  const gen = makeGenerator(C)
  const FLUSH = 1 * MB, BUDGET = 8 * MB
  const rowsPerBlock = Math.max(1, Math.ceil(FLUSH / (stride * 8)))
  const acks = []; let inFlight = 0, block = 0, genMs = 0
  port.onmessage = (e) => { const a = acks.shift(); if (a) { inFlight -= a.bytes; a.resolve(e.data) } }
  const started = performance.now()
  let ackPromise = Promise.resolve()
  for (let s0 = 0; s0 < N; s0 += rowsPerBlock) {
    const n = Math.min(rowsPerBlock, N - s0)
    const data = new Float64Array(n * stride)
    const g0 = performance.now()
    for (let r = 0; r < n; r++) { data[r * stride] = (s0 + r) * 0.01; gen(s0 + r, data, r * stride + 1) }
    genMs += performance.now() - g0
    const bytes = data.byteLength
    ackPromise = new Promise((resolve) => acks.push({ bytes, resolve }))
    inFlight += bytes
    port.postMessage({ cmd: 'put', block: { blockIndex: block++, firstSample: s0, sampleCount: n, data: data.buffer } }, [data.buffer])
    if (inFlight > BUDGET) await ackPromise
  }
  await ackPromise
  while (acks.length) await new Promise((r) => setTimeout(r, 5))
  const total = performance.now() - started
  const bytesMB = N * stride * 8 / MB
  return { C, N, rowsPerBlock, totalMs: total, writerMs: total - genMs, bytesMB, writerMBps: bytesMB / ((total - genMs) / 1000), stepsPerSecExclGen: N / ((total - genMs) / 1000) }
}

// The storage side of the IndexedDB path, and its reads (today's queryBlock / queryColumns / queryRunExtents).
let db = null
function idbOpen() {
  if (db) return Promise.resolve(db)
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('opfs-spike-idb', 1)
    req.onupgradeneeded = () => {
      const d = req.result
      const s = d.createObjectStore('responseBlocks', { keyPath: 'blockIndex' })
      s.createIndex('byFirstSample', 'firstSample')
      d.createObjectStore('blockTimes', { keyPath: 'blockIndex' })
    }
    req.onsuccess = () => resolve((db = req.result)); req.onerror = () => reject(req.error)
  })
}
const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error) })
const reqDone = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })

async function idbServe({ port, columns: C }) {
  const d = await idbOpen()
  const stride = 1 + C
  port.onmessage = async (e) => {
    const { block } = e.data
    const tx = d.transaction(['responseBlocks', 'blockTimes'], 'readwrite', { durability: 'relaxed' })
    tx.objectStore('responseBlocks').put(block)
    const view = new Float64Array(block.data), times = new Float64Array(block.sampleCount)
    for (let i = 0; i < block.sampleCount; i++) times[i] = view[i * stride]
    tx.objectStore('blockTimes').put({ blockIndex: block.blockIndex, firstSample: block.firstSample, sampleCount: block.sampleCount, pseudoTime: times.buffer })
    await done(tx)
    port.postMessage({ ack: block.blockIndex })
  }
  return 'serving'
}

async function idbRead({ columns: C, steps: N, frames: nFrames = 50, historyColumns = 10 }) {
  const d = await idbOpen()
  const stride = 1 + C, out = {}
  const rnd = (n) => Math.floor(Math.random() * n)
  let t0 = performance.now()
  for (let i = 0; i < nFrames; i++) {
    const step = rnd(N)
    const tx = d.transaction('responseBlocks', 'readonly')
    const cur = await reqDone(tx.objectStore('responseBlocks').index('byFirstSample').openCursor(IDBKeyRange.upperBound(step), 'prev'))
    const b = cur.value
    new Float64Array(b.data, (step - b.firstSample) * stride * 8, stride)
  }
  out.frameMs = (performance.now() - t0) / nFrames
  const cols = Array.from({ length: historyColumns }, () => 1 + rnd(C))
  t0 = performance.now()
  const hist = cols.map(() => new Float64Array(N))
  await new Promise((resolve, reject) => {
    const req = d.transaction('responseBlocks', 'readonly').objectStore('responseBlocks').openCursor()
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const cur = req.result
      if (!cur) return resolve()
      const b = cur.value, v = new Float64Array(b.data)
      for (let i = 0; i < b.sampleCount; i++) for (let k = 0; k < cols.length; k++) hist[k][b.firstSample + i] = v[i * stride + cols[k]]
      cur.continue()
    }
  })
  out.historyMs = performance.now() - t0
  t0 = performance.now()
  let ext = 0
  await new Promise((resolve, reject) => {
    const req = d.transaction('responseBlocks', 'readonly').objectStore('responseBlocks').openCursor()
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const cur = req.result
      if (!cur) return resolve()
      const b = cur.value, v = new Float64Array(b.data)
      for (let i = 0; i < b.sampleCount; i++) for (let c = 1; c < stride; c++) { const a = Math.abs(v[i * stride + c]); if (a > ext) ext = a }
      cur.continue()
    }
  })
  out.extentsScanMs = performance.now() - t0
  out.maxAbs = ext
  return out
}

async function idbCleanup() {
  if (db) { db.close(); db = null }
  await new Promise((resolve) => { const r = indexedDB.deleteDatabase('opfs-spike-idb'); r.onsuccess = r.onerror = r.onblocked = resolve })
  return 'deleted'
}

const handlers = { features, opfsWrite, opfsRead, liveRead, cleanup, idbWrite, idbServe, idbRead, idbCleanup }

onmessage = async (e) => {
  const { id, cmd, args = {} } = e.data
  if (cmd === 'resume') { paused?.(); paused = null; return }
  if (e.ports?.length) args.port = e.ports[0]
  try { postMessage({ id, ok: true, result: await handlers[cmd](args) }) } catch (err) { postMessage({ id, ok: false, error: errName(err) }) }
}
