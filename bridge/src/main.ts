#!/usr/bin/env node
/// <reference types="node" />
// pysees-mcp, role runner: `node bridge/src/main.ts [--dev] [--carapace <path>] [--root <dir>] [--max-runs n] [--keep-alive|--no-keep-alive]`
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { startCompanion, VERSION } from './companion.ts'

const STUDIO = 'https://pysees.app'
const DEV_STUDIO = 'http://localhost:5173'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const flag = (name: string) => process.argv.includes(name)

function configDir() {
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'pysees-mcp')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'pysees-mcp')
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'pysees-mcp')
}

/** The pairing token, made once and kept (owner-only) so a paired tab reconnects after a restart. */
async function loadToken(): Promise<string> {
  const dir = configDir(), path = join(dir, 'token.json')
  try { const t = JSON.parse(await readFile(path, 'utf8')).token; if (typeof t === 'string' && t.length >= 24) return t } catch { /* make one */ }
  const token = randomBytes(24).toString('base64url')
  await mkdir(dir, { recursive: true })
  await writeFile(path, JSON.stringify({ token }), { mode: 0o600 })
  await chmod(path, 0o600).catch(() => {})
  return token
}

async function main() {
  if (flag('--help') || flag('-h')) {
    console.log(`pysees-mcp ${VERSION}: runs PySees models natively with Carapace, for the PySees Studio tab.

  --carapace <path>   the Carapace CLI (default: PYSEES_CARAPACE, then carapace on PATH)
  --root <dir>        where run folders go (default: ~/Documents/PySees)
  --max-runs <n>      runs at once (default 1; the rest queue)
  --dev               allow http://localhost:5173 and a Carapace development build
  --origin <url>      also allow this Studio origin
  --no-keep-alive     cancel runs when the companion exits (default: they keep going)
  --port <n>          listen on this port instead of the first free one of 47610–47619`)
    return
  }
  const dev = flag('--dev')
  const origins = [STUDIO, ...(dev ? [DEV_STUDIO] : []), ...(arg('--origin') ? [arg('--origin')!] : [])]
  const root = arg('--root') ?? join(homedir(), 'Documents', 'PySees')
  const token = await loadToken()
  const c = await startCompanion({ root, token, origins, dev, carapace: arg('--carapace'), port: arg('--port') ? Number(arg('--port')) : undefined, maxRuns: Number(arg('--max-runs') ?? 1), log: (l) => console.log(`[pysees-mcp] ${l}`) })
  const studio = dev ? DEV_STUDIO : STUDIO
  console.log(`pysees-mcp ${VERSION} on 127.0.0.1:${c.port}, runs in ${root}`)
  console.log(c.info.carapace ? `Carapace ${c.info.carapace.release ?? `dev build ${c.info.carapace.commit ?? ''}`.trim()} (${c.info.carapace.path})` : `No native runs: ${c.info.reason}`)
  console.log(`\nPair the Studio: open ${studio}/studio#pair=${c.port}.${token}\n`)
  const stop = async () => {
    if (flag('--no-keep-alive')) c.runner.stopAll()
    await c.close()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

main().catch((e) => { console.error(`pysees-mcp: ${e instanceof Error ? e.message : e}`); process.exit(2) })
