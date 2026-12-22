import type { AnalysisCommand } from '@/app/types/analysisCommands'
import { op } from './edit'

// The analysis history: commands up to `cursor` are active. Undo/redo move the cursor (`cursor` policy); edits are not undoable.

export const analysisPush = op<{ command: AnalysisCommand }>({
  id: 'analysis.push', label: 'Add analysis command', history: 'none', internal: true,
  apply: ({ project: { analysis: h } }, p) => {
    const commands = [...h.commands.slice(0, h.cursor + 1), p.command]
    return { project: { analysis: { commands, cursor: commands.length - 1 } }, selection: { analysis: { index: null, insertAt: null } } }
  },
})

/** Replace the whole sequence (the agent's `set_analysis`). */
export const analysisSet = op<{ commands: AnalysisCommand[] }>({
  id: 'analysis.set', label: 'Set analysis sequence', history: 'none', internal: true,
  apply: (_c, p) => ({ project: { analysis: { commands: [...p.commands], cursor: p.commands.length - 1 } }, selection: { analysis: { index: null, insertAt: null } } }),
})

/** Insert at `at` among the active commands (the end when null); inactive commands after the cursor are dropped. */
export const analysisInsert = op<{ command: AnalysisCommand; at: number | null }>({
  id: 'analysis.insert', label: 'Insert analysis command', history: 'none', internal: true,
  apply: ({ project: { analysis: h } }, p) => {
    const active = h.commands.slice(0, h.cursor + 1)
    const at = Math.max(0, Math.min(active.length, p.at ?? active.length))
    return { project: { analysis: { commands: [...active.slice(0, at), p.command, ...active.slice(at)], cursor: h.cursor + 1 } }, selection: { analysis: { index: null, insertAt: at + 1 } } }
  },
})

export const analysisUpdate = op<{ index: number; command: AnalysisCommand }>({
  id: 'analysis.update', label: 'Edit analysis command', history: 'none', internal: true,
  apply: ({ project: { analysis: h } }, p) => {
    if (p.index < 0 || p.index >= h.commands.length) return {}
    const commands = [...h.commands]
    // Editing a command's parameters must not silently re-enable it.
    commands[p.index] = commands[p.index].disabled && p.command.disabled === undefined ? { ...p.command, disabled: true } : p.command
    return { project: { analysis: { ...h, commands } } }
  },
})

export const analysisToggle = op<{ index: number }>({
  id: 'analysis.toggle', label: 'Enable / disable analysis command', history: 'none', internal: true,
  apply: ({ project: { analysis: h } }, p) => {
    const old = h.commands[p.index]
    if (!old) return {}
    const commands = [...h.commands]
    commands[p.index] = { ...old, disabled: old.disabled ? undefined : true }
    return { project: { analysis: { ...h, commands } } }
  },
})

/** Enable or disable every command; no change (so results are kept) when they already are. */
export const analysisToggleAll = op<{ disabled: boolean }>({
  id: 'analysis.toggleAll', label: 'Enable / disable all analysis commands', history: 'none', internal: true,
  apply: ({ project: { analysis: h } }, { disabled }) => {
    if (h.commands.every((c) => !!c.disabled === disabled)) return {}
    return { project: { analysis: { ...h, commands: h.commands.map((c) => (!!c.disabled === disabled ? c : { ...c, disabled: disabled || undefined })) } } }
  },
})

export const analysisMove = op<{ from: number; to: number }>({
  id: 'analysis.move', label: 'Move analysis command', history: 'none', internal: true,
  apply: ({ project: { analysis: h }, selection }, { from, to: toIndex }) => {
    const { commands } = h
    if (from === toIndex || from < 0 || from >= commands.length) return {}
    const to = Math.max(0, Math.min(commands.length, toIndex))
    const next = [...commands]
    const [item] = next.splice(from, 1)
    const insertAt = to > from ? to - 1 : to
    next.splice(insertAt, 0, item)
    let cursor = h.cursor
    if (from <= cursor && insertAt > cursor) cursor -= 1
    else if (from > cursor && insertAt <= cursor) cursor += 1
    const remap = (idx: number | null) => (idx === null ? null : idx === from ? insertAt : from < idx && idx < to ? idx - 1 : to <= idx && idx < from ? idx + 1 : idx)
    return { project: { analysis: { commands: next, cursor } }, selection: { analysis: { index: remap(selection.analysis.index), insertAt: to } } }
  },
})

export const analysisDelete = op<{ index: number }>({
  id: 'analysis.delete', label: 'Delete analysis command', history: 'none', internal: true,
  apply: ({ project: { analysis: h } }, p) => {
    if (p.index < 0 || p.index >= h.commands.length) return {}
    const next = h.commands.filter((_, i) => i !== p.index)
    const cursor = p.index <= h.cursor ? Math.max(-1, h.cursor - 1) : h.cursor
    return { project: { analysis: { commands: next, cursor: Math.min(cursor, next.length - 1) } }, selection: { analysis: { index: null, insertAt: null } } }
  },
})

export const analysisUndo = op<Record<string, never>>({
  id: 'analysis.undo', label: 'Undo analysis', tip: 'Step the analysis cursor back one command', history: 'cursor',
  enabled: (c) => (c.project.analysis.cursor > -1 ? true : 'Nothing to undo.'), defaults: () => ({}),
  apply: ({ project: { analysis: h } }) => ({ project: { analysis: { ...h, cursor: Math.max(-1, h.cursor - 1) } } }),
})
export const analysisRedo = op<Record<string, never>>({
  id: 'analysis.redo', label: 'Redo analysis', tip: 'Step the analysis cursor forward one command', history: 'cursor',
  enabled: (c) => (c.project.analysis.cursor < c.project.analysis.commands.length - 1 ? true : 'Nothing to redo.'), defaults: () => ({}),
  apply: ({ project: { analysis: h } }) => ({ project: { analysis: { ...h, cursor: Math.min(h.commands.length - 1, h.cursor + 1) } } }),
})
