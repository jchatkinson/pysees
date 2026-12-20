/// <reference types="node" />
// Where each channel keeps its state, and what a dev build is. Plain Node: also imported by vite.config.ts (the dev pairing endpoint).
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Channel } from '../../src/app/lib/companion/protocol.ts'

/** The config folder (token, dev pairing): `pysees-mcp` for release, `pysees-mcp-dev` for dev. */
export function configDir(channel: Channel = 'release') {
  const name = channel === 'dev' ? 'pysees-mcp-dev' : 'pysees-mcp'
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), name)
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', name)
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), name)
}

/** A dev companion's `{ port, token, build }`, read by the Vite dev server so a dev tab pairs on its own. */
export const devPairFile = () => join(configDir('dev'), 'pair.json')

/** A dev bridge's build: its commit and a hash of its sources (and the shared protocol), so two dev companions relay only when their
 * code is the same, uncommitted edits included. */
export function devBuild(): string {
  // Only from source (the release bundle is CommonJS, without import.meta.url, and never a dev build).
  const HERE = dirname(fileURLToPath(import.meta.url))
  let commit = 'nogit'
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: HERE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { /* not a checkout */ }
  const h = createHash('sha256')
  const files = [...readdirSync(HERE).filter((f) => f.endsWith('.ts')).sort().map((f) => join(HERE, f)), join(HERE, '../../src/app/lib/companion/protocol.ts')]
  for (const f of files) { try { h.update(f.slice(HERE.length)); h.update(readFileSync(f)) } catch { /* missing: part of the hash anyway */ } }
  return `${commit}.${h.digest('hex').slice(0, 8)}`
}
