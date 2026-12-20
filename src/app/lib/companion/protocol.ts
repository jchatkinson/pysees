// The companion protocol (docs/native-run-and-bridge-plan.md §5): the Studio tab and `pysees-mcp` (bridge/) over two localhost
// websockets. Types only, imported by both sides (the companion runs this file through Node's type stripping, so no runtime code here
// except plain constants).

export const PROTOCOL_VERSION = 1
/** The companion listens on the first free port of its channel's range, on 127.0.0.1 only. */
export const FIRST_PORT = 47610
export const DEV_FIRST_PORT = 47620
export const PORT_COUNT = 10

/** `release` (pysees.app with a released pysees-mcp) or `dev` (the Vite dev server with `pysees-mcp --dev`): each has its own ports,
 * token and Studio origins, so the two never pair or relay through each other (docs/mcp-channels-plan.md). */
export type Channel = 'release' | 'dev'
export const channelFirstPort = (c: Channel) => (c === 'dev' ? DEV_FIRST_PORT : FIRST_PORT)
/** The channel a port belongs to, or null outside both ranges. */
export function portChannel(port: number): Channel | null {
  for (const c of ['release', 'dev'] as const) if (port >= channelFirstPort(c) && port < channelFirstPort(c) + PORT_COUNT) return c
  return null
}

/** What `GET /whoami` answers: how the tab (and a second companion) recognises one. `build` is the release version, or for a dev companion
 * the bridge's commit (with `-dirty`). Older companions send neither `channel` nor `build` (read them as release). */
export interface WhoAmI { name: 'pysees-mcp'; version: string; protocol: number; channel?: Channel; build?: string }

export interface CarapaceBinary {
  path: string
  release: string | null
  commit: string | null
  /** A development build from a tree with uncommitted changes. */
  dirty?: boolean
  engineVersion: string
  storeVersion: number
  features: string[]
}

/** The companion's answer to `hello`. */
export interface CompanionInfo {
  name: 'pysees-mcp'
  version: string
  protocol: number
  channel?: Channel
  build?: string
  roles: ('runner' | 'agent')[]
  /** The Carapace binary native runs use, or null when none was found (`reason` says why). */
  carapace: CarapaceBinary | null
  reason?: string
  /** Where run folders live. */
  root: string
  cores: number
  maxRuns: number
}

export type NativeRunStatus = 'queued' | 'running' | 'complete' | 'failed' | 'cancelled' | 'interrupted'

/** A run folder's `run.json`, as listed to the tab. */
export interface NativeRun {
  runId: string
  label?: string
  startedAt: number
  finishedAt?: number
  status: NativeRunStatus
  error?: string
  threads: number
  precision: 'f32' | 'f64'
  inputHash: string
  /** The folder on disk (for "Open folder" and by-hand use). */
  dir: string
  storeBytes?: number
  hasProject: boolean
}

export interface RunStartParams {
  runId: string
  /** The compiled `CarapaceInputV1`. */
  input: unknown
  /** PySees' layout for reading the store (`PyseesRunInfo`), written as `pysees.json`. */
  info: unknown
  project: string | null
  inputHash: string
  threads: number
  precision: 'f32' | 'f64'
  /** Recording interval per stage (`run --record-every`). */
  recordEvery?: number[]
  label?: string
}

/** Tab → companion on the control socket. Every request has an `id`; the companion answers each with one `reply`. */
export type ControlRequest =
  | { type: 'hello'; id: number; token: string; studioVersion: string; protocol: number }
  | ({ type: 'runStart'; id: number } & RunStartParams)
  | { type: 'runCancel'; id: number; runId: string }
  | { type: 'runDelete'; id: number; runId: string }
  | { type: 'runs'; id: number }
  /** Progress records for a run as they come (and its status changes); `unwatch` stops them. */
  | { type: 'watch'; id: number; runId: string }
  | { type: 'unwatch'; id: number; runId: string }
  /** A one-time ticket for opening the data socket (`/data?ticket=`), valid for a minute. */
  | { type: 'dataTicket'; id: number }
  /** Shows the run's folder in the system file manager. */
  | { type: 'reveal'; id: number; runId: string }
  /** Free and total bytes on the disk holding the run folders (`{ free, total }`). */
  | { type: 'disk'; id: number }
  /** The tab takes agent calls: its tool list (MCP `tools/list` entries), or null to stop taking them. */
  | { type: 'agentTools'; id: number; tools: AgentTool[] | null }
  /** The answer to an `agentCall`. */
  | { type: 'agentResult'; id: number; callId: number; result: AgentCallResult }

export type ControlMessage =
  | { type: 'reply'; id: number; ok: true; result?: unknown }
  | { type: 'reply'; id: number; ok: false; error: string }
  /** Unrequested: a watched run's progress record (Carapace's, plus `recordedSamples` / `storeBytes`). */
  | { type: 'progress'; runId: string; record: unknown }
  /** Unrequested: any run's status changed (sent to the paired tab whether or not it watches the run). */
  | { type: 'runStatus'; run: NativeRun }
  /** Unrequested, then the socket closes: another tab paired. */
  | { type: 'replaced' }
  /** An agent (an MCP client through the companion) calls a tool; the tab answers with `agentResult`. */
  | { type: 'agentCall'; callId: number; name: string; args: unknown; client: string }
  /** The agents connected to the companion now (their client names). */
  | { type: 'agents'; clients: string[] }

/** The data socket: JSON requests, each answered by a binary frame `[u32 id LE][bytes]` (a read) or a JSON frame (size, error). Files
 * are a run's store files (`STORE_FILES`) and `pysees.json` / `project.pysees.py`. */
export type DataRequest =
  | { id: number; runId: string; file: string; at: number; length: number }
  | { id: number; runId: string; file: string; size: true }

export type DataJsonReply = { id: number; size: number } | { id: number; error: string }

// ---- agents (plan: docs/llm-integration-plan.md) ---------------------------------------------------------------------------------------

/** A tool as MCP lists it. */
export interface AgentTool { name: string; description: string; inputSchema: Record<string, unknown>; annotations?: Record<string, boolean> }
/** MCP `tools/call` content. */
export interface AgentCallResult { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError?: boolean }

/** A local MCP process → the companion, on `/agent` (no browser origin; the saved pairing token). */
export type AgentRequest =
  | { type: 'hello'; id: number; token: string; protocol: number; client: string }
  | { type: 'tools'; id: number }
  | { type: 'call'; id: number; name: string; args: unknown }

export type AgentMessage =
  | { type: 'reply'; id: number; ok: true; result?: unknown }
  | { type: 'reply'; id: number; ok: false; error: string }
  /** The tab's tool list changed (a tab with another Studio version paired). */
  | { type: 'toolsChanged' }
