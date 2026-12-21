import { useCompanion } from './client'
import { TAB_CHANNEL } from './channel'

/** The newest pysees-mcp release on GitHub, checked at most once a day while a released companion is paired, so the Studio (and `status`)
 * can say when the user's is older. Only GitHub's public API is asked; nothing about the user is sent. */
const KEY = 'pysees.mcpLatest', DAY = 24 * 3600_000
const RELEASES = 'https://api.github.com/repos/jchatkinson/pysees/releases?per_page=30'
export const MCPB_URL = 'https://pysees.app/download/pysees.mcpb'
export const INSTALL_SH = 'curl -fsSL https://pysees.app/install-mcp.sh | sh'
export const START_SH = '~/.local/share/pysees-mcp/pysees-mcp'
export const START_PS1 = '& "$env:LOCALAPPDATA\\pysees-mcp\\pysees-mcp.exe"'
export const INSTALL_PS1 = 'irm https://pysees.app/install-mcp.ps1 | iex'

/** Whether version a is older than b (x.y.z). */
export function older(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  return false
}

let checking = false
export async function checkLatest() {
  if (TAB_CHANNEL !== 'release' || checking) return
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { version: string; time: number } | null
    if (c && Date.now() - c.time < DAY) return useCompanion.setState({ latest: c.version })
    checking = true
    const releases = await (await fetch(RELEASES)).json() as { tag_name?: string; draft?: boolean; prerelease?: boolean }[]
    const tag = releases.find((r) => r.tag_name?.startsWith('pysees-mcp-v') && !r.draft && !r.prerelease)?.tag_name
    if (!tag) return
    const version = tag.slice('pysees-mcp-v'.length)
    localStorage.setItem(KEY, JSON.stringify({ version, time: Date.now() }))
    useCompanion.setState({ latest: version })
  } catch { /* offline or rate-limited: no notice */ } finally { checking = false }
}

/** "pysees-mcp 0.1.2 is available" for a paired companion that is older, else null. */
export function updateNotice(version: string | undefined, latest: string | null): string | null {
  return version && latest && older(version, latest) ? `pysees-mcp ${latest} is available (this companion is ${version}).` : null
}
