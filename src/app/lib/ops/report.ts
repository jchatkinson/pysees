import type { ComboSet } from '@/app/types/combos'
import type { SectionCut } from '@/app/lib/sectionCuts'
import type { PlotConfig, SavedPlot } from '@/app/types/savedPlot'
import { plotNameFor, uniqueName } from '@/app/lib/plot/savedPlots'
import { op } from './edit'
import { error } from './types'

// Report definitions (combinations, section cuts, saved plots): saved with the project, no undo. Their results are queries, not ops.

export const combosSet = op<{ patch: Partial<ComboSet> }>({
  id: 'combos.set', label: 'Edit load combinations', history: 'none', internal: true,
  apply: ({ project: { report } }, p) => ({ project: { report: { comboSet: { ...report.comboSet, ...p.patch } } } }),
})

export const sectionCutsSet = op<{ cuts: SectionCut[] }>({
  id: 'sectionCuts.set', label: 'Edit section cuts', history: 'none', internal: true,
  apply: (_c, p) => ({ project: { report: { sectionCuts: p.cuts } } }),
})

export const plotSave = op<{ config: PlotConfig; name?: string }, number>({
  id: 'plots.save', label: 'Save plot', history: 'none', internal: true,
  validate: (_c, p) => (p.config.series.length ? [] : [error('The plot has no series.')]),
  apply: ({ project: { report: r } }, p) => {
    const id = r.nextSavedPlotId
    const entry: SavedPlot = { kind: 'plot', id, name: uniqueName(p.name?.trim() || plotNameFor(p.config), r.savedPlots), config: p.config }
    return { project: { report: { savedPlots: [...r.savedPlots, entry], nextSavedPlotId: id + 1 } }, output: id, message: `Saved plot "${entry.name}".` }
  },
})

export const plotUpdate = op<{ id: number; config: PlotConfig }>({
  id: 'plots.update', label: 'Update saved plot', history: 'none', internal: true,
  validate: (c, p) => (p.config.series.length && c.project.report.savedPlots.some((x) => x.id === p.id) ? [] : [error('No such plot, or the plot has no series.')]),
  apply: ({ project: { report: r } }, p) => ({ project: { report: { savedPlots: r.savedPlots.map((x) => (x.id === p.id ? { ...x, config: p.config } : x)) } } }),
})

export const plotRename = op<{ id: number; name: string }>({
  id: 'plots.rename', label: 'Rename saved plot', history: 'none', internal: true,
  validate: (_c, p) => (p.name.trim() ? [] : [error('Enter a name.', 'name')]),
  apply: ({ project: { report: r } }, p) => ({ project: { report: { savedPlots: r.savedPlots.map((x) => (x.id === p.id ? { ...x, name: uniqueName(p.name.trim(), r.savedPlots, p.id) } : x)) } } }),
})

export const plotDelete = op<{ id: number }>({
  id: 'plots.delete', label: 'Delete saved plot', history: 'none', internal: true,
  apply: ({ project: { report: r } }, p) => ({ project: { report: { savedPlots: r.savedPlots.filter((x) => x.id !== p.id) } } }),
})
