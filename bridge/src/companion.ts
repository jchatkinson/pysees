/// <reference types="node" />
// The companion (plan §5): an HTTP server on 127.0.0.1 with two websockets for the paired Studio tab.
//   GET /whoami           { name, version, protocol }
//   /control  (websocket) hello with the pairing token first; then runs, progress, status
//   /data?ticket=…        byte reads of run files for the tab's results worker
//   /agent    (websocket) local MCP processes (no browser origin; the saved token): tool calls relayed to the tab
import { createServer, type Server } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, open, readFile, rm, statfs, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { cpus } from 'node:os'
import { spawn } from 'node:child_process'
import { acceptWebSocket, refuseUpgrade, type WebSocketLike } from './ws.ts'
import { carapaceVersion, findCarapace, Runner } from './runner.ts'
import { channelFirstPort, PORT_COUNT, PROTOCOL_VERSION, type Channel, type AgentCallResult, type AgentMessage, type AgentRequest, type AgentTool, type CarapaceBinary, type CompanionInfo, type ControlMessage, type ControlRequest, type DataRequest, type RunStartParams, type WhoAmI } from '../../src/app/lib/companion/protocol.ts'
import BUNDLED_TOOLS from './tools.json' with { type: 'json' }
import PACKAGE from '../package.json' with { type: 'json' }

export const VERSION: string = PACKAGE.version

export interface CompanionOptions {
  root: string
  token: string
  /** Origins allowed to connect (exact match). */
  origins: string[]
  carapace?: string
  /** Where else to look for Carapace after PATH. */
  carapaceFallbacks?: string[]
  /** A Carapace dev build (`release: null`) only with this. */
  dev?: boolean
  /** The channel's ports (default release). */
  channel?: Channel
  /** What `/whoami` reports as the build (default: the version). */
  build?: string
  /** Where to write `{ port, token, build }` once listening (dev: the Vite dev server reads it); removed on close if still ours. */
  pairFile?: string
  port?: number
  maxRuns?: number
  log?: (line: string) => void
}

export interface Companion {
  server: Server
  port: number
  info: CompanionInfo
  runner: Runner
  /** An agent in this process (the MCP server hosting the companion). */
  agent(client: string): AgentLink
  close(): Promise<void>
}

/** What the MCP server talks to: the companion in-process, or one running elsewhere over `/agent`. */
export interface AgentLink {
  tools(): Promise<AgentTool[]>
  call(name: string, args: unknown): Promise<AgentCallResult>
  onToolsChanged(f: () => void): void
  /** Whether a Studio tab is connected and taking calls. */
  tab(): Promise<boolean>
  close(): void
}

/** Calls wait this long for the tab (a run waits up to ten minutes inside a call). */
const CALL_TIMEOUT_MS = 11 * 60_000
export const NO_TAB = 'No PySees Studio tab is connected. Ask the user to open PySees Studio in their browser (the tab connects to this companion once paired), or call open_studio, then try again.'
const errorResult = (text: string): AgentCallResult => ({ content: [{ type: 'text', text }], isError: true })

function sameToken(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export async function startCompanion(o: CompanionOptions): Promise<Companion> {
  const log = o.log ?? (() => {})
  let carapace: CarapaceBinary | null = null, reason: string | undefined
  const path = findCarapace(o.carapace, o.carapaceFallbacks)
  if (!path) reason = 'No Carapace binary found (--carapace, PYSEES_CARAPACE or carapace on PATH).'
  else {
    try {
      carapace = await carapaceVersion(path)
      if (!carapace.release && !o.dev) { reason = `${path} is a development build: start the companion with --dev to use it.`; carapace = null }
      else if (!carapace.features.includes('store')) { reason = `${path} has no results store (Carapace too old).`; carapace = null }
    } catch (e) { reason = `${path} version failed: ${e}` }
  }
  const channel = o.channel ?? 'release', build = o.build ?? VERSION
  const info: CompanionInfo = { name: 'pysees-mcp', version: VERSION, protocol: PROTOCOL_VERSION, channel, build, roles: ['runner', 'agent'], carapace, reason, root: o.root, cores: cpus().length, maxRuns: o.maxRuns ?? 1 }

  // Agents: tool calls go to the paired tab, which runs them on its project.
  let tabTools: AgentTool[] | null = null
  const clients = new Map<object, string>()
  const toolsListeners = new Set<() => void>()
  const calls = new Map<number, { done: (r: AgentCallResult) => void; timer: ReturnType<typeof setTimeout> }>()
  let nextCall = 1
  const toolsNow = () => tabTools ?? (BUNDLED_TOOLS as AgentTool[])
  const sendAgents = () => send({ type: 'agents', clients: [...clients.values()] })
  const endCalls = (why: string) => { for (const [, c] of calls) { clearTimeout(c.timer); c.done(errorResult(why)) } calls.clear() }
  function agentCall(name: string, args: unknown, client: string): Promise<AgentCallResult> {
    if (!tab?.open || !tabTools) return Promise.resolve(errorResult(NO_TAB))
    const callId = nextCall++
    return new Promise((done) => {
      const timer = setTimeout(() => { calls.delete(callId); done(errorResult(`${name}: the tab did not answer in ${CALL_TIMEOUT_MS / 60000} minutes.`)) }, CALL_TIMEOUT_MS)
      calls.set(callId, { done, timer })
      send({ type: 'agentCall', callId, name, args, client })
    })
  }
  function addAgent(handle: object, client: string) { clients.set(handle, client); log(`agent ${client} connected`); sendAgents() }
  function dropAgent(handle: object) { const c = clients.get(handle); if (clients.delete(handle)) { log(`agent ${c} disconnected`); sendAgents() } }

  let tab: WebSocketLike | null = null
  const watched = new Set<string>()
  const tickets = new Map<string, number>()
  const send = (msg: ControlMessage) => { if (tab?.open) tab.send(JSON.stringify(msg)) }
  const runner = new Runner(o.root, carapace?.path ?? null, info.maxRuns, {
    status: (run) => send({ type: 'runStatus', run }),
    progress: (runId, record) => { if (watched.has(runId)) send({ type: 'progress', runId, record }) },
  })
  await runner.init()

  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/whoami') {
      const body: WhoAmI = { name: 'pysees-mcp', version: VERSION, protocol: PROTOCOL_VERSION, channel, build }
      // Readable by any page (it says only that a companion is here); everything else needs the token.
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      res.end(JSON.stringify(body))
      return
    }
    res.writeHead(404).end()
  })

  // Upgraded sockets leave the HTTP server's bookkeeping: kept here so close() can end them.
  const sockets = new Set<import('node:stream').Duplex>()
  server.on('upgrade', (req, socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const origin = req.headers.origin ?? ''
    const host = (req.headers.host ?? '').replace(/:\d+$/, '')
    // DNS rebinding: only our own host names; cross-site pages: only the Studio's origins.
    if (!['127.0.0.1', 'localhost'].includes(host)) return refuseUpgrade(socket, 403, 'Forbidden')
    // A local program, not a page: browsers always send an Origin on a websocket, so none (with the token after) means a local process.
    if (url.pathname === '/agent') {
      if (origin) { log(`refused an agent connection from origin ${origin}`); return refuseUpgrade(socket, 403, 'Forbidden') }
      const ws = acceptWebSocket(req, socket)
      if (ws) agentSocket(ws)
      return
    }
    if (!o.origins.includes(origin)) { log(`refused a connection from origin ${origin || '(none)'}`); return refuseUpgrade(socket, 403, 'Forbidden') }
    if (url.pathname === '/control') {
      const ws = acceptWebSocket(req, socket)
      if (ws) control(ws)
    } else if (url.pathname === '/data') {
      const ticket = url.searchParams.get('ticket') ?? ''
      const expires = tickets.get(ticket)
      tickets.delete(ticket)
      if (!expires || expires < Date.now()) return refuseUpgrade(socket, 401, 'Unauthorized')
      const ws = acceptWebSocket(req, socket)
      if (ws) data(ws)
    } else refuseUpgrade(socket, 404, 'Not Found')
  })

  function control(ws: WebSocketLike) {
    let paired = false
    const timer = setTimeout(() => { if (!paired) ws.close(4001, 'no hello') }, 5000)
    ws.onclose = () => { clearTimeout(timer); if (tab === ws) { tab = null; watched.clear(); setTabTools(null); endCalls('The Studio tab closed during the call.'); log('tab disconnected') } }
    ws.onmessage = async (raw) => {
      let req: ControlRequest
      try { req = JSON.parse(String(raw)) } catch { return ws.close(1003, 'not JSON') }
      const reply = (result?: unknown) => ws.send(JSON.stringify({ type: 'reply', id: req.id, ok: true, result } satisfies ControlMessage))
      const fail = (error: unknown) => ws.send(JSON.stringify({ type: 'reply', id: req.id, ok: false, error: error instanceof Error ? error.message : String(error) } satisfies ControlMessage))
      if (!paired) {
        if (req.type !== 'hello' || typeof req.token !== 'string' || !sameToken(req.token, o.token)) { fail('not paired: open the pairing link the companion printed'); return ws.close(4003, 'bad token') }
        if (req.protocol !== PROTOCOL_VERSION) { fail(`protocol ${req.protocol}; this companion speaks ${PROTOCOL_VERSION}`); return ws.close(4004, 'protocol') }
        paired = true
        clearTimeout(timer)
        // One paired tab: the newest wins.
        if (tab && tab !== ws) { tab.send(JSON.stringify({ type: 'replaced' } satisfies ControlMessage)); tab.close(4000, 'replaced') }
        if (tab !== ws) { setTabTools(null); endCalls('Another Studio tab took over.') }
        tab = ws
        watched.clear()
        log('tab paired')
        sendAgents()
        return reply(info)
      }
      try {
        switch (req.type) {
          case 'hello': return reply(info)
          case 'runs': return reply(await runner.list())
          case 'runStart': {
            const params: RunStartParams = { runId: req.runId, input: req.input, info: req.info, project: req.project, inputHash: req.inputHash, threads: req.threads, precision: req.precision, recordEvery: req.recordEvery, label: req.label }
            const run = await runner.start(params)
            watched.add(run.runId)
            log(`run ${run.runId} started (${params.threads} thread(s))`)
            return reply(run)
          }
          case 'runCancel': await runner.cancel(req.runId); return reply()
          case 'runDelete': await runner.remove(req.runId); return reply()
          case 'watch': {
            watched.add(req.runId)
            reply()
            const last = runner.lastRecord(req.runId)
            if (last) send({ type: 'progress', runId: req.runId, record: last })
            return
          }
          case 'unwatch': watched.delete(req.runId); return reply()
          case 'agentTools': setTabTools(req.tools); return reply()
          case 'agentResult': {
            const c = calls.get(req.callId)
            calls.delete(req.callId)
            if (c) { clearTimeout(c.timer); c.done(req.result) }
            return reply()
          }
          case 'dataTicket': {
            const t = randomBytes(18).toString('base64url')
            tickets.set(t, Date.now() + 60_000)
            return reply(t)
          }
          case 'disk': {
            const s = await statfs(o.root)
            return reply({ free: s.bavail * s.bsize, total: s.blocks * s.bsize })
          }
          case 'reveal': {
            const dir = runner.dirOf(req.runId)
            const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
            spawn(cmd, [dir], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
            return reply(dir)
          }
          default: return fail(`unknown request ${(req as { type: string }).type}`)
        }
      } catch (e) { fail(e) }
    }
  }

  function setTabTools(tools: AgentTool[] | null) {
    const before = JSON.stringify(toolsNow())
    tabTools = tools
    if (JSON.stringify(toolsNow()) !== before) toolsListeners.forEach((f) => f())
  }

  function agentSocket(ws: WebSocketLike) {
    let client: string | null = null
    const handle = {}, onTools = () => { if (client) ws.send(JSON.stringify({ type: 'toolsChanged' } satisfies AgentMessage)) }
    const timer = setTimeout(() => { if (!client) ws.close(4001, 'no hello') }, 5000)
    toolsListeners.add(onTools)
    ws.onclose = () => { clearTimeout(timer); toolsListeners.delete(onTools); dropAgent(handle) }
    ws.onmessage = async (raw) => {
      let req: AgentRequest
      try { req = JSON.parse(String(raw)) } catch { return ws.close(1003, 'not JSON') }
      const reply = (result?: unknown) => ws.send(JSON.stringify({ type: 'reply', id: req.id, ok: true, result } satisfies AgentMessage))
      const fail = (error: string) => ws.send(JSON.stringify({ type: 'reply', id: req.id, ok: false, error } satisfies AgentMessage))
      if (!client) {
        if (req.type !== 'hello' || typeof req.token !== 'string' || !sameToken(req.token, o.token)) { fail('bad token'); return ws.close(4003, 'bad token') }
        if (req.protocol !== PROTOCOL_VERSION) { fail(`protocol ${req.protocol}; this companion speaks ${PROTOCOL_VERSION}`); return ws.close(4004, 'protocol') }
        client = String(req.client || 'agent').slice(0, 80)
        clearTimeout(timer)
        addAgent(handle, client)
        return reply({ ...info, tab: !!(tab?.open && tabTools) })
      }
      switch (req.type) {
        case 'hello': return reply({ ...info, tab: !!(tab?.open && tabTools) })
        case 'tools': return reply(toolsNow())
        case 'call': return reply(await agentCall(String(req.name), req.args, client))
        default: return fail(`unknown request ${(req as { type: string }).type}`)
      }
    }
  }

  function data(ws: WebSocketLike) {
    ws.onmessage = async (raw) => {
      let req: DataRequest
      try { req = JSON.parse(String(raw)) } catch { return ws.close(1003, 'not JSON') }
      try {
        const path = await runner.filePath(req.runId, req.file)
        const f = await open(path, 'r')
        try {
          if ('size' in req) { ws.send(JSON.stringify({ id: req.id, size: (await f.stat()).size })); return }
          const out = Buffer.alloc(4 + req.length)
          out.writeUInt32LE(req.id, 0)
          const { bytesRead } = await f.read(out, 4, req.length, req.at)
          if (bytesRead < req.length) throw new Error(`${req.file}: read past the end`)
          ws.send(out)
        } finally { await f.close() }
      } catch (e) {
        const error = (e as NodeJS.ErrnoException).code === 'ENOENT' ? `${req.file}: not found` : e instanceof Error ? e.message : String(e)
        ws.send(JSON.stringify({ id: req.id, error }))
      }
    }
  }

  // The first free port of the channel's range (or the one asked for).
  const ports = o.port !== undefined ? [o.port] : Array.from({ length: PORT_COUNT }, (_, i) => channelFirstPort(channel) + i)
  let port = -1
  for (const p of ports) {
    const ok = await new Promise<boolean>((res) => {
      server.once('error', () => res(false))
      server.listen(p, '127.0.0.1', () => res(true))
    })
    if (ok) { port = (server.address() as { port: number }).port; break }
  }
  if (port < 0) throw new Error(`no free port in ${ports[0]}–${ports[ports.length - 1]}`)
  if (o.pairFile) {
    await mkdir(dirname(o.pairFile), { recursive: true })
    await writeFile(o.pairFile, JSON.stringify({ port, token: o.token, build }), { mode: 0o600 })
    await chmod(o.pairFile, 0o600).catch(() => {})
  }
  const dropPairFile = async () => {
    if (!o.pairFile) return
    try { if (JSON.parse(await readFile(o.pairFile, 'utf8')).port === port) await rm(o.pairFile) } catch { /* gone or another's */ }
  }

  return {
    server, port, info, runner,
    agent(client: string): AgentLink {
      const handle = {}
      addAgent(handle, client)
      return {
        tools: async () => toolsNow(),
        call: (name, args) => agentCall(name, args, client),
        onToolsChanged: (f) => { toolsListeners.add(f) },
        tab: async () => !!(tab?.open && tabTools),
        close: () => dropAgent(handle),
      }
    },
    close: async () => { await dropPairFile(); await new Promise<void>((res) => {
      endCalls('The companion stopped.')
      tab?.close(1001, 'companion stopping')
      for (const s of sockets) s.destroy()
      server.close(() => res())
      server.closeAllConnections()
    }) },
  }
}
