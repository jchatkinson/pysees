import { toolList } from './index'
import { handleAgentCall } from './storeHost'

// WebMCP (plan §3 D): the same tools for an agent in the browser itself, where the page can register them. Feature-detected: Chrome's
// `document.modelContext` (earlier previews `navigator.modelContext`); absent elsewhere, at no cost. Calls go through the same consent,
// pause, log and undo grouping as the MCP bridge's.

interface ModelContext { registerTool(tool: { name: string; description: string; inputSchema: unknown; annotations?: unknown; execute: (input: unknown) => Promise<unknown> }): unknown }

const CLIENT = 'Browser agent'
let done = false

export function registerWebMcp(): boolean {
  const mc = ((document as unknown as { modelContext?: ModelContext }).modelContext ?? (navigator as unknown as { modelContext?: ModelContext }).modelContext)
  if (done || !mc?.registerTool) return false
  done = true
  for (const t of toolList()) {
    try { mc.registerTool({ name: `pysees_${t.name}`, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations, execute: (input) => handleAgentCall(t.name, input ?? {}, CLIENT) }) } catch { /* a name the browser refuses: leave it out */ }
  }
  return true
}
