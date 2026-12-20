/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { startCompanion, type Companion } from '../src/companion.ts'
import { bundledCarapace, expandPath, STORE_FILES } from '../src/runner.ts'
import { STORE_FILES as APP_STORE_FILES } from '@/app/lib/resultsStore/reader.ts'
import { portChannel, type ControlMessage, type NativeRun } from '@/app/lib/companion/protocol.ts'

const ORIGIN = 'http://localhost:5173'
const FAKE = join(import.meta.dirname, 'fake-carapace.mjs')
const TOKEN = 'test-token-0123456789abcdef'

/** A control-socket client: requests by id, unrequested messages collected. */
async function connect(port: number, origin = ORIGIN) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/control`, { headers: { Origin: origin } } as never)
  const pending = new Map<number, (m: ControlMessage) => void>()
  const pushed: ControlMessage[] = []
  let next = 1
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ControlMessage
    if (m.type === 'reply') pending.get(m.id)?.(m); else pushed.push(m)
  }
  await new Promise<void>((ok, fail) => { ws.onopen = () => ok(); ws.onerror = () => fail(new Error('refused')) })
  const request = (body: Record<string, unknown>) => new Promise<ControlMessage>((ok) => { const id = next++; pending.set(id, ok); ws.send(JSON.stringify({ ...body, id })) })
  return { ws, request, pushed }
}

const until = async (f: () => boolean, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)) } }

describe('companion', () => {
  let dir: string, c: Companion
  beforeEach(async () => {
    chmodSync(FAKE, 0o755)
    dir = mkdtempSync(join(tmpdir(), 'pysees-mcp-'))
    c = await startCompanion({ root: dir, token: TOKEN, origins: [ORIGIN], carapace: FAKE, port: 0 })
  })
  afterEach(async () => { await c.close(); rmSync(dir, { recursive: true, force: true }) })

  it('serves the store files PySees reads', () => {
    expect(STORE_FILES).toEqual([...APP_STORE_FILES])
  })

  it('answers whoami and finds the binary', async () => {
    const who = await (await fetch(`http://127.0.0.1:${c.port}/whoami`)).json()
    expect(who).toMatchObject({ name: 'pysees-mcp', protocol: 1 })
    expect(c.info.carapace?.release).toBe('v0.0.0-test')
  })

  it('refuses other origins and a wrong token', async () => {
    await expect(connect(c.port, 'https://evil.example')).rejects.toThrow()
    const t = await connect(c.port)
    const r = await t.request({ type: 'hello', token: 'wrong', protocol: 1, studioVersion: 't' })
    expect(r).toMatchObject({ ok: false })
    await until(() => t.ws.readyState === WebSocket.CLOSED)
    const ok = await connect(c.port)
    const hello = await ok.request({ type: 'runs' })
    expect(hello).toMatchObject({ ok: false }) // nothing before hello
  })

  it('runs, reports progress and status, serves the store, deletes', async () => {
    const t = await connect(c.port)
    expect(await t.request({ type: 'hello', token: TOKEN, protocol: 1, studioVersion: 't' })).toMatchObject({ ok: true, result: { roles: ['runner', 'agent'] } })
    const started = await t.request({ type: 'runStart', runId: 'r1', input: { steps: 20 }, info: { run: { runId: 'r1' } }, project: '# project', inputHash: 'h', threads: 4, precision: 'f32', label: 'test' })
    expect(started).toMatchObject({ ok: true, result: { runId: 'r1', status: 'queued', hasProject: true } })
    const status = () => t.pushed.filter((m): m is Extract<ControlMessage, { type: 'runStatus' }> => m.type === 'runStatus').map((m) => m.run.status)
    await until(() => status().includes('complete'))
    expect(status()).toEqual(['running', 'complete'])
    const progress = t.pushed.filter((m) => m.type === 'progress')
    expect(progress.length).toBe(20)
    expect((progress[19] as { record: { done: boolean } }).record.done).toBe(true)
    const runs = (await t.request({ type: 'runs' })) as { result: NativeRun[] }
    expect(runs.result[0]).toMatchObject({ runId: 'r1', status: 'complete', threads: 4, label: 'test', storeBytes: expect.any(Number) })

    // The data socket: a ticket, then sizes and byte reads; nothing outside the run's files.
    const ticket = ((await t.request({ type: 'dataTicket' })) as { result: string }).result
    const data = new WebSocket(`ws://127.0.0.1:${c.port}/data?ticket=${ticket}`, { headers: { Origin: ORIGIN } } as never)
    data.binaryType = 'arraybuffer'
    const replies: unknown[] = []
    data.onmessage = (e) => replies.push(typeof e.data === 'string' ? JSON.parse(e.data) : new Uint8Array(e.data))
    await new Promise<void>((ok) => { data.onopen = () => ok() })
    data.send(JSON.stringify({ id: 1, runId: 'r1', file: 'steps.dat', size: true }))
    data.send(JSON.stringify({ id: 2, runId: 'r1', file: 'steps.dat', at: 32, length: 32 }))
    data.send(JSON.stringify({ id: 3, runId: 'r1', file: '../../etc/passwd', at: 0, length: 4 }))
    data.send(JSON.stringify({ id: 4, runId: '../r1', file: 'steps.dat', at: 0, length: 4 }))
    data.send(JSON.stringify({ id: 5, runId: 'r1', file: 'steps.dat', at: 32 * 20, length: 4 }))
    await until(() => replies.length === 5)
    // Replies may come in any order: matched by id.
    const byId = new Map(replies.map((r) => [r instanceof Uint8Array ? new DataView(r.buffer).getUint32(0, true) : (r as { id: number }).id, r]))
    expect(byId.get(1)).toEqual({ id: 1, size: 32 * 20 })
    expect([...(byId.get(2) as Uint8Array).subarray(4)]).toEqual(Array(32).fill(2))
    expect([3, 4, 5].map((id) => typeof (byId.get(id) as { error?: string }).error)).toEqual(['string', 'string', 'string'])
    data.close()
    // A ticket works once.
    await expect(new Promise((ok, fail) => { const w = new WebSocket(`ws://127.0.0.1:${c.port}/data?ticket=${ticket}`, { headers: { Origin: ORIGIN } } as never); w.onopen = ok; w.onerror = fail })).rejects.toBeTruthy()

    const disk = (await t.request({ type: 'disk' })) as { result: { free: number; total: number } }
    expect(disk.result.free).toBeGreaterThan(0)
    expect(disk.result.total).toBeGreaterThanOrEqual(disk.result.free)
    expect(await t.request({ type: 'runDelete', runId: 'r1' })).toMatchObject({ ok: true })
    expect(existsSync(join(dir, 'runs', 'r1'))).toBe(false)
  })

  it('cancels, reports a failure, and queues past the limit', async () => {
    const t = await connect(c.port)
    await t.request({ type: 'hello', token: TOKEN, protocol: 1, studioVersion: 't' })
    const base = { info: {}, project: null, inputHash: 'h', threads: 1, precision: 'f32' }
    await t.request({ type: 'runStart', runId: 'slow', input: { steps: 1000, stepMs: 20 }, ...base })
    await t.request({ type: 'runStart', runId: 'bad', input: { steps: 10, fail: true }, ...base })
    const statusOf = (id: string) => t.pushed.filter((m): m is Extract<ControlMessage, { type: 'runStatus' }> => m.type === 'runStatus' && m.run.runId === id).map((m) => m.run)
    await until(() => statusOf('slow').some((r) => r.status === 'running'))
    expect(statusOf('bad')).toEqual([]) // queued behind 'slow' (one run at a time)
    expect(await t.request({ type: 'runDelete', runId: 'slow' })).toMatchObject({ ok: false })
    await t.request({ type: 'runCancel', runId: 'slow' })
    await until(() => statusOf('slow').some((r) => r.status === 'cancelled'))
    await until(() => statusOf('bad').some((r) => r.status === 'failed'))
    expect(statusOf('bad').at(-1)?.error).toContain('diverged')
  })

  it('marks a run left running by a companion that is gone as interrupted', async () => {
    const t = await connect(c.port)
    await t.request({ type: 'hello', token: TOKEN, protocol: 1, studioVersion: 't' })
    await t.request({ type: 'runStart', runId: 'orphan', input: { steps: 5 }, info: {}, project: null, inputHash: 'h', threads: 1, precision: 'f32' })
    await until(() => t.pushed.some((m) => m.type === 'runStatus' && m.run.status === 'complete'))
    // Pretend it was running under a dead pid.
    const { writeFileSync, readFileSync } = await import('node:fs')
    const path = join(dir, 'runs', 'orphan', 'run.json')
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), status: 'running', pid: 2 ** 22 + 12345 }))
    await c.close()
    c = await startCompanion({ root: dir, token: TOKEN, origins: [ORIGIN], carapace: FAKE, port: 0 })
    expect((await c.runner.list())[0]).toMatchObject({ runId: 'orphan', status: 'interrupted' })
  })
})

describe('channels', () => {
  it('a dev companion says so, listens on the dev ports and writes then removes its pairing file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pysees-mcp-')), pairFile = join(dir, 'cfg', 'pair.json')
    const c = await startCompanion({ root: dir, token: TOKEN, origins: [ORIGIN], carapace: FAKE, channel: 'dev', build: 'abc1234.deadbeef', pairFile })
    try {
      expect(portChannel(c.port)).toBe('dev')
      const who = await (await fetch(`http://127.0.0.1:${c.port}/whoami`)).json()
      expect(who).toMatchObject({ channel: 'dev', build: 'abc1234.deadbeef' })
      expect(JSON.parse(readFileSync(pairFile, 'utf8'))).toEqual({ port: c.port, token: TOKEN, build: 'abc1234.deadbeef' })
    } finally { await c.close() }
    expect(existsSync(pairFile)).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })

  it('release companions report the release channel and their version as the build', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pysees-mcp-'))
    const c = await startCompanion({ root: dir, token: TOKEN, origins: [ORIGIN], carapace: FAKE, port: 0 })
    try { expect(await (await fetch(`http://127.0.0.1:${c.port}/whoami`)).json()).toMatchObject({ channel: 'release', build: c.info.version }) } finally { await c.close(); rmSync(dir, { recursive: true, force: true }) }
  })

  it('port ranges do not overlap', () => {
    expect(portChannel(47610)).toBe('release'); expect(portChannel(47619)).toBe('release')
    expect(portChannel(47620)).toBe('dev'); expect(portChannel(47629)).toBe('dev'); expect(portChannel(47630)).toBeNull()
  })
})

describe('finding Carapace', () => {
  it('expands ~, %VAR% and $VAR in a typed path', () => {
    process.env.PYSEES_TEST_DIR = '/opt/x'
    expect(expandPath('%PYSEES_TEST_DIR%/carapace')).toBe('/opt/x/carapace')
    expect(expandPath('%pysees_test_dir%/carapace')).toBe('/opt/x/carapace')
    expect(expandPath('"${PYSEES_TEST_DIR}/carapace"')).toBe('/opt/x/carapace')
    expect(expandPath('~/carapace')).toBe(join(homedir(), 'carapace'))
    expect(expandPath('%NOT_SET_HERE%/c')).toBe('%NOT_SET_HERE%/c')
  })

  it("uses the extension's own Carapace for this platform, made runnable", () => {
    const dir = mkdtempSync(join(tmpdir(), 'pysees-ext-')), sub = join(dir, 'carapace', `${process.platform}-${process.arch}`)
    mkdirSync(sub, { recursive: true })
    const exe = join(sub, process.platform === 'win32' ? 'carapace.exe' : 'carapace')
    writeFileSync(exe, '', { mode: 0o644 })
    try {
      expect(bundledCarapace(join(dir, 'pysees-mcp.cjs'))).toBe(exe)
      if (process.platform !== 'win32') expect(statSync(exe).mode & 0o111).not.toBe(0)
      expect(bundledCarapace(join(tmpdir(), 'elsewhere', 'pysees-mcp.cjs'))).toBeNull()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
