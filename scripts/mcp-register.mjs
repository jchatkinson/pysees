#!/usr/bin/env node
// `npm run mcp:register [-- --print] [-- extra pysees-mcp args]`: registers the dev MCP server (`pysees-dev`, the bridge from source on
// the dev channel) with Claude Code for this repo (local scope). Node's own path is written in, so nvm isn't needed when it starts.
// From WSL with the Windows `claude` (it lives under /mnt/), the server is started through wsl.exe, since Windows can't run /home paths.
import { execFileSync, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const repo = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2), print = args.includes('--print'), extra = args.filter((a) => a !== '--print')
const which = (cmd) => { try { return execFileSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).trim() } catch { return '' } }

const claude = which('claude')
if (!claude && !print) { console.error('claude (Claude Code) is not on PATH.'); process.exit(1) }
const windowsClaude = !!process.env.WSL_DISTRO_NAME && claude.startsWith('/mnt/')
const server = [process.execPath, resolve(repo, 'bridge/src/main.ts'), 'mcp', '--dev', ...extra]
const command = windowsClaude ? ['wsl.exe', '-d', process.env.WSL_DISTRO_NAME, '--', ...server] : server
const add = ['mcp', 'add', '-s', 'local', 'pysees-dev', '--', ...command]

console.log(`claude ${add.join(' ')}${windowsClaude ? '\n(Windows claude from WSL: the server starts through wsl.exe)' : ''}`)
if (print) process.exit(0)
spawnSync(claude, ['mcp', 'remove', '-s', 'local', 'pysees-dev'], { cwd: repo, stdio: 'ignore' })
const r = spawnSync(claude, add, { cwd: repo, stdio: 'inherit' })
if (r.status !== 0) process.exit(r.status ?? 1)
spawnSync(claude, ['mcp', 'get', 'pysees-dev'], { cwd: repo, stdio: 'inherit' })
console.log('\nStart the dev server (npm run dev), open localhost:5173/studio, then a new Claude Code session in this repo: it pairs on its own.')
