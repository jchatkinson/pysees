import { create } from 'zustand'

/** One agent tool call, as the activity log shows it. */
export interface AgentLogEntry { id: number; time: number; client: string; tool: string; args: string; ok: boolean; summary: string; ms: number }

/** The tab's side of agent access: who is connected, who the user allowed this session, a pause switch, the activity log and a pending
 * question for the user. Not saved: every session asks again. */
export interface AgentState {
  clients: string[]
  allowed: Record<string, boolean>
  paused: boolean
  /** The tool running now. */
  busy: { client: string; tool: string } | null
  log: AgentLogEntry[]
  ask: { title: string; message: string; resolve: (ok: boolean) => void } | null
}

export const useAgent = create<AgentState>(() => ({ clients: [], allowed: {}, paused: false, busy: null, log: [], ask: null }))

const MAX_LOG = 200
let nextLog = 1
export function logCall(e: Omit<AgentLogEntry, 'id'>) { useAgent.setState((s) => ({ log: [{ ...e, id: nextLog++ }, ...s.log].slice(0, MAX_LOG) })) }

/** Asks the user in the tab (one question at a time; a newer one waits). */
export async function askUser(title: string, message: string): Promise<boolean> {
  while (useAgent.getState().ask) await new Promise((r) => setTimeout(r, 200))
  return new Promise((resolve) => useAgent.setState({ ask: { title, message, resolve: (ok) => { useAgent.setState({ ask: null }); resolve(ok) } } }))
}
