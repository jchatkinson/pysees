/* eslint-disable @typescript-eslint/no-explicit-any -- JSON replies are read by path in assertions */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { startCompanion, type Companion } from '../src/companion.ts'
import { remoteAgent, serveMcp } from '../src/mcp.ts'
import BUNDLED from '../src/tools.json' with { type: 'json' }
import type { AgentTool, ControlMessage } from '@/app/lib/companion/protocol.ts'

const ORIGIN = 'http://localhost:5173'
const TOKEN = 'test-token-0123456789abcdef'
const until = async (f: () => boolean, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)) } }
const TOOL: AgentTool = { name: 'echo', description: 'Echoes its arguments back.', inputSchema: { type: 'object' } }

/** A paired tab that takes agent calls and echoes them. */
async function tab(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/control`, { headers: { Origin: ORIGIN } } as never)
  const pushed: ControlMessage[] = []
  let next = 1
  const pending = new Map<number, (m: ControlMessage) => void>()
  const request = (body: Record<string, unknown>) => new Promise<ControlMessage>((ok) => { const id = next++; pending.set(id, ok); ws.send(JSON.stringify({ ...body, id })) })
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ControlMessage
    if (m.type === 'reply') return pending.get(m.id)?.(m)
    pushed.push(m)
    if (m.type === 'agentCall') void request({ type: 'agentResult', callId: m.callId, result: { content: [{ type: 'text', text: JSON.stringify(m.name === 'report' ? { markdown: '# Report' } : { name: m.name, args: m.args, client: m.client }) }] } })
  }
  await new Promise<void>((ok) => { ws.onopen = () => ok() })
  await request({ type: 'hello', token: TOKEN, protocol: 1, studioVersion: 't' })
  await request({ type: 'agentTools', tools: [TOOL] })
  return { ws, pushed }
}

/** An MCP client over in-memory stdio. */
function mcpClient(connect: Parameters<typeof serveMcp>[0]['connect'], opened: string[] = []) {
  const input = new PassThrough(), output = new PassThrough()
  const replies = new Map<number, any>(), notes: any[] = []
  let buf = ''
  output.setEncoding('utf8')
  output.on('data', (c: string) => { buf += c; for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) { const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1); if (m.id !== undefined) replies.set(m.id, m); else notes.push(m) } })
  const served = serveMcp({ connect, version: 't', pairUrl: 'http://pair', input, output, openUrl: (u) => opened.push(u) })
  let id = 0
  const rpc = async (method: string, params?: unknown) => { const n = ++id; input.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); await until(() => replies.has(n)); return replies.get(n) }
  return { rpc, notes, end: () => { input.end(); return served } }
}

describe('MCP', () => {
  let dir: string, c: Companion
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pysees-mcp-'))
    c = await startCompanion({ root: dir, token: TOKEN, origins: [ORIGIN], port: 0 })
  })
  afterEach(async () => { await c.close(); rmSync(dir, { recursive: true, force: true }) })

  it('lists the bundled tools before a tab connects, and says how to connect one when called', async () => {
    const m = mcpClient((client) => remoteAgent(c.port, TOKEN, client))
    const init = await m.rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'Test Desktop' }, capabilities: {} })
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'pysees' }, capabilities: { tools: { listChanged: true } } })
    const list = await m.rpc('tools/list')
    expect(list.result.tools.map((t: AgentTool) => t.name)).toEqual([...BUNDLED.map((t) => t.name), 'open_studio'])
    const r = await m.rpc('tools/call', { name: 'status', arguments: {} })
    expect(r.result.isError).toBe(true)
    expect(r.result.content[0].text).toMatch(/No PySees Studio tab is connected/)
    expect((await m.rpc('nope')).error.code).toBe(-32601)
    expect((await m.rpc('prompts/list')).result.prompts.map((p: { name: string }) => p.name)).toContain('check-model')
    expect((await m.rpc('prompts/get', { name: 'build-from-description', arguments: { description: 'a portal frame' } })).result.messages[0].content.text).toMatch(/a portal frame/)
    expect((await m.rpc('prompts/get', { name: 'build-from-description' })).error.code).toBe(-32602)
    await m.end()
  })

  it('relays calls to the tab from another process\'s link and from the companion\'s own', async () => {
    const t = await tab(c.port)
    for (const connect of [(client: string) => remoteAgent(c.port, TOKEN, client), async (client: string) => c.agent(client)]) {
      const m = mcpClient(connect)
      await m.rpc('initialize', { protocolVersion: '2099-01-01', clientInfo: { name: 'Test Desktop' } })
      expect((await m.rpc('tools/list')).result.tools.map((x: AgentTool) => x.name)).toEqual(['echo', 'open_studio'])
      const r = await m.rpc('tools/call', { name: 'echo', arguments: { a: 1 } })
      expect(JSON.parse(r.result.content[0].text)).toEqual({ name: 'echo', args: { a: 1 }, client: 'Test Desktop' })
      await until(() => t.pushed.some((p) => p.type === 'agents' && p.clients.includes('Test Desktop')))
      await m.end()
    }
    t.ws.close()
  })

  it('tells clients when the tools change, and open_studio opens the pairing link only without a tab', async () => {
    const opened: string[] = []
    const m = mcpClient((client) => remoteAgent(c.port, TOKEN, client), opened)
    await m.rpc('initialize', { clientInfo: { name: 'X' } })
    await m.rpc('tools/call', { name: 'open_studio', arguments: {} })
    expect(opened).toEqual(['http://pair'])
    const t = await tab(c.port)
    await until(() => m.notes.some((n) => n.method === 'notifications/tools/list_changed'))
    await m.rpc('tools/call', { name: 'open_studio', arguments: {} })
    expect(opened).toHaveLength(1)
    t.ws.close()
    await m.end()
  })

  it('reads a ground motion file and writes a saved report on this computer, not in the tab', async () => {
    const t = await tab(c.port)
    const m = mcpClient(async (client) => c.agent(client))
    await m.rpc('initialize', { clientInfo: { name: 'X' } })
    writeFileSync(join(dir, 'rec.at2'), 'NPTS= 2, DT= .01\n0.1 0.2\n')
    const r = await m.rpc('tools/call', { name: 'ground_motion', arguments: { file: join(dir, 'rec.at2') } })
    expect(JSON.parse(r.result.content[0].text).args.text).toMatch(/NPTS= 2/)
    expect((await m.rpc('tools/call', { name: 'ground_motion', arguments: { file: join(dir, 'missing.at2') } })).result).toMatchObject({ isError: true })
    const s = await m.rpc('tools/call', { name: 'report', arguments: { saveTo: join(dir, 'report.md') } })
    expect(JSON.parse(s.result.content[0].text)).toMatchObject({ saved: join(dir, 'report.md'), bytes: 8 })
    expect(readFileSync(join(dir, 'report.md'), 'utf8')).toBe('# Report')
    t.ws.close()
    await m.end()
  })

  it('answers requests that arrive just before stdin closes', async () => {
    const input = new PassThrough(), output = new PassThrough()
    let out = ''
    output.setEncoding('utf8'); output.on('data', (s: string) => { out += s })
    const served = serveMcp({ connect: (client) => remoteAgent(c.port, TOKEN, client), version: 't', pairUrl: 'http://pair', input, output })
    input.end(['initialize', 'tools/list'].map((method, i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, method, params: { protocolVersion: '2025-06-18', clientInfo: { name: 'pipe' } } }) + '\n').join(''))
    await served
    expect(out.trim().split('\n').map((l) => JSON.parse(l).id).sort()).toEqual([1, 2])
  })

  it('refuses an agent connection with a browser origin or a wrong token', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${c.port}/agent`, { headers: { Origin: ORIGIN } } as never)
    await expect(new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error('refused')) })).rejects.toThrow('refused')
    await expect(remoteAgent(c.port, 'wrong-token-0123456789abcdef', 'x')).rejects.toThrow('bad token')
  })
})
