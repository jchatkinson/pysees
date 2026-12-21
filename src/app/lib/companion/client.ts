import { create } from 'zustand'
import buildInfo from '@/app/carapace/wasm/build-info.json'
import { portChannel, PROTOCOL_VERSION, type CompanionInfo, type ControlMessage, type ControlRequest, type NativeRun } from './protocol'
import { STUDIO_BUILD, TAB_CHANNEL } from './channel'
import { useAgent } from '@/app/lib/llm/agentState'

/** The tab's side of the companion (plan §5): pairing, the control socket, native runs. Main thread only; the results worker reads
 * native runs' files over the data socket with tickets from here (`dataTicket`). */

const STORAGE_KEY = 'pysees.companion'
const RETRY_MS = 5000
const DEV_PAIR_MS = 3000
const otherChannel = TAB_CHANNEL === 'dev' ? 'release' : 'dev'
const wrongChannel = (port: number) => `pysees-mcp on port ${port} is a ${otherChannel} companion; this ${TAB_CHANNEL === 'dev' ? 'dev Studio (the Vite dev server)' : 'Studio'} pairs only with ${TAB_CHANNEL === 'dev' ? 'pysees-mcp --dev (ports 47620–47629)' : 'a released pysees-mcp (ports 47610–47619)'}.`
export { NATIVE_PREFIX, nativeId, isNative, companionRunId } from './ids'

export interface CompanionState {
  status: 'off' | 'connecting' | 'paired' | 'unreachable'
  port: number | null
  /** The saved pairing's port, connected or not: Reconnect needs no new link. */
  saved: number | null
  info: CompanionInfo | null
  runs: NativeRun[]
  error: string | null
  /** A pairing link was opened: the port waiting for the user's yes. */
  pairOffer: { port: number; token: string } | null
  /** The newest pysees-mcp release, once checked (`latest.ts`). */
  latest: string | null
}

export const useCompanion = create<CompanionState>(() => ({ status: 'off', port: null, saved: null, info: null, runs: [], error: null, pairOffer: null, latest: null }))

/** Whether native runs can use this companion's Carapace: the same release as the bundled wasm, or with both dev builds, the same engine
 * and store versions. Null when they can, else why not. */
export function engineMismatch(info: CompanionInfo | null): string | null {
  if (!info) return 'No companion paired.'
  const c = info.carapace
  if (!c) return info.reason ?? 'The companion has no Carapace binary.'
  const wasm = buildInfo as { release: string | null; commit?: string | null }
  if (wasm.release) return c.release === wasm.release ? null : `The companion's Carapace is ${c.release ?? 'a development build'}; this Studio needs ${wasm.release}.`
  if (c.release) return `This Studio runs a development Carapace build; the companion's is ${c.release}.`
  if (c.storeVersion !== 1) return `The companion's Carapace writes store version ${c.storeVersion}.`
  // Two development builds: the same commit (uncommitted changes on either side can't be compared, and are allowed).
  if (wasm.commit && c.commit && wasm.commit !== c.commit) return `The companion's Carapace is commit ${c.commit.slice(0, 7)}; this Studio's wasm is ${wasm.commit.slice(0, 7)}. Rebuild one of them.`
  return null
}

/** `off`: the user disconnected it; it stays saved for Reconnect. */
type Stored = { port: number; token: string; off?: boolean }
function store(s: Stored | null) {
  if (s) localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); else localStorage.removeItem(STORAGE_KEY)
  useCompanion.setState({ saved: s?.port ?? null })
}
function stored(): Stored | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    // A pairing from before channels may point at the other channel's ports: forgotten.
    return s && typeof s.port === 'number' && typeof s.token === 'string' && portChannel(s.port) === TAB_CHANNEL ? s : null
  } catch { return null }
}

let ws: WebSocket | null = null
let nextId = 1
const pending = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>()
const progressListeners = new Map<string, Set<(record: unknown) => void>>()
const statusListeners = new Set<(run: NativeRun) => void>()
let retry: ReturnType<typeof setTimeout> | null = null

function request<T = unknown>(body: Omit<ControlRequest, 'id'> & { type: ControlRequest['type'] }): Promise<T> {
  return new Promise((ok, fail) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return fail(new Error('The companion is not connected.'))
    const id = nextId++
    pending.set(id, { ok: ok as (v: unknown) => void, fail })
    ws.send(JSON.stringify({ ...body, id }))
  })
}

function connect(port: number, token: string) {
  if (retry) { clearTimeout(retry); retry = null }
  ws?.close()
  useCompanion.setState({ status: 'connecting', port, error: null })
  const socket = new WebSocket(`ws://127.0.0.1:${port}/control`)
  ws = socket
  socket.onopen = async () => {
    try {
      const info = await request<CompanionInfo>({ type: 'hello', token, studioVersion: STUDIO_BUILD, protocol: PROTOCOL_VERSION } as never)
      if ((info.channel ?? 'release') !== TAB_CHANNEL) { forget(); useCompanion.setState({ error: wrongChannel(port) }); return }
      const runs = await request<NativeRun[]>({ type: 'runs' } as never)
      useCompanion.setState({ status: 'paired', info, runs, error: null })
      void import('./latest').then((l) => l.checkLatest())
      // Agent calls (MCP clients through the companion) run here on this tab's project.
      await sendTools()
    } catch (e) { useCompanion.setState({ status: 'unreachable', error: e instanceof Error ? e.message : String(e) }) }
  }
  socket.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ControlMessage
    if (m.type === 'reply') {
      const p = pending.get(m.id)
      pending.delete(m.id)
      if (m.ok) p?.ok(m.result); else p?.fail(new Error(m.error))
    } else if (m.type === 'progress') progressListeners.get(m.runId)?.forEach((f) => f(m.record))
    else if (m.type === 'runStatus') {
      useCompanion.setState((s) => ({ runs: [m.run, ...s.runs.filter((r) => r.runId !== m.run.runId)].sort((a, b) => b.startedAt - a.startedAt) }))
      statusListeners.forEach((f) => f(m.run))
    } else if (m.type === 'agentCall') {
      void import('@/app/lib/llm/storeHost').then((h) => h.handleAgentCall(m.name, m.args, m.client))
        .catch((e) => ({ content: [{ type: 'text' as const, text: `The tab failed: ${e instanceof Error ? e.message : e}` }], isError: true }))
        .then((result) => request({ type: 'agentResult', callId: m.callId, result } as never)).catch(() => {})
    } else if (m.type === 'agents') useAgent.setState({ clients: m.clients })
    else if (m.type === 'replaced') drop('Another tab is using the companion.') // the pairing is shared by this browser's tabs, so it is kept
  }
  socket.onclose = () => {
    if (ws !== socket) return
    ws = null
    for (const [, p] of pending) p.fail(new Error('The companion disconnected.'))
    pending.clear()
    useAgent.setState({ clients: [] })
    const s = stored()
    if (!s) return useCompanion.setState({ status: 'off', info: null, runs: [] })
    // Keep trying while the companion is away (it may not be started yet).
    useCompanion.setState((st) => ({ status: 'unreachable', info: st.info }))
    retry = setTimeout(() => connect(s.port, s.token), RETRY_MS)
  }
}

/** Sends this tab's tool list to the companion (on pairing, and in dev after a hot update to the tools), which tells MCP clients when it
 * changed (`tools/list_changed`). */
async function sendTools() {
  if (!useCompanion.getState().info?.roles?.includes('agent')) return
  const { toolList } = await import('@/app/lib/llm/index')
  await request({ type: 'agentTools', tools: toolList() } as never)
}
if (import.meta.hot) import.meta.hot.on('vite:afterUpdate', (p) => { if (p.updates.some((u) => u.path.includes('/lib/llm/'))) void sendTools().catch(() => {}) })

/** On load: a `#pair=PORT.TOKEN` fragment (removed from the URL) becomes an offer the user confirms; otherwise reconnect to the stored
 * companion, unless the user disconnected it. */
export function startCompanionClient() {
  const link = pairingIn(location.hash)
  if (link) {
    history.replaceState(null, '', location.pathname + location.search)
    offerPairing(link)
  }
  const s = stored()
  useCompanion.setState({ saved: s?.port ?? null })
  if (s?.off) devHold = true
  else if (s && !ws) connect(s.port, s.token)
  if (TAB_CHANNEL === 'dev' && !devLoop) { devLoop = true; void devPair() }
}

/** The port and token of a pairing link (`…/studio#pair=PORT.TOKEN`), or of its last part alone. */
function pairingIn(text: string): Stored | null {
  const m = /(?:^|[#&]pair=)(\d{2,5})\.([A-Za-z0-9_-]{16,})\s*$/.exec(text.trim())
  return m && { port: Number(m[1]), token: m[2] }
}

function offerPairing({ port, token }: Stored) {
  if (portChannel(port) !== TAB_CHANNEL) useCompanion.setState({ error: wrongChannel(port) })
  // The dev Studio pairs with its own dev companion without asking.
  else if (TAB_CHANNEL === 'dev') pairWith(port, token)
  else useCompanion.setState({ pairOffer: { port, token }, error: null })
}

/** A pairing link pasted into the status bar: offered as an opened one is. False when the text is not a pairing link. */
export function pairFromLink(text: string): boolean {
  const link = pairingIn(text)
  if (link) offerPairing(link)
  return link !== null
}

/** Dev auto-pairing runs once per page, and holds in a tab that another tab took the companion from or that was disconnected. */
let devLoop = false, devHold = false

function pairWith(port: number, token: string) {
  devHold = false
  store({ port, token })
  connect(port, token)
}

/** Dev: follows the dev companion the Vite dev server reports (`/__pysees/dev-pair`), so a companion started (or restarted on another
 * port) after the tab opened is picked up. */
async function devPair() {
  await devPairOnce()
  setTimeout(devPair, DEV_PAIR_MS)
}
async function devPairOnce() {
  try {
    const p = await (await fetch('/__pysees/dev-pair', { cache: 'no-store' })).json() as { port?: number; token?: string } | null
    const s = stored(), st = useCompanion.getState().status
    if (!devHold && p?.port && p.token && portChannel(p.port) === 'dev' && (s?.port !== p.port || s.token !== p.token || st === 'off')) pairWith(p.port, p.token)
  } catch { /* the dev server restarted */ }
}

export function acceptPairing() {
  const offer = useCompanion.getState().pairOffer
  if (!offer) return
  useCompanion.setState({ pairOffer: null })
  pairWith(offer.port, offer.token)
}

export function declinePairing() { useCompanion.setState({ pairOffer: null }) }

/** Closes the connection and leaves this tab unconnected (it doesn't retry); the saved pairing is the caller's to keep or drop. */
function drop(error: string | null = null) {
  devHold = true
  if (retry) { clearTimeout(retry); retry = null }
  const s = ws
  ws = null
  s?.close()
  for (const [, p] of pending) p.fail(new Error('The companion disconnected.'))
  pending.clear()
  useAgent.setState({ clients: [] })
  useCompanion.setState({ status: 'off', port: null, info: null, runs: [], error })
}

/** Disconnects, across reloads too, but keeps the pairing: `reconnect` needs no new link. */
export function disconnect() {
  const s = stored()
  if (s) store({ ...s, off: true })
  drop()
}

/** Connects again to the saved companion (after `disconnect`, when another tab took it, or now rather than at the next retry). On dev,
 * also looks for the running dev companion. */
export function reconnect() {
  devHold = false
  const s = stored()
  if (s) pairWith(s.port, s.token)
  if (TAB_CHANNEL === 'dev') void devPairOnce()
}

/** Disconnects and forgets the companion: a pairing link is needed to pair again (the dev Studio finds its companion by itself). */
export function forget() {
  store(null)
  drop()
}

export const companion = {
  runStart: (params: Omit<Extract<ControlRequest, { type: 'runStart' }>, 'id' | 'type'>) => request<NativeRun>({ type: 'runStart', ...params } as never),
  cancel: (runId: string) => request({ type: 'runCancel', runId } as never),
  remove: async (runId: string) => { await request({ type: 'runDelete', runId } as never); useCompanion.setState((s) => ({ runs: s.runs.filter((r) => r.runId !== runId) })) },
  refresh: async () => useCompanion.setState({ runs: await request<NativeRun[]>({ type: 'runs' } as never) }),
  reveal: (runId: string) => request({ type: 'reveal', runId } as never),
  dataTicket: () => request<string>({ type: 'dataTicket' } as never),
  disk: () => request<{ free: number; total: number }>({ type: 'disk' } as never),
  /** Progress records of a run until the returned function is called. */
  watch(runId: string, onRecord: (record: unknown) => void) {
    let set = progressListeners.get(runId)
    if (!set) progressListeners.set(runId, (set = new Set()))
    set.add(onRecord)
    void request({ type: 'watch', runId } as never).catch(() => {})
    return () => { set!.delete(onRecord); if (!set!.size) { progressListeners.delete(runId); void request({ type: 'unwatch', runId } as never).catch(() => {}) } }
  },
  onStatus(f: (run: NativeRun) => void) { statusListeners.add(f); return () => { statusListeners.delete(f) } },
}
