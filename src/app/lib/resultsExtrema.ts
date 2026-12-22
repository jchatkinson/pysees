import type { RunLayout, StepFrame } from './resultsStorage/stepFrames'
import type { ResultType } from '@/app/types/resultsView'
import { memberSpan, type SceneIndex } from '@/app/components/r3f/sceneIndex'
import { sectionForces } from '@/app/components/r3f/diagrams'
import type { WallPier } from './wallPiers'
import { wallValues } from './wallDiagrams'
import { shellNodalValues, type ContourQuantity } from './shellContour'
import { readWallHeaders, readWallMembers } from './studBuilding'
import { wallPierForces, type WallResultsMode } from './studWallPierForces'

export interface ResultExtreme { value: number; step: number; time: number; target: 'Node' | 'Element'; id: number; /** A wall's own force (`WallExtrema`): its name. */ wall?: string }
export interface ResultExtrema { min: ResultExtreme; max: ResultExtreme }
export type ExtremaResultType = Exclude<ResultType, 'none' | 'mode'>

/** The walls drawn with a member force: their integrated forces at a step. */
export interface WallExtrema { piers: WallPier[]; rowAt: (step: number) => Promise<Float64Array | null> }

/** Same physical values and signs as the viewport, without its visual amplification. */
export function createExtremaAccumulator(index: SceneIndex, layout: RunLayout, type: ExtremaResultType, contour: ContourQuantity, walls: WallResultsMode = 'wall') {
  let extrema: ResultExtrema | null = null
  const contourValues = new Float32Array(index.nodeIds.length), counts = new Uint16Array(index.nodeIds.length)
  const observe = (value: number, frame: StepFrame, target: ResultExtreme['target'], id: number, wall?: string) => {
    if (!Number.isFinite(value)) return
    const result = { value, step: frame.step, time: frame.pseudoTime, target, id, ...(wall !== undefined ? { wall } : {}) }
    if (!extrema) extrema = { min: result, max: result }
    else { if (value < extrema.min.value) extrema.min = result; if (value > extrema.max.value) extrema.max = result }
  }
  return {
    addWalls(frame: StepFrame, piers: WallPier[], values: ArrayLike<number>) {
      if (type === 'deformed' || type === 'contour') return
      wallValues(type, values).forEach(([a, b], n) => { observe(a, frame, 'Element', piers[n].areas[0], piers[n].name); observe(b, frame, 'Element', piers[n].areas[0], piers[n].name) })
    },
    add(frame: StepFrame) {
      const { row } = frame
      if (type === 'deformed') {
        for (const id of index.nodeIds) {
          const entry = layout.columns.disp.get(id)
          if (!entry) continue
          const axes = ['dx', 'dy', ...(index.ndm === 3 ? ['dz'] : [])]
          const values = axes.map((label) => entry.labels.indexOf(label)).filter((c) => c >= 0).map((c) => row[entry.offset + c])
          if (values.length) observe(Math.hypot(...values), frame, 'Node', id)
        }
      } else if (type === 'contour') {
        shellNodalValues(index, layout, row, contour, contourValues, counts)
        index.nodeIds.forEach((id, i) => observe(contourValues[i], frame, 'Node', id))
      } else {
        index.elementIds.forEach((id, e) => {
          const nodes = index.elementNodes[e], kind = index.elementKind[e], entry = layout.columns.force.get(id)
          if (!entry || nodes.length !== 2 || kind === 'other' || kind === 'shell' || (kind === 'truss' && type !== 'axial')) return
          const { chord, length } = memberSpan(index, e)
          if (length < 1e-9) return
          const f = (label: string, fallback = NaN) => { const col = entry.labels.indexOf(label); return col < 0 ? fallback : row[entry.offset + col] }
          if (kind === 'truss') {
            const labels = index.ndm === 3 ? ['Fxj', 'Fyj', 'Fzj'] : ['Nj', 'Vj']
            observe(labels.reduce((sum, label, i) => sum + f(label) * chord[i] / length, 0), frame, 'Element', id)
          } else if (type === 'torsion') observe(-f('Ti'), frame, 'Element', id)
          else {
            const planeZ = type === 'shearZ' || type === 'momentY'
            const fy = planeZ ? f('Vzi') : f(index.ndm === 3 ? 'Vyi' : 'Vi')
            const mz = planeZ ? -f('Myi') : f(index.ndm === 3 ? 'Mzi' : 'Mi')
            const load = { wx: f('wx', 0), wy: f(planeZ ? 'wz' : 'wy', 0) }
            const stations = [0, length]
            // Quadratic moments can peak between endpoints, where the shear crosses zero.
            const peak = -fy / load.wy
            if ((type === 'moment' || type === 'momentY') && peak > 0 && peak < length) stations.push(peak)
            for (const x of stations) {
              const forces = sectionForces(f('Ni'), fy, mz, load, x)
              observe(type === 'axial' ? forces.n : type === 'shear' || type === 'shearZ' ? forces.v : forces.m, frame, 'Element', id)
            }
          }
        })
        // Stud walls, as the diagrams draw them: every member's force at both ends (members mode), or the piers' P, V and M at base and top.
        if (type === 'axial' && walls === 'members') for (const w of index.studWalls) {
          const id = index.elementIds[w.e], entry = layout.columns.studWall.get(id)
          if (entry) for (const m of readWallMembers(entry.labels, (k) => row[entry.offset + k])) { observe(m.bottom, frame, 'Element', id); observe(m.top, frame, 'Element', id) }
        } else if ((type === 'shearZ' || type === 'momentY') && walls === 'members') for (const w of index.studWalls) {
          const id = index.elementIds[w.e], entry = layout.columns.studWall.get(id)
          if (entry) for (const h of readWallHeaders(entry.labels, (k) => row[entry.offset + k])) observe(type === 'shearZ' ? h.shear : h.moment, frame, 'Element', id)
        } else if (type === 'axial' || ((type === 'shear' || type === 'moment') && walls !== 'members')) for (const w of index.studWalls) {
          const id = index.elementIds[w.e], entry = layout.columns.studWall.get(id)
          if (!entry) continue
          for (const p of wallPierForces(w.layout, entry.labels, (k) => row[entry.offset + k], walls === 'piers' ? 'piers' : 'wall')) for (const v of type === 'axial' ? p.p : type === 'shear' ? [p.v] : p.m) observe(v, frame, 'Element', id)
        }
      }
    },
    result: () => extrema,
  }
}

/** Scan a case through the bounded block cache; never retain the run's full dense result table. */
export async function caseResultExtrema(source: { layout: RunLayout; get: (step: number) => Promise<StepFrame | null> }, index: SceneIndex, first: number, count: number, type: ExtremaResultType, contour: ContourQuantity, signal?: AbortSignal, walls: WallResultsMode = 'wall', own?: WallExtrema | null): Promise<ResultExtrema | null> {
  const accumulator = createExtremaAccumulator(index, source.layout, type, contour, walls)
  for (let step = first; step < first + count; step++) {
    if (signal?.aborted) return null
    const frame = await source.get(step)
    if (signal?.aborted) return null
    if (frame) accumulator.add(frame)
    const values = frame && own ? await own.rowAt(step) : null
    if (values) accumulator.addWalls(frame!, own!.piers, values)
    if ((step - first + 1) % 64 === 0) await new Promise((resolve) => setTimeout(resolve, 0)) // Let playback and UI events continue during large scans.
  }
  return accumulator.result()
}
