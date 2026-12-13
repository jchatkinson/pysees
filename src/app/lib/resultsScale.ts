import type { Model } from '@/app/types/model'
import type { RecorderKind, RunExtents } from '@/app/types/resultsStorage'
import type { ScaleKey } from '@/app/types/resultsView'
import type { WallResultsMode } from '@/app/lib/studWallPierForces'

/** Peak component values that set each result's scale (component labels from compileInputV1). */
const PEAK_LABELS: Record<2 | 3, Record<Exclude<ScaleKey, 'mode'>, { kind: 'disp' | 'force'; labels: string[] }>> = {
  2: {
    deformed: { kind: 'disp', labels: ['dx', 'dy', 'dz'] },
    axial: { kind: 'force', labels: ['Ni', 'Nj'] },
    shear: { kind: 'force', labels: ['Vi', 'Vj'] },
    shearZ: { kind: 'force', labels: [] },
    torsion: { kind: 'force', labels: [] },
    moment: { kind: 'force', labels: ['Mi', 'Mj'] },
    momentY: { kind: 'force', labels: [] },
  },
  3: {
    deformed: { kind: 'disp', labels: ['dx', 'dy', 'dz'] },
    axial: { kind: 'force', labels: ['Ni', 'Nj'] },
    shear: { kind: 'force', labels: ['Vyi', 'Vyj'] },
    shearZ: { kind: 'force', labels: ['Vzi', 'Vzj'] },
    torsion: { kind: 'force', labels: ['Ti', 'Tj'] },
    moment: { kind: 'force', labels: ['Mzi', 'Mzj'] },
    momentY: { kind: 'force', labels: ['Myi', 'Myj'] },
  },
}

/** Fraction of the model's bounding-box diagonal the peak value is drawn at. Based on the model, not the mesh, so a column
 * split into many short elements gets the same diagram size as one split into a few. */
const DEFORMED_FRACTION = 0.1
const DIAGRAM_FRACTION = 0.05

export interface ModelMetrics {
  ndm: 2 | 3
  /** Bounding-box diagonal of the nodes. */
  diagonal: number
  /** Every element is a truss — whose recorded force is global-frame, so axial force is |(Ni,Vi)| (2D) or |(Fxi,Fyi,Fzi)| (3D), not Ni. */
  trussOnly: boolean
  /** Typical gap between a stud wall's members (the median stud spacing), 0 without walls: the member view's bar size. */
  memberSpacing: number
  /** Typical stud-wall height (the median), 0 without walls: bounds the diagram size, since a wall model's diagonal (a row of walls, a
   * long building) says little about how big its members are. */
  wallHeight?: number
}

export function modelMetrics(model: Model): ModelMetrics {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const n of model.nodes.values()) for (let k = 0; k < 3; k++) {
    const v = n.coords[k] ?? 0
    min[k] = Math.min(min[k], v)
    max[k] = Math.max(max[k], v)
  }
  const diagonal = model.nodes.size ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 0
  const trussOnly = model.elements.size > 0 && [...model.elements.values()].every((el) => /^truss$/i.test(el.eleType))
  const walls = [...model.elements.values()].filter((e) => e.eleType === 'studWall')
  const heights = walls.map((e) => (e.args.layout as { height?: number } | undefined)?.height ?? 0).filter((h) => h > 0).sort((a, b) => a - b)
  const gaps = walls.flatMap((e) => {
    const xs = ((e.args.layout as { studs?: { x: number }[] } | undefined)?.studs ?? []).map((s) => s.x).sort((a, b) => a - b)
    return xs.slice(1).map((x, i) => x - xs[i]).filter((g) => g > 0)
  }).sort((a, b) => a - b)
  return { ndm: model.config?.ndm === 3 ? 3 : 2, diagonal, trussOnly, memberSpacing: gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0, wallHeight: heights.length ? heights[Math.floor(heights.length / 2)] : 0 }
}

/** In a stud-wall model, the largest diagram value is drawn at most this fraction of the typical wall height. */
const WALL_DIAGRAM_FRACTION = 0.25
/** A diagram's peak below this fraction of the case's largest force (or moment) is round-off. */
const NOISE = 1e-6
/** Stud-wall pier values bounding what each view draws: P by the wall's base axial force, V by its base shear, M by base and pier moments. */
const WALL_PEAKS = { axial: /^axial$/, shear: /^shear$/, moment: /^moment$|moment(Base|Top)$/ }

/** The recorder kinds `autoScale(key, ...)` reads, so extents need only scan those columns. */
export function extentKinds(key: Exclude<ScaleKey, 'mode'>): RecorderKind[] {
  return key === 'deformed' ? ['disp'] : ['force', 'studWall', 'joistFloor']
}

/** Scale (world units per result unit) that draws the run's peak value at a readable size. */
export function autoScale(key: Exclude<ScaleKey, 'mode'>, extents: RunExtents | null, metrics: ModelMetrics, walls: WallResultsMode = 'wall'): number {
  // Stud-wall members side by side: the largest member force spans just under half a stud spacing, so neighbours don't overlap.
  if (key === 'axial' && walls === 'members' && metrics.memberSpacing > 0) {
    const peak = Math.max(0, ...Object.entries(extents?.studWall ?? {}).filter(([l]) => /^m\d+\.(bottom|top)$/.test(l)).map(([, v]) => Math.abs(v)))
    if (peak > 0) return (0.45 * metrics.memberSpacing) / peak
  }
  const { kind, labels } = PEAK_LABELS[metrics.ndm][key]
  let peak = Math.max(0, ...labels.map((l) => extents?.[kind][l] ?? 0))
  if (key === 'axial' && metrics.trussOnly) {
    const globals = metrics.ndm === 3 ? ['Fxi', 'Fyi', 'Fzi'] : ['Vi', 'Vj']
    peak = Math.hypot(peak, ...globals.map((l) => extents?.force[l] ?? 0))
  }
  // Stud-wall piers draw P, V and M in the axial, shear and moment views.
  // Headers draw in Vz and My (members mode); piers in N, V and M.
  const wall = walls === 'members' && (key === 'shearZ' || key === 'momentY') ? new RegExp(`^h\\d+\\.${key === 'shearZ' ? 'shear' : 'moment'}$`)
    : walls === 'members' && key !== 'axial' ? null : WALL_PEAKS[key as keyof typeof WALL_PEAKS]
  if (wall) peak = Math.max(peak, ...Object.entries(extents?.studWall ?? {}).filter(([l]) => wall.test(l)).map(([, v]) => Math.abs(v)))
  // Joist floors draw each joist's extreme moment (My view) and shear (Vz view).
  const joist = key === 'momentY' ? /^j\d+\.m(ax|in)Moment$/ : key === 'shearZ' ? /^j\d+\.maxShear$/ : null
  if (joist) peak = Math.max(peak, ...Object.entries(extents?.joistFloor ?? {}).filter(([l]) => joist.test(l)).map(([, v]) => Math.abs(v)))
  // A result that is zero in this case (beams' Vy under gravity, walls' V without lateral load) is round-off: below 1e-6 of the case's
  // largest force (or moment) it sets no scale, so its noise isn't drawn kilometres long.
  if (key !== 'deformed') {
    const moment = key === 'moment' || key === 'momentY' || key === 'torsion', isMoment = (l: string) => /^[MT]|moment/i.test(l)
    const all = [...Object.entries(extents?.force ?? {}), ...Object.entries(extents?.studWall ?? {}).filter(([l]) => !/\.x$|^members\./.test(l)), ...Object.entries(extents?.joistFloor ?? {}).filter(([l]) => /\.(maxMoment|minMoment|maxShear)$/.test(l))]
    const largest = Math.max(0, ...all.filter(([l]) => isMoment(l) === moment).map(([, v]) => Math.abs(v)))
    if (peak <= NOISE * largest) peak = 0
  }
  // Diagrams: a fraction of the model's size, but in a wall model at most a quarter of a wall's height, so piers, headers and beams stay
  // within a storey however long the building is.
  const reference = key === 'deformed' ? metrics.diagonal * DEFORMED_FRACTION : Math.min(metrics.diagonal * DIAGRAM_FRACTION, metrics.wallHeight ? WALL_DIAGRAM_FRACTION * metrics.wallHeight : Infinity)
  return peak > 0 && reference > 0 ? reference / peak : 1
}

/** Scale that draws a mode shape's largest translation (`peak`, in the unit-normalised shape's own units) at a readable size. */
export function autoModeScale(peak: number, metrics: ModelMetrics): number {
  return peak > 0 && metrics.diagonal > 0 ? (metrics.diagonal * DEFORMED_FRACTION) / peak : 1
}
