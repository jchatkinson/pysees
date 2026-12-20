import { ArgError, unitsOf } from './args'
import type { Host, JsonSchema, ToolOut, AnyTool } from './types'
import { MODEL_TOOLS } from './tools/model'
import { BUILD_TOOLS } from './tools/build'
import { ANALYSIS_TOOLS } from './tools/analysis'
import { RESULTS_TOOLS } from './tools/results'
import { VIEW_TOOLS } from './tools/view'
import { WOOD_TOOLS } from './tools/wood'
import { REPORT_TOOLS } from './tools/report'
import { MOTION_TOOLS } from './tools/motion'
import { UNDERLAY_TOOLS } from './tools/underlay'

export const TOOLS: AnyTool[] = [...MODEL_TOOLS, ...BUILD_TOOLS, ...WOOD_TOOLS, ...MOTION_TOOLS, ...ANALYSIS_TOOLS, ...RESULTS_TOOLS, ...REPORT_TOOLS, ...VIEW_TOOLS, ...UNDERLAY_TOOLS]
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

/** The tool list as MCP's `tools/list` gives it. */
export const toolList = (): { name: string; description: string; inputSchema: JsonSchema; annotations: Record<string, boolean> }[] =>
  TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input, annotations: { readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive } }))

/** MCP `tools/call` content. */
export interface CallResult { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError?: boolean }

const MAX_TEXT = 200_000

/** Runs a tool against a host and shapes its answer for MCP: JSON text (with the revision after the call), images, or an error. */
export async function callTool(host: Host, name: string, args: unknown): Promise<CallResult & { out: ToolOut }> {
  const tool = BY_NAME.get(name)
  const err = (message: string, out: ToolOut = { error: message }) => ({ content: [{ type: 'text' as const, text: message }], isError: true, out })
  if (!tool) return err(`Unknown tool ${name}.`)
  let out: ToolOut
  try { out = await tool.run((args ?? {}) as Record<string, unknown>, host) } catch (e) {
    if (e instanceof ArgError) return err(e.message)
    return err(`${name} failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (out.error) return { ...err(out.data ? `${out.error}\n${JSON.stringify(out.data)}` : out.error, out) }
  const body = tool.readOnly ? out.data ?? {} : { ...(out.data as object), revision: host.revision() }
  let text = JSON.stringify(body)
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}… (truncated: page or narrow the target)`
  return { content: [...(out.data !== undefined || !out.images ? [{ type: 'text' as const, text }] : []), ...(out.images ?? []).map((i) => ({ type: 'image' as const, ...i }))], out }
}

export { unitsOf }
export type { Host } from './types'
