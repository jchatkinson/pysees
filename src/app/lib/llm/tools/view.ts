import { S, fail, gridline, levelIndex, resolveTarget, TARGET_SCHEMA } from '../args'
import type { ResultSpec, ViewSpec, AnyTool, Args } from '../types'
import { frameAt, peaks } from './results'
import { r6 } from '../args'
import { CONTOUR_QUANTITIES, SHELL_RESULTANTS, type ContourQuantity } from '@/app/lib/shellContour'

/** Other programs' names for the shell resultants (SAP2000 / ETABS F11, M11, V13, ...) and lower-case spellings. */
const CONTOUR_ALIASES: Record<string, ContourQuantity> = { F11: 'Nx', F22: 'Ny', F12: 'Nxy', M11: 'Mx', M22: 'My', M12: 'Mxy', V13: 'Qx', V23: 'Qy' }

/** A contour component by name (case ignored, aliases mapped), or an error naming the ones there are. */
export function contourComponent(v: string): ContourQuantity {
  const hit = CONTOUR_QUANTITIES.find((q) => q.toLowerCase() === v.toLowerCase()) ?? CONTOUR_ALIASES[v.toUpperCase()]
  return hit ?? fail(`No contour component ${v}: one of ${CONTOUR_QUANTITIES.join(', ')} (resultants per unit length in the shells' local axes; Ux, Uy, Uz, U displacements; q bearing pressure). M11, F22, V13, ... are read as Mx, Ny, Qx, ...`)
}

const RESULT_TYPES = ['deformed', 'axial', 'shear', 'moment', 'torsion', 'contour', 'mode', 'reactions'] as const

export const VIEW_TOOLS: AnyTool[] = [
  {
    name: 'screenshot', readOnly: true,
    description: 'An image of the model as the user\'s viewport draws it: view 3d (default; a 2D model is drawn face on unless 3d is asked), plan (a level) or elevation (a grid line), optionally framed on a target, optionally with a result (deformed shape, member force diagrams, shell contours, a mode shape, reactions) at a case and step. The user\'s view is restored afterwards. Use it to check geometry after drawing and the response after a run. With a result the reply gives what it shows in numbers: the component, its range and where (moment defaults to the component that bends most).',
    input: S.obj({ view: S.str(undefined, ['3d', 'plan', 'elevation']), level: S.str('plan: level label'), grid: S.str('elevation: grid label'), target: TARGET_SCHEMA, result: S.str('Result to draw', [...RESULT_TYPES]), case: S.str(), step: S.int(), mode: S.int('mode: which mode (1-based)'), component: S.str(`Force component (Mz, My, Vy, ...) or contour component (${CONTOUR_QUANTITIES.join(', ')}; M11, F22, V13 are read as Mx, Ny, Qx)`), combo: S.str('A load combination name instead of case'), scale: S.num('Drawing scale of the result (deformed: displacement magnification); default auto'), size: S.int('Longest side in pixels (256–1600, default 1024)') }),
    run: async (a: Args, h) => {
      const p = h.project()
      if (!p.model.config) fail('No model yet.')
      // No view given: the host draws a 3D model in 3D and a 2D model face on.
      const view: ViewSpec = a.view ? { view: a.view } : {}
      if (view.view === 'plan') view.level = a.level !== undefined ? levelIndex(p.layout.levels, a.level, true) : fail('plan: give level.')
      if (view.view === 'elevation' && p.model.config?.ndm === 3) view.grid = gridline(p.layout.gridlines, a.grid ?? fail('elevation: give grid.')).label
      if (a.target) view.target = resolveTarget(p, h.selection().scene, a.target)
      if (a.result === 'contour' && a.component) a.component = contourComponent(a.component)
      const result: ResultSpec | null = a.result ? { type: a.result, ...(a.case ? { case: a.case } : {}), ...(a.step !== undefined ? { step: a.step } : {}), ...(a.mode ? { mode: a.mode } : {}), ...(a.component ? { component: a.component } : {}), ...(a.combo ? { combo: a.combo } : {}), ...(a.scale !== undefined ? { scale: a.scale } : {}) } : null
      const res = result ? await h.results() : null
      if (result && !res) fail('No results to draw: run first (or screenshot without result).')
      // What the picture shows, in numbers (the image has no legend an agent can read).
      let shows: Record<string, unknown> | undefined
      if (res && result && result.type !== 'mode') {
        const f = await frameAt(res, { case: a.case, step: a.step, combo: a.combo }, p)
        const span = (kind: 'force' | 'shell' | 'disp', re: RegExp) => {
          let min = Infinity, max = -Infinity, minAt = 0, maxAt = 0
          for (const [tag, col] of res.layout.columns[kind]) col.labels.forEach((l, k) => { if (!re.test(l)) return; const v = f.row[col.offset + k]; if (!Number.isFinite(v)) return; if (v < min) { min = v; minAt = tag } if (v > max) { max = v; maxAt = tag } })
          return Number.isFinite(min) ? { min: r6(min), minAt, max: r6(max), maxAt } : null
        }
        if (result.type === 'moment' && !result.component && p.model.config?.ndm === 3) {
          // The component that bends: an in-plane frame drawn in X–Z bends about local y.
          const my = span('force', /^My/), mz = span('force', /^Mz/), big = (r: typeof my) => (r ? Math.max(Math.abs(r.min), Math.abs(r.max)) : 0)
          result.component = big(my) > big(mz) ? 'My' : 'Mz'
        }
        const comp = result.component ?? { axial: 'N', shear: 'Vy', moment: 'Mz', torsion: 'T' }[result.type as string]
        const at = { case: f.c.stageId, step: f.step, ...(f.combined ? { combined: true } : {}) }
        if (result.type === 'contour') {
          // The component drawn: as asked, or the bending moment that is largest (membrane force when nothing bends).
          const exact = (q: string) => new RegExp(`^${q}(#\\d+)?$`)
          const big = (q: string) => { const r = span('shell', exact(q)); return r ? Math.max(Math.abs(r.min), Math.abs(r.max)) : 0 }
          if (!result.component) {
            const pick = (qs: readonly string[]) => qs.reduce((b, q) => (big(q) > big(b) ? q : b), qs[0])
            const m = pick(SHELL_RESULTANTS.filter((q) => q.startsWith('M')))
            result.component = big(m) > 0 ? m : pick(SHELL_RESULTANTS.filter((q) => q.startsWith('N')))
          }
          const c = result.component, disp = { Ux: 'dx', Uy: 'dy', Uz: 'dz' }[c]
          shows = { ...at, component: c, range: disp ? span('disp', exact(disp)) : (SHELL_RESULTANTS as readonly string[]).includes(c) ? span('shell', exact(c)) : null }
        }
        else if (comp && ['axial', 'shear', 'moment', 'torsion'].includes(result.type)) shows = { ...at, component: comp, range: span('force', new RegExp(`^${comp}`)) }
        else shows = { ...at, maxDisplacement: peaks(res, f.row, 'disp'), note: result.scale === undefined ? 'The deformed shape is drawn at the run\'s auto scale (its peak over every step fills part of the view), so a small step looks flat: pass scale to exaggerate it.' : `Drawn at scale ${result.scale}.` }
      }
      const img = await h.screenshot(view, result, Math.max(256, Math.min(1600, a.size ?? 1024)))
      if (!img) return { data: { note: 'No viewport here (the tab is not connected or this is a test host).', ...(shows ? { shows } : {}) } }
      return { images: [img], data: { view: p.model.config?.ndm === 2 && view.view !== '3d' ? 'elevation' : view.view ?? '3d', ...(result ? { result: result.type, ...(shows ? { shows } : {}) } : {}), ...(h.resultsStale() && result ? { warning: 'stale results' } : {}) } }
    },
  },
]
