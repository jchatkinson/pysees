import { create } from 'zustand'
import { TAB_CHANNEL } from '@/app/lib/companion/channel'

/** One agent tool call, as the activity log shows it. */
export interface AgentLogEntry { id: number; time: number; client: string; tool: string; args: string; ok: boolean; summary: string; ms: number }

/** What the user decided about agents, kept in this browser (docs/mcp-channels-plan.md §3). Pairing the companion allows the AI clients
 * that connect through it unless `askClients`; the agent's confirmations (replacing the open model, a long run) are asked only with
 * `askBefore`, since undo restores a replaced project and a run can be cancelled. */
export interface AgentPrefs {
  askClients: boolean
  askBefore: boolean
  /** Clients allowed (true) or declined (false); one not listed is asked about only with `askClients`. */
  allowed: Record<string, boolean>
}

/** The tab's side of agent access: who is connected, the user's choices, a pause switch, the activity log and a pending question. */
export interface AgentState extends AgentPrefs {
  clients: string[]
  paused: boolean
  /** The tool running now. */
  busy: { client: string; tool: string } | null
  log: AgentLogEntry[]
  ask: { title: string; message: string; resolve: (ok: boolean) => void } | null
  /** How many projects an agent replaced that can be restored (newest last: the tool that replaced each). */
  replaced: string[]
}

const PREFS_KEY = 'pysees.agent'
const DEFAULT_PREFS: AgentPrefs = { askClients: false, askBefore: false, allowed: {} }
function loadPrefs(): AgentPrefs {
  try { const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null'); return p && typeof p === 'object' ? { ...DEFAULT_PREFS, ...p } : DEFAULT_PREFS } catch { return DEFAULT_PREFS }
}

export const useAgent = create<AgentState>(() => ({ ...(typeof localStorage === 'undefined' ? DEFAULT_PREFS : loadPrefs()), clients: [], paused: false, busy: null, log: [], ask: null, replaced: [] }))

export function setAgentPrefs(p: Partial<AgentPrefs>) {
  useAgent.setState(p)
  const { askClients, askBefore, allowed } = useAgent.getState()
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ askClients, askBefore, allowed } satisfies AgentPrefs)) } catch { /* storage unavailable */ }
}

const MAX_LOG = 200
let nextLog = 1
export function logCall(e: Omit<AgentLogEntry, 'id'>) { useAgent.setState((s) => ({ log: [{ ...e, id: nextLog++ }, ...s.log].slice(0, MAX_LOG) })) }

/** Asks the user in the tab (one question at a time; a newer one waits). */
export async function askUser(title: string, message: string): Promise<boolean> {
  while (useAgent.getState().ask) await new Promise((r) => setTimeout(r, 200))
  return new Promise((resolve) => useAgent.setState({ ask: { title, message, resolve: (ok) => { useAgent.setState({ ask: null }); resolve(ok) } } }))
}

/** Whether a client may work on the project: always on the dev channel; otherwise as the user decided (asked only with `askClients`). */
export async function clientAllowed(client: string): Promise<boolean> {
  if (TAB_CHANNEL === 'dev') return true
  const { allowed, askClients } = useAgent.getState()
  if (client in allowed) return allowed[client]
  const ok = askClients ? await askUser(`Allow ${client}?`, `${client} wants to work on this project through pysees-mcp: read and change the model, run analyses and take screenshots of the viewport. Every change can be undone.`) : true
  setAgentPrefs({ allowed: { ...useAgent.getState().allowed, [client]: ok } })
  return ok
}

/** An agent's confirmation: asked only on the release channel with `askBefore`; otherwise allowed, and logged so the user sees it. */
export async function agentConfirm(message: string, tool: string): Promise<boolean> {
  if (TAB_CHANNEL === 'release' && useAgent.getState().askBefore) return askUser('The agent asks', message)
  logCall({ time: Date.now(), client: 'PySees', tool, args: '', ok: true, summary: `Allowed without asking: ${message.replace(/ Allow\?$/, '')}`, ms: 0 })
  return true
}
