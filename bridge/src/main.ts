#!/usr/bin/env node
/// <reference types="node" />
// pysees-mcp: `pysees-mcp [--dev] [--carapace <path>] [--root <dir>] [--max-runs n] [--no-keep-alive]` runs the companion for the Studio
// tab; `pysees-mcp mcp [same options]` is an MCP server on stdio (for Claude Desktop, Claude Code, ...) that relays tool calls to the tab
// through a running companion of the same channel and build, or hosts the companion itself; `pysees-mcp doctor [--dev]` checks the setup.
// `--dev` is the dev channel (docs/mcp-channels-plan.md): its own ports, token and Studio origins (the Vite dev server), never the release's.
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { startCompanion, VERSION } from './companion.ts'
import { remoteAgent, serveMcp } from './mcp.ts'
import { configDir, devBuild, devPairFile } from './paths.ts'
import { carapaceVersion, expandPath, findCarapace } from './runner.ts'
import { channelFirstPort, PORT_COUNT, PROTOCOL_VERSION, type Channel, type WhoAmI } from '../../src/app/lib/companion/protocol.ts'
import WASM_BUILD from '../../src/app/carapace/wasm/build-info.json' with { type: 'json' }

const STUDIO = 'https://pysees.app'
/** Vite's port, or the next one when a second dev server is running. */
const DEV_STUDIOS = ['http://localhost:5173', 'http://localhost:5174']

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const flag = (name: string) => process.argv.includes(name)

const channel: Channel = flag('--dev') ? 'dev' : 'release'
const build = channel === 'dev' ? devBuild() : VERSION

/** The pairing token, made once per channel and kept (owner-only) so a paired tab reconnects after a restart. */
async function loadToken(): Promise<string> {
  const dir = configDir(channel), path = join(dir, 'token.json')
  try { const t = JSON.parse(await readFile(path, 'utf8')).token; if (typeof t === 'string' && t.length >= 24) return t } catch { /* make one */ }
  const token = randomBytes(24).toString('base64url')
  await mkdir(dir, { recursive: true })
  await writeFile(path, JSON.stringify({ token }), { mode: 0o600 })
  await chmod(path, 0o600).catch(() => {})
  return token
}

/** The companions answering on a channel's ports. */
async function companionsOn(c: Channel): Promise<{ port: number; who: WhoAmI }[]> {
  const found = await Promise.all(Array.from({ length: PORT_COUNT }, async (_, i) => {
    const port = channelFirstPort(c) + i
    try {
      const who = await (await fetch(`http://127.0.0.1:${port}/whoami`, { signal: AbortSignal.timeout(400) })).json() as WhoAmI
      return who.name === 'pysees-mcp' ? { port, who } : null
    } catch { return null }
  }))
  return found.filter((f) => f !== null)
}

/** The port of a companion to relay through: this channel, protocol and build (a dev companion with other code is not used). */
async function findCompanion(): Promise<number | null> {
  return (await companionsOn(channel)).find(({ who }) => who.protocol === PROTOCOL_VERSION && (who.channel ?? 'release') === channel && (who.build ?? who.version) === build)?.port ?? null
}

/** The dev Studio: the Vite dev server (5173, or 5174 when a second one runs) that serves the dev pairing endpoint. */
async function devStudio(): Promise<string | null> {
  // Vite answers any path with the app's page: only PySees' dev server answers this one with JSON.
  for (const s of DEV_STUDIOS) { try { if ((await fetch(`${s}/__pysees/dev-pair`, { signal: AbortSignal.timeout(600) })).headers.get('content-type')?.includes('json')) return s } catch { /* not running */ } }
  return null
}
const studioUrl = async () => channel === 'dev' ? (await devStudio()) ?? DEV_STUDIOS[0] : STUDIO

/** Dev: where Carapace probably is besides PATH: the installed release companion's copy (when the Studio bundles a release), and a
 * sibling ../carapace build. */
function devCarapaceFallbacks(): string[] {
  const exe = process.platform === 'win32' ? 'carapace.exe' : 'carapace'
  const installed = join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'pysees-mcp', exe)
  const sibling = resolve(import.meta.dirname, '../../../carapace/target/release', exe)
  return WASM_BUILD.release ? [installed, sibling] : [sibling, installed]
}

/** A path from the environment; an extension's unset setting arrives as its literal `${user_config.…}` template, or empty. */
const envPath = (name: string) => { const v = process.env[name]?.trim(); return v && !v.includes('${user_config') ? expandPath(v) : undefined }

function companionOptions() {
  const dev = channel === 'dev'
  return {
    dev, channel, build, origins: [...(dev ? DEV_STUDIOS : [STUDIO]), ...(arg('--origin') ? [arg('--origin')!] : [])],
    root: (arg('--root') ? expandPath(arg('--root')!) : undefined) ?? envPath('PYSEES_ROOT') ?? join(homedir(), 'Documents', dev ? 'PySees-dev' : 'PySees'),
    carapace: arg('--carapace'), ...(dev ? { carapaceFallbacks: devCarapaceFallbacks(), pairFile: devPairFile() } : {}),
  }
}

/** MCP on stdio. stdout carries only MCP messages; logs go to stderr. */
async function mcp() {
  const log = (l: string) => console.error(`[pysees-mcp] ${l}`)
  const token = await loadToken(), o = companionOptions()
  let port = 0, hosted: Awaited<ReturnType<typeof startCompanion>> | null = null
  await serveMcp({
    version: VERSION, log, serverName: channel === 'dev' ? 'pysees-dev' : 'pysees',
    pairUrl: async () => `${await studioUrl()}/studio#pair=${port}.${token}`,
    connect: async (client) => {
      const found = await findCompanion()
      if (found !== null) {
        port = found
        log(`relaying through the ${channel} companion on port ${port} (build ${build})`)
        return remoteAgent(port, token, client)
      }
      hosted = await startCompanion({ ...o, token, maxRuns: Number(arg('--max-runs') ?? 1), log })
      port = hosted.port
      log(`${channel} companion on 127.0.0.1:${port}, build ${build}${hosted.info.carapace ? '' : ` (no native runs: ${hosted.info.reason})`}`)
      return hosted.agent(client)
    },
  })
  await (hosted as { close(): Promise<void> } | null)?.close()
  process.exit(0)
}

/** `pysees-mcp doctor [--dev]`: one line per check, with the fix. */
async function doctor() {
  const ok = (good: boolean, line: string, fix?: string) => console.log(`${good ? 'ok  ' : 'FIX '} ${line}${!good && fix ? `\n       → ${fix}` : ''}`)
  console.log(`pysees-mcp ${VERSION}, ${channel} channel, build ${build}\n`)
  const major = Number(process.versions.node.split('.')[0])
  ok(major >= 24, `Node ${process.versions.node}`, 'Node 24 or newer runs the bridge from source.')
  const o = companionOptions(), path = findCarapace(o.carapace, o.carapaceFallbacks)
  const wasm = WASM_BUILD as { release: string | null; commit?: string | null }
  if (!path) ok(false, 'Carapace: not found', 'pass --carapace <path>, set PYSEES_CARAPACE, or put carapace on PATH.')
  else {
    try {
      const c = await carapaceVersion(path)
      const same = wasm.release ? c.release === wasm.release : !c.release && (!wasm.commit || !c.commit || wasm.commit === c.commit)
      ok(same, `Carapace ${c.release ?? `dev build ${c.commit?.slice(0, 7) ?? ''}`} at ${path}; the Studio's wasm is ${wasm.release ?? `dev build ${wasm.commit?.slice(0, 7) ?? ''}`}`, 'native runs need the same Carapace as the wasm: scripts/fetch-carapace.sh, or --carapace <matching binary>.')
      if (!c.release && channel === 'release') ok(false, 'a Carapace dev build needs the dev channel', 'add --dev.')
    } catch (e) { ok(false, `Carapace at ${path} did not answer: ${e}`) }
  }
  console.log(`${existsSync(join(configDir(channel), 'token.json')) ? 'ok  ' : '    '} pairing token in ${configDir(channel)}${existsSync(join(configDir(channel), 'token.json')) ? '' : ' (made on first start)'}`)
  for (const c of ['release', 'dev'] as const) {
    const found = await companionsOn(c)
    if (!found.length) console.log(`     ${c} companions: none running (ports ${channelFirstPort(c)}–${channelFirstPort(c) + PORT_COUNT - 1})`)
    for (const { port, who } of found) {
      const usable = who.protocol === PROTOCOL_VERSION && (who.channel ?? 'release') === c && (c !== channel || (who.build ?? who.version) === build)
      ok(usable, `${c} companion on ${port}: pysees-mcp ${who.version}, build ${who.build ?? who.version}, protocol ${who.protocol}${who.channel ? '' : ' (older: no channel)'}`,
        who.protocol !== PROTOCOL_VERSION ? `it speaks protocol ${who.protocol}, this one ${PROTOCOL_VERSION}: update or stop it.` : !who.channel && c === 'dev' ? 'an older companion on a dev port: stop it.' : 'another build: this one starts its own companion instead of relaying.')
    }
  }
  if (channel === 'dev') {
    const studio = await devStudio()
    ok(studio !== null, studio ? `dev Studio at ${studio} (pairs itself)` : 'dev Studio: no PySees dev server on 5173 or 5174 (or one started before dev pairing: restart it)', 'npm run dev')
    try { const p = JSON.parse(await readFile(devPairFile(), 'utf8')); ok(true, `dev pairing file: port ${p.port}, build ${p.build}`) } catch { console.log('     dev pairing file: none yet (written when a dev companion starts)') }
  } else console.log(`     Studio: ${STUDIO}${arg('--origin') ? ` and ${arg('--origin')}` : ''}`)
}

async function main() {
  if (process.argv[2] === 'mcp') return mcp()
  if (process.argv[2] === 'doctor') return doctor()
  if (flag('--help') || flag('-h')) {
    console.log(`pysees-mcp ${VERSION}: runs PySees models natively with Carapace for the PySees Studio tab, and connects AI agents to it.

  pysees-mcp          the companion: pair the Studio tab with the link it prints
  pysees-mcp mcp      an MCP server on stdio for an AI client (relays to a running companion, or hosts one)
  pysees-mcp doctor   checks Node, Carapace, running companions and (with --dev) the dev Studio

  --carapace <path>   the Carapace CLI (default: PYSEES_CARAPACE, then carapace on PATH)
  --root <dir>        where run folders go (default: PYSEES_ROOT, then ~/Documents/PySees, or PySees-dev with --dev)
  --max-runs <n>      runs at once (default 1; the rest queue)
  --dev               the dev channel: the Vite dev Studio (localhost:5173/5174), its own ports 47620–47629 and token, which a dev
                      Studio pairs with on its own; allows a Carapace development build
  --origin <url>      also allow this Studio origin
  --no-keep-alive     cancel runs when the companion exits (default: they keep going)
  --port <n>          listen on this port instead of the first free one of the channel's range (47610–47619)`)
    return
  }
  const o = companionOptions()
  const token = await loadToken()
  const c = await startCompanion({ ...o, token, port: arg('--port') ? Number(arg('--port')) : undefined, maxRuns: Number(arg('--max-runs') ?? 1), log: (l) => console.log(`[pysees-mcp] ${l}`) })
  const studio = await studioUrl()
  console.log(`pysees-mcp ${VERSION} (${channel}${channel === 'dev' ? `, build ${build}` : ''}) on 127.0.0.1:${c.port}, runs in ${o.root}`)
  console.log(c.info.carapace ? `Carapace ${c.info.carapace.release ?? `dev build ${c.info.carapace.commit ?? ''}`.trim()} (${c.info.carapace.path})` : `No native runs: ${c.info.reason}`)
  console.log(channel === 'dev' ? `\nThe dev Studio (${studio}/studio) pairs on its own.\n` : `\nPair the Studio: open ${studio}/studio#pair=${c.port}.${token}\n`)
  const stop = async () => {
    if (flag('--no-keep-alive')) c.runner.stopAll()
    await c.close()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

main().catch((e) => { console.error(`pysees-mcp: ${e instanceof Error ? e.message : e}`); process.exit(2) })
