/// <reference types="node" />
// The companion (plan §5): an HTTP server on 127.0.0.1 with two websockets for the paired Studio tab.
//   GET /whoami           { name, version, protocol }
//   /control  (websocket) hello with the pairing token first; then runs, progress, status
//   /data?ticket=…        byte reads of run files for the tab's results worker
import { createServer, type Server } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { open, statfs } from 'node:fs/promises'
import { cpus } from 'node:os'
import { spawn } from 'node:child_process'
import { acceptWebSocket, refuseUpgrade, type WebSocketLike } from './ws.ts'
import { carapaceVersion, findCarapace, Runner } from './runner.ts'
import { FIRST_PORT, PORT_COUNT, PROTOCOL_VERSION, type CarapaceBinary, type CompanionInfo, type ControlMessage, type ControlRequest, type DataRequest, type RunStartParams, type WhoAmI } from '../../src/app/lib/companion/protocol.ts'

export const VERSION = '0.1.0'

export interface CompanionOptions {
  root: string
  token: string
  /** Origins allowed to connect (exact match). */
  origins: string[]
  carapace?: string
  /** A Carapace dev build (`release: null`) only with this. */
  dev?: boolean
  port?: number
  maxRuns?: number
  log?: (line: string) => void
}

export interface Companion {
  server: Server
  port: number
  info: CompanionInfo
  runner: Runner
  close(): Promise<void>
}

function sameToken(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export async function startCompanion(o: CompanionOptions): Promise<Companion> {
  const log = o.log ?? (() => {})
  let carapace: CarapaceBinary | null = null, reason: string | undefined
  const path = findCarapace(o.carapace)
  if (!path) reason = 'No Carapace binary found (--carapace, PYSEES_CARAPACE or carapace on PATH).'
  else {
    try {
      carapace = await carapaceVersion(path)
      if (!carapace.release && !o.dev) { reason = `${path} is a development build: start the companion with --dev to use it.`; carapace = null }
      else if (!carapace.features.includes('store')) { reason = `${path} has no results store (Carapace too old).`; carapace = null }
    } catch (e) { reason = `${path} version failed: ${e}` }
  }
  const info: CompanionInfo = { name: 'pysees-mcp', version: VERSION, protocol: PROTOCOL_VERSION, roles: ['runner'], carapace, reason, root: o.root, cores: cpus().length, maxRuns: o.maxRuns ?? 1 }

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
      const body: WhoAmI = { name: 'pysees-mcp', version: VERSION, protocol: PROTOCOL_VERSION }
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
    ws.onclose = () => { clearTimeout(timer); if (tab === ws) { tab = null; watched.clear(); log('tab disconnected') } }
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
        tab = ws
        watched.clear()
        log('tab paired')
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

  // The first free port of the range (or the one asked for).
  const ports = o.port !== undefined ? [o.port] : Array.from({ length: PORT_COUNT }, (_, i) => FIRST_PORT + i)
  let port = -1
  for (const p of ports) {
    const ok = await new Promise<boolean>((res) => {
      server.once('error', () => res(false))
      server.listen(p, '127.0.0.1', () => res(true))
    })
    if (ok) { port = (server.address() as { port: number }).port; break }
  }
  if (port < 0) throw new Error(`no free port in ${ports[0]}–${ports[ports.length - 1]}`)

  return {
    server, port, info, runner,
    close: () => new Promise<void>((res) => {
      tab?.close(1001, 'companion stopping')
      for (const s of sockets) s.destroy()
      server.close(() => res())
      server.closeAllConnections()
    }),
  }
}
