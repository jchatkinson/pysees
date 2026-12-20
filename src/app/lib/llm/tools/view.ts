import { S, fail, gridline, levelIndex, resolveTarget, TARGET_SCHEMA } from '../args'
import type { ResultSpec, ToolDef, ViewSpec } from '../types'

const RESULT_TYPES = ['deformed', 'axial', 'shear', 'moment', 'torsion', 'contour', 'mode', 'reactions'] as const

export const VIEW_TOOLS: ToolDef<any>[] = [
  {
    name: 'screenshot', readOnly: true,
    description: 'An image of the model as the user\'s viewport draws it: view 3d (default), plan (a level) or elevation (a grid line), optionally framed on a target, optionally with a result (deformed shape, member force diagrams, shell contours, a mode shape, reactions) at a case and step. The user\'s view is restored afterwards. Use it to check geometry after drawing and the response after a run.',
    input: S.obj({ view: S.str(undefined, ['3d', 'plan', 'elevation']), level: S.str('plan: level label'), grid: S.str('elevation: grid label'), target: TARGET_SCHEMA, result: S.str('Result to draw', [...RESULT_TYPES]), case: S.str(), step: S.int(), mode: S.int('mode: which mode (1-based)'), component: S.str('Force or contour component, e.g. Mz, My, Vy, M11, Sxx'), combo: S.str('A load combination name instead of case'), size: S.int('Longest side in pixels (256–1600, default 1024)') }),
    run: async (a: Record<string, any>, h) => {
      const p = h.project()
      if (!p.model.config) fail('No model yet.')
      const view: ViewSpec = { view: a.view ?? '3d' }
      if (view.view === 'plan') view.level = a.level !== undefined ? levelIndex(p.layout.levels, a.level) : fail('plan: give level.')
      if (view.view === 'elevation') view.grid = gridline(p.layout.gridlines, a.grid ?? fail('elevation: give grid.')).label
      if (a.target) view.target = resolveTarget(p, h.selection().scene, a.target)
      const result: ResultSpec | null = a.result ? { type: a.result, ...(a.case ? { case: a.case } : {}), ...(a.step !== undefined ? { step: a.step } : {}), ...(a.mode ? { mode: a.mode } : {}), ...(a.component ? { component: a.component } : {}), ...(a.combo ? { combo: a.combo } : {}) } : null
      if (result && !(await h.results())) fail('No results to draw: run first (or screenshot without result).')
      const img = await h.screenshot(view, result, Math.max(256, Math.min(1600, a.size ?? 1024)))
      if (!img) return { data: { note: 'No viewport here (the tab is not connected or this is a test host).' } }
      return { images: [img], data: { view: view.view, ...(result ? { result: result.type } : {}), ...(h.resultsStale() && result ? { warning: 'stale results' } : {}) } }
    },
  },
]
