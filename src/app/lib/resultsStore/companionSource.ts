import type { DataJsonReply } from '@/app/lib/companion/protocol'
import type { ByteSource, StoreFile } from './reader'

/** The companion's data socket, opened by the results worker with a one-time ticket from the tab's control connection: byte reads of
 * native runs' files, answered as `[u32 id][bytes]` binary frames or JSON (size, error). */
export class CompanionData {
  private ws: WebSocket
  private next = 1
  private pending = new Map<number, { ok: (v: ArrayBuffer | number) => void; fail: (e: Error) => void }>()
  closed = false

  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.binaryType = 'arraybuffer'
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const r = JSON.parse(e.data) as DataJsonReply
        const p = this.pending.get(r.id)
        this.pending.delete(r.id)
        if ('error' in r) p?.fail(new Error(r.error)); else p?.ok(r.size)
        return
      }
      const buf = e.data as ArrayBuffer, id = new DataView(buf).getUint32(0, true)
      const p = this.pending.get(id)
      this.pending.delete(id)
      p?.ok(buf.slice(4))
    }
    ws.onclose = () => {
      this.closed = true
      for (const [, p] of this.pending) p.fail(new Error('companion not connected'))
      this.pending.clear()
    }
  }

  static open(port: number, ticket: string): Promise<CompanionData> {
    return new Promise((ok, fail) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/data?ticket=${encodeURIComponent(ticket)}`)
      ws.onopen = () => ok(new CompanionData(ws))
      ws.onerror = () => fail(new Error('companion not connected'))
    })
  }

  private ask<T extends ArrayBuffer | number>(body: Record<string, unknown>): Promise<T> {
    if (this.closed) return Promise.reject(new Error('companion not connected'))
    return new Promise((ok, fail) => {
      const id = this.next++
      this.pending.set(id, { ok: ok as (v: ArrayBuffer | number) => void, fail })
      this.ws.send(JSON.stringify({ ...body, id }))
    })
  }

  size(runId: string, file: string) { return this.ask<number>({ runId, file, size: true }) }
  read(runId: string, file: string, at: number, length: number) { return this.ask<ArrayBuffer>({ runId, file, at, length }) }
  close() { this.ws.close() }
}

/** A native run's store, read through the companion. A file not written yet reads as size 0 (as from OPFS). */
export class CompanionSource implements ByteSource {
  private data: CompanionData
  private runId: string
  constructor(data: CompanionData, runId: string) { this.data = data; this.runId = runId }
  async size(file: StoreFile) {
    // An older companion doesn't serve the newer store files (`attempts.jsonl`, `events.jsonl`): they read as absent.
    try { return await this.data.size(this.runId, file) } catch (e) { if (/not found|not a run file/.test(String(e))) return 0; throw e }
  }
  read(file: StoreFile, at: number, length: number) { return length === 0 ? Promise.resolve(new ArrayBuffer(0)) : this.data.read(this.runId, file, at, length) }
  /** A text file next to the store (`pysees.json`, `project.pysees.py`), or null when absent. */
  async text(file: string): Promise<string | null> {
    try {
      const n = await this.data.size(this.runId, file)
      return new TextDecoder().decode(n ? await this.data.read(this.runId, file, 0, n) : new ArrayBuffer(0))
    } catch (e) { if (String(e).includes('not found')) return null; throw e }
  }
}
