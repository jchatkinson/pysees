import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import buildInfo from '@/app/carapace/wasm/build-info.json'
import { disconnect, engineMismatch, forget, pairFromLink, reconnect, startCompanionClient, useCompanion } from './client'
import { useAgent } from '@/app/lib/llm/agentState'
import type { CompanionInfo } from './protocol'

const info = (carapace: Partial<NonNullable<CompanionInfo['carapace']>> | null): CompanionInfo => ({
  name: 'pysees-mcp', version: '0', protocol: 1, roles: ['runner'], root: '/r', cores: 8, maxRuns: 1,
  carapace: carapace && { path: '/c', release: null, commit: null, engineVersion: '0', storeVersion: 1, features: ['store'], ...carapace },
})

describe('engine match', () => {
  const wasm = buildInfo as { release: string | null; commit: string | null }
  it('needs the bundled wasm’s release, or for development builds its commit', () => {
    expect(engineMismatch(null)).toMatch(/No companion/)
    expect(engineMismatch(info(null))).toBeTruthy()
    if (wasm.release) {
      expect(engineMismatch(info({ release: wasm.release }))).toBeNull()
      expect(engineMismatch(info({ release: 'v0.0.0' }))).toMatch(/needs/)
    } else {
      expect(engineMismatch(info({ commit: wasm.commit }))).toBeNull()
      expect(engineMismatch(info({ commit: 'f'.repeat(40) }))).toMatch(/Rebuild/)
      expect(engineMismatch(info({ release: 'v1.0.0' }))).toMatch(/development/)
      expect(engineMismatch(info({ commit: wasm.commit, storeVersion: 2 }))).toMatch(/store version/)
    }
  })
})

describe('update notice', () => {
  it('compares versions numerically', async () => {
    const { older, updateNotice } = await import('./latest')
    expect(older('0.1.9', '0.1.10')).toBe(true)
    expect(older('0.2.0', '0.1.10')).toBe(false)
    expect(older('0.1.1', '0.1.1')).toBe(false)
    expect(updateNotice('0.1.1', '0.1.2')).toMatch(/0\.1\.2 is available/)
    expect(updateNotice('0.1.2', '0.1.2')).toBeNull()
    expect(updateNotice(undefined, '0.1.2')).toBeNull()
  })
})

describe('pairing', () => {
  // The tests run as the dev Studio: ports 47620–47629, paired without asking.
  const token = 'a'.repeat(24), KEY = 'pysees.companion'
  const saved = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown
  class Socket {
    static OPEN = 1
    static all: Socket[] = []
    readyState = 0; closed = false
    onopen: (() => Promise<void>) | null = null; onclose: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null
    url: string
    constructor(url: string) { this.url = url; Socket.all.push(this) }
    /** Accepts the connection and answers hello and runs. */
    async open() { this.readyState = 1; await this.onopen?.() }
    send(text: string) {
      const m = JSON.parse(text) as { id: number; type: string }
      const result = m.type === 'hello' ? { ...info(null), channel: 'dev' } : []
      this.onmessage?.({ data: JSON.stringify({ type: 'reply', id: m.id, ok: true, result }) })
    }
    close() { this.closed = true; this.onclose?.() }
  }
  const last = () => Socket.all[Socket.all.length - 1]
  const state = () => useCompanion.getState()

  beforeEach(() => {
    vi.useFakeTimers()
    const m = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) })
    vi.stubGlobal('location', { hash: '', pathname: '/studio', search: '' })
    vi.stubGlobal('WebSocket', Socket)
    vi.stubGlobal('fetch', () => Promise.reject(new Error('no dev companion')))
    Socket.all = []
    forget()
  })
  afterEach(() => { forget(); vi.useRealTimers(); vi.unstubAllGlobals() })

  const paired = async () => { expect(pairFromLink(`http://localhost:5173/studio#pair=47620.${token}`)).toBe(true); await last().open(); expect(state().status).toBe('paired') }

  it('takes a pasted link or its code, and nothing else', () => {
    expect(pairFromLink('hello')).toBe(false)
    expect(pairFromLink('https://pysees.app/studio')).toBe(false)
    expect(Socket.all).toHaveLength(0)
    expect(pairFromLink(` 47621.${token} `)).toBe(true)
    expect(last().url).toBe('ws://127.0.0.1:47621/control')
    expect(pairFromLink(`https://pysees.app/studio#pair=47610.${token}`)).toBe(true) // a link, but the other channel's
    expect(state().error).toMatch(/release companion/)
    expect(Socket.all).toHaveLength(1)
  })

  it('disconnects, across a reload, and reconnects without a new link', async () => {
    await paired()
    useAgent.setState({ clients: ['Claude'] })
    disconnect()
    expect(last().closed).toBe(true)
    expect(state()).toMatchObject({ status: 'off', saved: 47620 })
    expect(useAgent.getState().clients).toEqual([])
    startCompanionClient()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(Socket.all).toHaveLength(1)
    reconnect()
    await last().open()
    expect(state().status).toBe('paired')
    expect(saved()).toEqual({ port: 47620, token }) // connects by itself on the next load
  })

  it('keeps the pairing when another tab takes the companion, and can take it back', async () => {
    await paired()
    last().onmessage?.({ data: JSON.stringify({ type: 'replaced' }) })
    expect(state()).toMatchObject({ status: 'off', saved: 47620, error: 'Another tab is using the companion.' })
    expect(saved()).toEqual({ port: 47620, token })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(Socket.all).toHaveLength(1) // the tabs don't fight over it
    reconnect()
    await last().open()
    expect(state()).toMatchObject({ status: 'paired', error: null })
  })

  it('forgets the pairing only when asked', async () => {
    await paired()
    forget()
    expect(state()).toMatchObject({ status: 'off', saved: null })
    expect(saved()).toBeNull()
  })
})
