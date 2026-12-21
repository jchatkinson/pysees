/// <reference types="node" />
// Native runs (plan §5): one folder per run under <root>/runs/<runId>/ with input.json, pysees.json, project.pysees.py, run.json and
// the results store in store/. Runs are `carapace run --store store --progress` children, detached so they outlive the companion
// (and Ctrl+C on it); cancel writes `cancel` on their stdin.
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { accessSync, chmodSync, constants, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { mkdir, readdir, readFile, rm, stat, writeFile, rename, realpath } from 'node:fs/promises'
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path'
import type { CarapaceBinary, NativeRun, RunStartParams } from '../../src/app/lib/companion/protocol.ts'

/** Store files the data socket serves (Carapace `StoreFile::ALL`), plus the PySees files next to the store. */
export const STORE_FILES = ['manifest.json', 'steps.dat', 'frames.dat', 'frames.idx', 'tiles.dat', 'tiles.idx', 'summary.dat', 'modal.json', 'attempts.jsonl', 'events.jsonl']
export const RUN_FILES = ['pysees.json', 'project.pysees.py']
const RUN_ID = /^[A-Za-z0-9_.-]{1,80}$/

/** A path as a user types it in a setting: `~`, `%VAR%` (Windows) and `$VAR` / `${VAR}` expanded, surrounding quotes dropped. */
export function expandPath(p: string): string {
  return p.trim().replace(/^"(.*)"$/, '$1')
    .replace(/^~(?=$|[\\/])/, homedir())
    .replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, v) => process.env[v] ?? process.env[Object.keys(process.env).find((k) => k.toUpperCase() === v.toUpperCase()) ?? ''] ?? m)
    .replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (m, v) => process.env[v] ?? m)
}

/** The Carapace a Claude Desktop extension carries: `server/carapace/<platform>-<arch>/` beside the bundled script. */
export function bundledCarapace(script = process.argv[1]): string | null {
  if (!script) return null
  const path = join(dirname(script), 'carapace', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'carapace.exe' : 'carapace')
  if (!existsSync(path)) return null
  // An extension unpacked without file modes leaves it unrunnable.
  if (process.platform !== 'win32') { try { accessSync(path, constants.X_OK) } catch { try { chmodSync(path, 0o755) } catch { /* reported when it fails to run */ } } }
  return path
}

/** Finds the Carapace binary: `--carapace`, `PYSEES_CARAPACE`, then the one beside pysees-mcp (release archive) or in the extension, then
 * `carapace` on PATH, then `fallbacks` (dev: other likely places). */
export function findCarapace(flag?: string, fallbacks: string[] = []): string | null {
  // An MCP bundle's optional setting may arrive empty or unsubstituted: either means none.
  const env = process.env.PYSEES_CARAPACE, explicit = flag ?? (env?.trim() && !env.includes('${user_config') ? env : undefined)
  if (explicit) { const p = expandPath(explicit); return existsSync(p) ? resolve(p) : null }
  const names = process.platform === 'win32' ? ['carapace.exe'] : ['carapace']
  // A release zip ships carapace beside the pysees-mcp executable (a single executable's execPath is itself).
  const own = basename(process.execPath).toLowerCase().startsWith('pysees-mcp') ? [dirname(process.execPath)] : []
  for (const dir of own) for (const n of names) if (existsSync(join(dir, n))) return join(dir, n)
  const bundled = bundledCarapace()
  if (bundled) return bundled
  for (const dir of (process.env.PATH ?? '').split(delimiter)) for (const n of names) if (dir && existsSync(join(dir, n))) return join(dir, n)
  return fallbacks.find((f) => existsSync(f)) ?? null
}

/** The command for a Carapace path: a `.js`/`.mjs` script (the tests' fake Carapace) runs through Node, which Windows needs. */
function command(path: string, args: string[]): [string, string[]] {
  return /\.m?js$/.test(path) ? [process.execPath, [path, ...args]] : [path, args]
}

/** `carapace version`: what the binary is (release, commit, store version, features). */
export function carapaceVersion(path: string): Promise<CarapaceBinary> {
  return new Promise((ok, fail) => execFile(...command(path, ['version']), { timeout: 10_000 }, (err, stdout) => {
    if (err) return fail(err)
    try { const v = JSON.parse(stdout); ok({ path, release: v.release ?? null, commit: v.commit ?? null, dirty: v.dirty === true, engineVersion: v.engineVersion, storeVersion: v.storeVersion, features: v.features ?? [] }) } catch (e) { fail(e) }
  }))
}

interface Live { child: ChildProcess; record: unknown }

export interface RunnerEvents {
  status(run: NativeRun): void
  progress(runId: string, record: unknown): void
}

export class Runner {
  private live = new Map<string, Live>()
  private queue: { params: RunStartParams }[] = []
  readonly runsDir: string
  readonly root: string
  private carapace: string | null
  private maxRuns: number
  private events: RunnerEvents

  constructor(root: string, carapace: string | null, maxRuns: number, events: RunnerEvents) {
    this.root = root
    this.carapace = carapace
    this.maxRuns = maxRuns
    this.events = events
    this.runsDir = join(root, 'runs')
  }

  /** Creates the root and marks runs left `running` by a companion that is gone: still alive (by pid) stays running, else
   * `interrupted`. */
  async init() {
    await mkdir(this.runsDir, { recursive: true })
    for (const run of await this.list()) {
      if (run.status !== 'running' && run.status !== 'queued') continue
      const pid = (await this.readRunJson(run.runId))?.pid as number | undefined
      if (run.status === 'running' && pid && alive(pid)) continue
      await this.update(run.runId, { status: 'interrupted', finishedAt: Date.now() })
    }
  }

  dirOf(runId: string) {
    if (!RUN_ID.test(runId)) throw new Error(`bad run id ${runId}`)
    return join(this.runsDir, runId)
  }

  /** A file of a run the data socket may serve, resolved and checked to be inside the run's folder. */
  async filePath(runId: string, file: string): Promise<string> {
    const dir = this.dirOf(runId)
    const path = STORE_FILES.includes(file) ? join(dir, 'store', file) : RUN_FILES.includes(file) ? join(dir, file) : null
    if (!path) throw new Error(`${file}: not a run file`)
    const real = await realpath(path)
    if (!real.startsWith((await realpath(dir)) + sep)) throw new Error(`${file}: outside the run folder`)
    return real
  }

  async list(): Promise<NativeRun[]> {
    const out: NativeRun[] = []
    for (const id of await readdir(this.runsDir).catch(() => [] as string[])) {
      if (!RUN_ID.test(id)) continue
      const r = await this.readRunJson(id)
      if (r) out.push(await this.describe(id, r))
    }
    return out.sort((a, b) => b.startedAt - a.startedAt)
  }

  async start(params: RunStartParams): Promise<NativeRun> {
    if (!this.carapace) throw new Error('No Carapace binary: start the companion with --carapace <path> or put carapace on PATH.')
    const dir = this.dirOf(params.runId)
    if (existsSync(dir)) throw new Error(`run ${params.runId} exists`)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'input.json'), JSON.stringify(params.input))
    await writeFile(join(dir, 'pysees.json'), JSON.stringify(params.info))
    if (params.project) await writeFile(join(dir, 'project.pysees.py'), params.project)
    const runJson = { runId: params.runId, label: params.label, startedAt: Date.now(), status: 'queued', threads: params.threads, precision: params.precision, recordEvery: params.recordEvery, inputHash: params.inputHash }
    await this.writeRunJson(params.runId, runJson)
    this.queue.push({ params })
    this.pump()
    return this.describe(params.runId, runJson)
  }

  private pump() {
    while (this.live.size < this.maxRuns && this.queue.length) {
      const { params } = this.queue.shift()!
      void this.spawnRun(params)
    }
  }

  private async spawnRun(p: RunStartParams) {
    const dir = this.dirOf(p.runId)
    const args = ['run', '--store', 'store', '--progress', '--threads', String(p.threads), '--precision', p.precision, '--input-hash', p.inputHash]
    if (p.recordEvery?.some((n) => n > 1)) args.push('--record-every', p.recordEvery.map((n) => Math.max(1, Math.floor(n))).join(','))
    args.push('input.json')
    const child = spawn(...command(this.carapace!, args), { cwd: dir, detached: true, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const live: Live = { child, record: null }
    this.live.set(p.runId, live)
    await this.update(p.runId, { status: 'running', pid: child.pid })
    let stdout = '', stderrTail = '', pending = ''
    child.stdout!.on('data', (d: Buffer) => { stdout += d.toString() })
    child.stderr!.on('data', (d: Buffer) => {
      pending += d.toString()
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('{')) { stderrTail = (stderrTail + line + '\n').slice(-2000); continue }
        try { live.record = JSON.parse(line); this.events.progress(p.runId, live.record) } catch { /* not a record */ }
      }
    })
    child.on('error', (e) => { stderrTail += String(e) })
    child.on('close', (code) => {
      this.live.delete(p.runId)
      let status: NativeRun['status'] = code === 0 ? 'complete' : 'failed', error: string | undefined
      try {
        const summary = JSON.parse(stdout.trim().split('\n').pop() ?? '{}')
        if (summary.status === 'cancelled') status = 'cancelled'
        if (summary.error) error = typeof summary.error === 'string' ? summary.error : JSON.stringify(summary.error)
        if (summary.valid === false) error = JSON.stringify(summary.errors)
      } catch { /* no summary: crashed */ }
      if (status === 'failed' && !error) error = stderrTail.trim() || `carapace exited with ${code}`
      void this.update(p.runId, { status, error, finishedAt: Date.now(), pid: undefined }).finally(() => this.pump())
    })
  }

  async cancel(runId: string) {
    const queued = this.queue.findIndex((q) => q.params.runId === runId)
    if (queued >= 0) { this.queue.splice(queued, 1); await this.update(runId, { status: 'cancelled', finishedAt: Date.now() }); return }
    const live = this.live.get(runId)
    if (live) {
      live.child.stdin!.write('cancel\n')
      // Not stopped in 10 s: killed (the store keeps what was committed).
      setTimeout(() => { if (this.live.get(runId) === live) live.child.kill() }, 10_000).unref()
      return
    }
    // A run adopted from an earlier companion: no stdin; stop it by pid.
    const pid = (await this.readRunJson(runId))?.pid as number | undefined
    if (pid && alive(pid)) process.kill(pid)
  }

  async remove(runId: string) {
    if (this.live.has(runId)) throw new Error('the run is still going: cancel it first')
    await rm(this.dirOf(runId), { recursive: true, force: true })
  }

  /** The latest progress record of a run this companion started. */
  lastRecord(runId: string) { return this.live.get(runId)?.record ?? null }

  /** Stops runs this companion started (when it exits without --keep-alive). */
  stopAll() { for (const [, live] of this.live) live.child.stdin?.write('cancel\n') }

  private async readRunJson(runId: string): Promise<Record<string, unknown> | null> {
    try { return JSON.parse(await readFile(join(this.dirOf(runId), 'run.json'), 'utf8')) } catch { return null }
  }

  private async writeRunJson(runId: string, r: Record<string, unknown>) {
    const path = join(this.dirOf(runId), 'run.json')
    await writeFile(path + '.tmp', JSON.stringify(r, null, 1))
    await rename(path + '.tmp', path)
  }

  private async update(runId: string, patch: Record<string, unknown>) {
    const r = { ...(await this.readRunJson(runId)), ...patch }
    for (const k of Object.keys(patch)) if (patch[k] === undefined) delete r[k]
    await this.writeRunJson(runId, r)
    this.events.status(await this.describe(runId, r))
  }

  private async describe(runId: string, r: Record<string, unknown>): Promise<NativeRun> {
    const dir = this.dirOf(runId)
    let storeBytes = 0
    for (const f of STORE_FILES) storeBytes += (await stat(join(dir, 'store', f)).catch(() => null))?.size ?? 0
    return {
      runId, label: r.label as string | undefined, startedAt: Number(r.startedAt ?? 0), finishedAt: r.finishedAt as number | undefined,
      status: (r.status as NativeRun['status']) ?? 'interrupted', error: r.error as string | undefined, threads: Number(r.threads ?? 1),
      precision: (r.precision as 'f32' | 'f64') ?? 'f32', inputHash: String(r.inputHash ?? ''), dir, storeBytes, hasProject: existsSync(join(dir, 'project.pysees.py')),
    }
  }
}

function alive(pid: number) {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}
