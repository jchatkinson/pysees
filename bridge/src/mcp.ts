/// <reference types="node" />
// MCP over stdio (newline-delimited JSON-RPC 2.0), hand-written: initialize, ping, tools/list, tools/call, and tools/list_changed when the
// tab's tools change. Every tool but open_studio runs in the Studio tab, through an AgentLink.
import { spawn } from 'node:child_process'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, resolve } from 'node:path'
import type { AgentLink } from './companion.ts'
import { NO_TAB } from './companion.ts'
import { PROTOCOL_VERSION, type AgentCallResult, type AgentMessage, type AgentTool } from '../../src/app/lib/companion/protocol.ts'

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

export const INSTRUCTIONS = `PySees builds and analyses structural models (OpenSees-style: nodes, elements, materials, sections, load
patterns) in the user's browser tab, which they watch while you work. Call status first, then guide (topics overview, units) before
building. Numbers are in the model's units unless given as strings with units ("12 ft"). Every change is one undoable step for the user.
Look at what you built with screenshot. If no tab is connected, ask the user to open PySees Studio (or call open_studio).`

/** Workflows a client can offer as prompts (slash commands in some clients): the order of tools for common jobs. */
const PROMPTS: { name: string; title: string; description: string; arguments?: { name: string; description: string; required?: boolean }[]; text: (a: Record<string, string>) => string }[] = [
  { name: 'build-from-description', title: 'Build a model', description: 'Build a structural model in PySees from a description.', arguments: [{ name: 'description', description: 'The structure: geometry, members, supports, loads, units', required: true }],
    text: (a) => `Build this model in PySees Studio:\n\n${a.description}\n\nCall status and guide (overview, units, geometry) first. Then new_model (or apply_template if one fits), set_layout, define the materials, sections and load patterns, draw_members / draw_areas, assign supports, add loads, set_analysis, and check. Take a screenshot to confirm the geometry before running. State the units you used.` },
  { name: 'check-model', title: 'Check the model', description: 'Review the open model for mistakes before running it.',
    text: () => 'Review the model open in PySees Studio. Call describe_model and check, take a 3D screenshot and plan or elevation screenshots where useful, and look for: unsupported or free nodes, members without sections, wrong units or magnitudes, loads in the wrong direction or pattern, missing mass for a dynamic analysis, an analysis sequence that does not run the loads. Report what you find with element and node ids; change nothing unless asked.' },
  { name: 'run-and-summarize', title: 'Run and summarize', description: 'Run the analysis and summarize the results with an equilibrium check.',
    text: () => 'Run the analysis in PySees Studio (check first; fix nothing without asking). Then results_summary, reactions (compare their sum to the applied loads from describe_model: equilibrium), the largest displacements and member forces, and modes if there are any. Take a screenshot with the deformed shape. Summarize with units, case and step for every number.' },
  { name: 'write-report', title: 'Write a report', description: 'Write a short design-check report of the model and its results.', arguments: [{ name: 'saveTo', description: 'A file path to save the Markdown report to (optional)' }],
    text: (a) => `Write a report of the PySees model and its results. Call report${a.saveTo ? ` with saveTo "${a.saveTo}"` : ''} for the computed values, and add your own observations in a separate section clearly marked as yours. Keep every computed number as the tools gave it, with units, case and step.` },
]

/** A tool the MCP server answers itself, without the tab. */
const OPEN_STUDIO: AgentTool = {
  name: 'open_studio',
  description: 'Open PySees Studio in the user\'s default browser, paired with this companion, when no Studio tab is connected.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false },
}

const MAX_READ = 50 * 2 ** 20
const expand = (p: string) => resolve(p.replace(/^~(?=$|[\\/])/, homedir()))
const errorText = (text: string): AgentCallResult => ({ content: [{ type: 'text', text }], isError: true })

/** Files live on the user's computer, where this process runs: a tool that reads one gets its text, and one that saves gets its text
 * written here. The tab never touches the file system. */
async function withFiles(name: string, args: Record<string, unknown>, call: (args: unknown) => Promise<AgentCallResult>): Promise<AgentCallResult> {
  if (name === 'ground_motion' && typeof args.file === 'string') {
    const path = expand(args.file)
    try {
      if ((await stat(path)).size > MAX_READ) return errorText(`${path} is larger than 50 MB.`)
      args = { ...args, text: await readFile(path, 'utf8') }
    } catch (e) { return errorText(`Could not read ${path}: ${(e as NodeJS.ErrnoException).code ?? e}`) }
  }
  if (name === 'underlay' && args.action === 'add' && typeof args.file === 'string') {
    const path = expand(args.file)
    try {
      if ((await stat(path)).size > MAX_READ) return errorText(`${path} is larger than 50 MB.`)
      args = { ...args, data: (await readFile(path)).toString('base64'), fileName: basename(path) }
    } catch (e) { return errorText(`Could not read ${path}: ${(e as NodeJS.ErrnoException).code ?? e}`) }
  }
  const saveTo = typeof args.saveTo === 'string' ? expand(args.saveTo) : null
  const r = await call(args)
  if (!saveTo || r.isError) return r
  const first = r.content.find((c) => c.type === 'text')
  try {
    const data = JSON.parse(first && 'text' in first ? first.text : '{}') as Record<string, unknown>
    const body = typeof data.script === 'string' ? data.script : typeof data.markdown === 'string' ? data.markdown : null
    if (body === null) return r
    await writeFile(saveTo, body)
    return { content: [{ type: 'text', text: JSON.stringify({ ...data, script: undefined, markdown: undefined, saved: saveTo, bytes: Buffer.byteLength(body) }) }] }
  } catch (e) { return errorText(`Could not write ${saveTo}: ${(e as NodeJS.ErrnoException).code ?? e}`) }
}

interface Rpc { jsonrpc: '2.0'; id?: number | string | null; method?: string; params?: Record<string, unknown> }

export interface McpOptions {
  /** Connects to the companion as this MCP client (its `clientInfo.name`), once, at initialize. */
  connect: (client: string) => Promise<AgentLink>
  version: string
  /** `serverInfo.name`: `pysees`, or `pysees-dev` on the dev channel. */
  serverName?: string
  /** The pairing link open_studio opens (never shown to the model). */
  pairUrl: string | (() => Promise<string>)
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  log?: (line: string) => void
  /** Opens a URL (default: the platform's opener). */
  openUrl?: (url: string) => void
}

function openUrlDefault(url: string) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]]
  spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
}

/** Serves MCP on stdio until the input ends. */
export function serveMcp(o: McpOptions): Promise<void> {
  const input: NodeJS.ReadableStream = o.input ?? process.stdin, output = o.output ?? process.stdout, log = o.log ?? (() => {})
  const write = (msg: unknown) => output.write(`${JSON.stringify(msg)}\n`)
  const result = (id: Rpc['id'], r: unknown) => write({ jsonrpc: '2.0', id, result: r })
  const error = (id: Rpc['id'], code: number, message: string) => write({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
  let link: Promise<AgentLink> | null = null
  const linked = () => link ?? Promise.reject(new Error('Not initialized.'))

  async function handle(m: Rpc) {
    const id = m.id
    const isRequest = id !== undefined && id !== null
    try {
      switch (m.method) {
        case 'initialize': {
          const asked = String(m.params?.protocolVersion ?? '')
          const client = String((m.params?.clientInfo as { name?: string } | undefined)?.name ?? 'MCP client')
          if (!link) {
            link = o.connect(client)
            ;(await link).onToolsChanged(() => write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }))
            log(`${client} connected`)
          }
          return result(id, {
            protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
            capabilities: { tools: { listChanged: true }, prompts: {} },
            serverInfo: { name: o.serverName ?? 'pysees', title: o.serverName === 'pysees-dev' ? 'PySees (dev)' : 'PySees', version: o.version },
            instructions: INSTRUCTIONS,
          })
        }
        case 'ping': return result(id, {})
        case 'prompts/list': return result(id, { prompts: PROMPTS.map((p) => ({ name: p.name, title: p.title, description: p.description, arguments: p.arguments })) })
        case 'prompts/get': {
          const p = PROMPTS.find((x) => x.name === m.params?.name)
          if (!p) return error(id, -32602, `No prompt ${String(m.params?.name)}`)
          const args = (m.params?.arguments ?? {}) as Record<string, string>
          const missing = (p.arguments ?? []).filter((x) => x.required && !args[x.name]).map((x) => x.name)
          if (missing.length) return error(id, -32602, `Missing argument: ${missing.join(', ')}`)
          return result(id, { description: p.description, messages: [{ role: 'user', content: { type: 'text', text: p.text(args) } }] })
        }
        case 'tools/list': return result(id, { tools: [...(await (await linked()).tools()), OPEN_STUDIO] })
        case 'tools/call': {
          const name = String(m.params?.name ?? ''), args = m.params?.arguments ?? {}
          let r: AgentCallResult
          if (name === OPEN_STUDIO.name) {
            if (await (await linked()).tab()) r = { content: [{ type: 'text', text: 'A Studio tab is already connected.' }] }
            else { (o.openUrl ?? openUrlDefault)(typeof o.pairUrl === 'string' ? o.pairUrl : await o.pairUrl()); r = { content: [{ type: 'text', text: 'Opened PySees Studio in the user\'s browser. They may need to confirm the pairing in the tab; call status once they have.' }] } }
          } else { const l = await linked(); r = await withFiles(name, (args ?? {}) as Record<string, unknown>, (a) => l.call(name, a)) }
          log(`${name}${r.isError ? ' (error)' : ''}`)
          return result(id, r)
        }
        default:
          if (m.method?.startsWith('notifications/')) return // initialized, cancelled, ...: nothing to answer
          if (isRequest) return error(id, -32601, `Method not found: ${m.method}`)
      }
    } catch (e) {
      if (isRequest) error(id, -32603, e instanceof Error ? e.message : String(e))
    }
  }

  return new Promise((done) => {
    let buf = ''
    const pending = new Set<Promise<unknown>>()
    input.setEncoding?.('utf8')
    input.on('data', (chunk: string) => {
      buf += chunk
      for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        let m: Rpc
        try { m = JSON.parse(line) } catch { error(null, -32700, 'Parse error'); continue }
        if (Array.isArray(m)) { error(null, -32600, 'Batches are not supported'); continue }
        const h = handle(m); pending.add(h); void h.finally(() => pending.delete(h))
      }
    })
    // Answer what was asked before stdin closed, then let go of the companion.
    const end = () => { void Promise.allSettled([...pending]).then(() => link?.then((l) => l.close(), () => {})).finally(() => done()) }
    input.on('end', end)
    input.on('close', end)
  })
}

/** An AgentLink to a companion running in another process, over its `/agent` socket. */
export async function remoteAgent(port: number, token: string, client: string): Promise<AgentLink> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/agent`)
  let nextId = 1
  const pending = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>()
  const listeners = new Set<() => void>()
  let closed = false
  await new Promise<void>((ok, fail) => { ws.onopen = () => ok(); ws.onerror = () => fail(new Error(`could not connect to the companion on port ${port}`)) })
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as AgentMessage
    if (m.type === 'reply') { const p = pending.get(m.id); pending.delete(m.id); if (m.ok) p?.ok(m.result); else p?.fail(new Error(m.error)) }
    else if (m.type === 'toolsChanged') listeners.forEach((f) => f())
  }
  ws.onclose = () => { closed = true; for (const [, p] of pending) p.fail(new Error('The companion closed the connection.')); pending.clear() }
  const request = <T>(body: Record<string, unknown>): Promise<T> => new Promise((ok, fail) => {
    if (closed) return fail(new Error('The companion is not running any more.'))
    const id = nextId++
    pending.set(id, { ok: ok as (v: unknown) => void, fail })
    ws.send(JSON.stringify({ ...body, id }))
  })
  const hello = await request<{ tab: boolean }>({ type: 'hello', token, protocol: PROTOCOL_VERSION, client })
  void hello
  return {
    tools: () => request<AgentTool[]>({ type: 'tools' }),
    call: async (name, args) => { try { return await request<AgentCallResult>({ type: 'call', name, args }) } catch (e) { return { content: [{ type: 'text', text: `${e instanceof Error ? e.message : e} ${NO_TAB}` }], isError: true } } },
    onToolsChanged: (f) => { listeners.add(f) },
    tab: async () => (await request<{ tab: boolean }>({ type: 'hello', token, protocol: PROTOCOL_VERSION, client })).tab,
    close: () => ws.close(),
  }
}
