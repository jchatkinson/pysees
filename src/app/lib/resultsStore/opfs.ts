// Browser runs' results in the origin private file system: one directory per run under `pysees-runs/`, holding Carapace's
// results store (`reader.ts`), `pysees.json` (`PyseesRunInfo`) and `project.pysees.py` (the project the run was made from).
// The writer side (`openRunSink`) needs sync access handles, so it runs only in a dedicated worker (the Carapace worker);
// readers use `File.slice`, which also works while the writer holds its handles (`docs/opfs-spike.md`).
import { STORE_FILES, type ByteSource, type StoreFile } from './reader'

export const RUNS_DIR = 'pysees-runs'
export const RUN_INFO = 'pysees.json'
export const RUN_PROJECT = 'project.pysees.py'

// Sync access handles are in the WebWorker lib only.
interface SyncHandle { write(data: ArrayBufferView, options?: { at?: number }): number; truncate(size: number): void; flush(): void; close(): void }
type SyncCapable = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncHandle> }

export async function runsDir(): Promise<FileSystemDirectoryHandle> {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(RUNS_DIR, { create: true })
}

export async function runDir(runId: string, create = false): Promise<FileSystemDirectoryHandle> {
  return (await runsDir()).getDirectoryHandle(runId, { create })
}

/** Every stored run's id (directory name). */
export async function runIds(): Promise<string[]> {
  const ids: string[] = []
  for await (const [name, handle] of (await runsDir()) as unknown as AsyncIterable<[string, FileSystemHandle]>) if (handle.kind === 'directory') ids.push(name)
  return ids
}

export async function deleteRunDir(runId: string): Promise<void> {
  try { await (await runsDir()).removeEntry(runId, { recursive: true }) } catch (e) { if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e }
}

async function syncHandle(dir: FileSystemDirectoryHandle, name: string): Promise<SyncHandle> {
  return ((await dir.getFileHandle(name, { create: true })) as SyncCapable).createSyncAccessHandle()
}

/** Writes a whole small file (worker only). */
export async function writeFileSync(dir: FileSystemDirectoryHandle, name: string, text: string): Promise<void> {
  const h = await syncHandle(dir, name)
  try { h.truncate(0); h.write(new TextEncoder().encode(text), { at: 0 }) } finally { h.close() }
}

export async function readText(dir: FileSystemDirectoryHandle, name: string): Promise<string | null> {
  try { return await (await (await dir.getFileHandle(name)).getFile()).text() } catch { return null }
}

/** Marks the browser's quota error in the message, since only the message crosses Carapace's sink boundary. */
export const QUOTA_MARK = 'QuotaExceededError'
function guarded(write: () => void) {
  try { write() } catch (e) {
    if (e instanceof DOMException && e.name === QUOTA_MARK) throw new Error(`${QUOTA_MARK}: ${e.message}`, { cause: e })
    throw e
  }
}

/** A Carapace `StoreSink` writing a run's store through sync access handles (dedicated worker only). `close` releases them. */
export async function openRunSink(dir: FileSystemDirectoryHandle) {
  const handles = await Promise.all(STORE_FILES.map(async (name) => { const h = await syncHandle(dir, name); h.truncate(0); return h }))
  return {
    sink: {
      write: (file: number, at: number, bytes: Uint8Array) => guarded(() => { handles[file].write(bytes, { at }) }),
      replace: (file: number, bytes: Uint8Array) => guarded(() => { const h = handles[file]; h.truncate(0); h.write(bytes, { at: 0 }) }),
      flush: () => guarded(() => handles.forEach((h) => h.flush())),
    },
    close: () => handles.forEach((h) => { try { h.close() } catch { /* already closed */ } }),
  }
}

/** Reads a run's store files by `File.slice`. A file handle is fetched once; its `File` again on every read, so a store
 * that is still being written reads at its current size. */
export class OpfsSource implements ByteSource {
  private dir: FileSystemDirectoryHandle
  private handles = new Map<StoreFile, Promise<FileSystemFileHandle | null>>()
  constructor(dir: FileSystemDirectoryHandle) { this.dir = dir }
  private handle(file: StoreFile) {
    let h = this.handles.get(file)
    if (!h) { h = this.dir.getFileHandle(file).catch(() => null); this.handles.set(file, h) }
    return h
  }
  async size(file: StoreFile) { const h = await this.handle(file); if (!h) { this.handles.delete(file); return 0 } return (await h.getFile()).size }
  async read(file: StoreFile, at: number, length: number) {
    const h = await this.handle(file)
    if (!h) throw new Error(`${file}: not found`)
    return (await h.getFile()).slice(at, at + length).arrayBuffer()
  }
}

/** Reads a store from files the user picked (`<input webkitdirectory>`): `File.slice` reads lazily. */
export class FilesSource implements ByteSource {
  private files: Map<string, File>
  constructor(files: Iterable<File>) { this.files = new Map([...files].map((f) => [f.name, f])) }
  async size(file: StoreFile) { return this.files.get(file)?.size ?? 0 }
  async read(file: StoreFile, at: number, length: number) {
    const f = this.files.get(file)
    if (!f) throw new Error(`${file}: not in the folder`)
    return f.slice(at, at + length).arrayBuffer()
  }
  text(name: string): Promise<string> | null { return this.files.get(name)?.text() ?? null }
}
