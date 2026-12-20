import type { ProjectDocument } from '@/app/lib/project/types'
import { useAgent } from './agentState'

/** Projects an agent's new_model, apply_template or import_script replaced (newest last, at most 3), so the agent's undo or the user
 * (Agent in the status bar) can bring one back. Kept in IndexedDB per tab (sessionStorage's id), so a reload keeps them; a day old,
 * they are dropped. Only the project comes back, not its undo history. */
export interface Replaced { doc: ProjectDocument; fileName: string | null; tool: string; time: number }

const MAX = 3, MAX_AGE_MS = 24 * 3600_000
const DB_NAME = 'pysees-agent', STORE = 'replaced'
let list: Replaced[] = []

const mirror = () => useAgent.setState({ replaced: list.map((r) => r.tool) })

function tabId(): string | null {
  try {
    let id = sessionStorage.getItem('pysees.tab')
    if (!id) sessionStorage.setItem('pysees.tab', (id = crypto.randomUUID()))
    return id
  } catch { return null }
}

let dbPromise: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> | null {
  if (typeof indexedDB === 'undefined') return null
  return dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => { dbPromise = null; reject(req.error) }
  })
}

async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await db()
  if (!d) return undefined
  return new Promise((resolve, reject) => { const r = f(d.transaction(STORE, mode).objectStore(STORE)); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
}

function save() {
  const id = tabId()
  if (id) void tx<unknown>('readwrite', (s) => (list.length ? s.put({ time: Date.now(), list }, id) : s.delete(id)) as IDBRequest<unknown>).catch(() => {})
}

/** On load: this tab's replaced projects (after a reload), and old ones of closed tabs dropped. */
export async function loadReplaced() {
  const id = tabId()
  try {
    const keys = (await tx('readonly', (s) => s.getAllKeys())) ?? []
    for (const k of keys) {
      const v = await tx<{ time: number; list: Replaced[] } | undefined>('readonly', (s) => s.get(k))
      if (k === id && v && !list.length) list = v.list
      else if (k !== id && (!v || Date.now() - v.time > MAX_AGE_MS)) await tx('readwrite', (s) => s.delete(k))
    }
  } catch { /* storage unavailable: memory only */ }
  mirror()
}

export function pushReplaced(r: Omit<Replaced, 'time'>) {
  list = [...list, { ...r, time: Date.now() }].slice(-MAX)
  mirror(); save()
}

export function popReplaced(): Replaced | undefined {
  const r = list[list.length - 1]
  if (r) { list = list.slice(0, -1); mirror(); save() }
  return r
}
