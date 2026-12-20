import buildInfo from '@/app/carapace/wasm/build-info.json'
import { engineMismatch, useCompanion } from '@/app/lib/companion/client'
import { STUDIO_BUILD, TAB_CHANNEL } from '@/app/lib/companion/channel'
import { INSTALL_PS1, INSTALL_SH, MCPB_URL, updateNotice } from '@/app/lib/companion/latest'

/** The builds talking to each other: this tab, its companion, the bundled and the native Carapace. */
export function versions(): { versions: Record<string, string>; warnings: string[] } {
  const { info, status, latest } = useCompanion.getState(), wasm = buildInfo as { release: string | null; commit?: string | null }
  const carapace = (c: { release: string | null; commit?: string | null; dirty?: boolean }) => c.release ?? `dev build ${c.commit?.slice(0, 7) ?? '?'}${c.dirty ? '-dirty' : ''}`
  const warnings: string[] = []
  if (info && (info.channel ?? 'release') !== TAB_CHANNEL) warnings.push(`The companion is on the ${info.channel ?? 'release'} channel and this Studio on ${TAB_CHANNEL}.`)
  const mismatch = status === 'paired' ? engineMismatch(info) : null
  if (mismatch) warnings.push(`Native runs are off: ${mismatch}`)
  const update = updateNotice(info?.version, latest)
  if (update) warnings.push(`${update} Tell the user: in Claude Desktop, download ${MCPB_URL} and open it; otherwise run \`${INSTALL_SH}\` (Windows PowerShell: \`${INSTALL_PS1}\`).`)
  return {
    versions: {
      channel: TAB_CHANNEL, studio: STUDIO_BUILD,
      companion: info ? `pysees-mcp ${info.version}${info.build && info.build !== info.version ? ` (${info.build})` : ''}${status === 'paired' ? '' : `, ${status}`}` : 'not paired',
      carapaceWasm: carapace(wasm),
      ...(info?.carapace ? { carapaceNative: carapace(info.carapace) } : {}),
    },
    warnings,
  }
}
