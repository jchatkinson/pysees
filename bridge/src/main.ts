#!/usr/bin/env node
/// <reference types="node" />
// pysees-mcp: `pysees-mcp [--dev] [--carapace <path>] [--root <dir>] [--max-runs n] [--no-keep-alive]` runs the companion for the Studio
// tab; `pysees-mcp mcp [same options]` is an MCP server on stdio (for Claude Desktop, Claude Code, ...) that relays tool calls to the tab
// through a running companion, or hosts the companion itself when none is running.
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { startCompanion, VERSION } from './companion.ts'
import { remoteAgent, serveMcp } from './mcp.ts'
import { FIRST_PORT, PORT_COUNT, PROTOCOL_VERSION } from '../../src/app/lib/companion/protocol.ts'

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

/** The port of a companion already running on this machine (same protocol), if any. */
async function findCompanion(): Promise<number | null> {
  const found = await Promise.all(Array.from({ length: PORT_COUNT }, async (_, i) => {
    try {
      const r = await fetch(`http://127.0.0.1:${FIRST_PORT + i}/whoami`, { signal: AbortSignal.timeout(400) })
      const w = await r.json() as { name?: string; protocol?: number }
      return w.name === 'pysees-mcp' && w.protocol === PROTOCOL_VERSION ? FIRST_PORT + i : null
    } catch { return null }
  }))
  return found.find((p) => p !== null) ?? null
}

/** A path from the environment; an extension's unset setting arrives as its literal `${user_config.…}` template, or empty. */
const envPath = (name: string) => { const v = process.env[name]?.trim(); return v && !v.includes('${') ? v : undefined }

function companionOptions() {
  const dev = flag('--dev')
  return { dev, origins: [STUDIO, ...(dev ? [DEV_STUDIO] : []), ...(arg('--origin') ? [arg('--origin')!] : [])], root: arg('--root') ?? envPath('PYSEES_ROOT') ?? join(homedir(), 'Documents', 'PySees'), studio: dev ? DEV_STUDIO : STUDIO }
}

/** MCP on stdio. stdout carries only MCP messages; logs go to stderr. */
async function mcp() {
  const log = (l: string) => console.error(`[pysees-mcp] ${l}`)
  const token = await loadToken(), o = companionOptions()
  let pairUrl = ''
  await serveMcp({
    version: VERSION, log,
    get pairUrl() { return pairUrl },
    connect: async (client) => {
      const port = await findCompanion()
      if (port !== null) {
        pairUrl = `${o.studio}/studio#pair=${port}.${token}`
        log(`relaying through the companion on port ${port}`)
        return remoteAgent(port, token, client)
      }
      const c = await startCompanion({ ...o, token, carapace: arg('--carapace'), maxRuns: Number(arg('--max-runs') ?? 1), log })
      pairUrl = `${o.studio}/studio#pair=${c.port}.${token}`
      log(`companion on 127.0.0.1:${c.port}${c.info.carapace ? '' : ` (no native runs: ${c.info.reason})`}`)
      return c.agent(client)
    },
  })
  process.exit(0)
}

async function main() {
  if (process.argv[2] === 'mcp') return mcp()
  if (flag('--help') || flag('-h')) {
    console.log(`pysees-mcp ${VERSION}: runs PySees models natively with Carapace for the PySees Studio tab, and connects AI agents to it.

  pysees-mcp          the companion: pair the Studio tab with the link it prints
  pysees-mcp mcp      an MCP server on stdio for an AI client (relays to a running companion, or hosts one)

  --carapace <path>   the Carapace CLI (default: PYSEES_CARAPACE, then carapace on PATH)
  --root <dir>        where run folders go (default: PYSEES_ROOT, then ~/Documents/PySees)
  --max-runs <n>      runs at once (default 1; the rest queue)
  --dev               allow http://localhost:5173 and a Carapace development build
  --origin <url>      also allow this Studio origin
  --no-keep-alive     cancel runs when the companion exits (default: they keep going)
  --port <n>          listen on this port instead of the first free one of 47610–47619`)
    return
  }
  const { dev, origins, root } = companionOptions()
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
