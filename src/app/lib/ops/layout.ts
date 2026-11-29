import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { UnderlayEntity } from '@/app/types/underlays'
import { op } from './edit'
import { error } from './types'

const nextId = (xs: { id: number }[]) => xs.reduce((max, x) => Math.max(max, x.id + 1), 1)

// Grids, levels and underlays are layout: saved with the project, not in the model's undo history.

export const gridSet = op<{ gridlines: GridlineEntity[] }>({
  id: 'grid.set', label: 'Set grid lines', history: 'none', internal: true,
  apply: (_c, p) => ({ project: { layout: { gridlines: p.gridlines, nextGridlineId: nextId(p.gridlines) } } }),
})
export const gridAdd = op<{ entity: Omit<GridlineEntity, 'id'> }, number>({
  id: 'grid.add', label: 'Add grid line', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { gridlines: [...l.gridlines, { ...p.entity, id: l.nextGridlineId }], nextGridlineId: l.nextGridlineId + 1 } }, output: l.nextGridlineId }),
})
export const gridUpdate = op<{ id: number; patch: Partial<Omit<GridlineEntity, 'id'>> }>({
  id: 'grid.update', label: 'Edit grid line', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { gridlines: l.gridlines.map((g) => (g.id === p.id ? { ...g, ...p.patch } : g)) } } }),
})
export const gridRemove = op<{ id: number }>({
  id: 'grid.remove', label: 'Remove grid line', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { gridlines: l.gridlines.filter((g) => g.id !== p.id) } } }),
})

export const levelSet = op<{ levels: LevelEntity[] }>({
  id: 'level.set', label: 'Set levels', history: 'none', internal: true,
  apply: (_c, p) => ({ project: { layout: { levels: p.levels, nextLevelId: nextId(p.levels) } } }),
})
export const levelAdd = op<{ entity: Omit<LevelEntity, 'id'> }, number>({
  id: 'level.add', label: 'Add level', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { levels: [...l.levels, { ...p.entity, id: l.nextLevelId }], nextLevelId: l.nextLevelId + 1 } }, output: l.nextLevelId }),
})
export const levelUpdate = op<{ id: number; patch: Partial<Omit<LevelEntity, 'id'>> }>({
  id: 'level.update', label: 'Edit level', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { levels: l.levels.map((x) => (x.id === p.id ? { ...x, ...p.patch } : x)) } } }),
})
export const levelRemove = op<{ id: number }>({
  id: 'level.remove', label: 'Remove level', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { levels: l.levels.filter((x) => x.id !== p.id) } } }),
})
export const levelMove = op<{ id: number; direction: 'up' | 'down' }>({
  id: 'level.move', label: 'Move level', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => {
    const i = l.levels.findIndex((x) => x.id === p.id), j = p.direction === 'up' ? i + 1 : i - 1
    if (i === -1 || j < 0 || j >= l.levels.length) return {}
    const levels = [...l.levels]
    ;[levels[i], levels[j]] = [levels[j], levels[i]]
    return { project: { layout: { levels } } }
  },
})

export const underlayAdd = op<{ entity: Omit<UnderlayEntity, 'id'> }, number>({
  id: 'underlay.add', label: 'Add underlay', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { underlays: [...l.underlays, { ...p.entity, id: l.nextUnderlayId }], nextUnderlayId: l.nextUnderlayId + 1 } }, output: l.nextUnderlayId }),
})
/** Also commits an underlay's calibrated, aligned or cropped placement (the pick gestures stay in the viewport). */
export const underlayUpdate = op<{ id: number; patch: Partial<Omit<UnderlayEntity, 'id'>> }>({
  id: 'underlay.update', label: 'Edit underlay', history: 'none', internal: true,
  validate: (c, p) => (c.project.layout.underlays.some((u) => u.id === p.id) ? [] : [error(`No underlay ${p.id}.`, 'id')]),
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { underlays: l.underlays.map((u) => (u.id === p.id ? { ...u, ...p.patch } : u)) } } }),
})
export const underlayRemove = op<{ id: number }>({
  id: 'underlay.remove', label: 'Remove underlay', history: 'none', internal: true,
  apply: ({ project: { layout: l } }, p) => ({ project: { layout: { underlays: l.underlays.filter((u) => u.id !== p.id) } } }),
})
