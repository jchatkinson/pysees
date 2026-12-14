import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { SceneIndex } from '@/app/components/r3f/sceneIndex'
import { SHELL_RESULTANTS } from '@/app/lib/carapace/compileInputV1'

export type ShellResultant = (typeof SHELL_RESULTANTS)[number]
export { SHELL_RESULTANTS }
/** Displacement contours: a global component or the total, at the shells' nodes. */
export const DISPLACEMENT_CONTOURS = ['Uz', 'Ux', 'Uy', 'U'] as const
export type DisplacementContour = (typeof DISPLACEMENT_CONTOURS)[number]
/** What the contour view can colour the shells by: a displacement, the soil's bearing pressure (`q`), or a stress resultant. */
export type ContourQuantity = ShellResultant | DisplacementContour | 'q'
export const CONTOUR_QUANTITIES: readonly ContourQuantity[] = [...DISPLACEMENT_CONTOURS, 'q', ...SHELL_RESULTANTS]
export const isDisplacementContour = (q: ContourQuantity): q is DisplacementContour => (DISPLACEMENT_CONTOURS as readonly string[]).includes(q)

/** What each quantity is, for the picker: displacement (global), or a resultant: membrane force, plate moment, transverse shear, per
 * unit length in the shell's local axes. */
export const SHELL_RESULTANT_LABELS: Record<ContourQuantity, string> = {
  Uz: 'Displacement Z', Ux: 'Displacement X', Uy: 'Displacement Y', U: 'Displacement (total)', q: 'Bearing pressure (soil springs)',
  Nx: 'Membrane Nx', Ny: 'Membrane Ny', Nxy: 'Membrane shear Nxy', Mx: 'Bending Mx', My: 'Bending My', Mxy: 'Twisting Mxy', Qx: 'Shear Qx', Qy: 'Shear Qy',
}

const S3 = Math.sqrt(3)
/** Quad Gauss points `(-,-) (+,-) (+,+) (-,+)` as signs; a corner's value is the bilinear extrapolation `∑ f_g (1 + √3 σ_c σ_g)(1 + √3 τ_c τ_g) / 4`. */
const SIGNS: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
const QUAD_EXTRAPOLATION: number[][] = SIGNS.map(([sc, tc]) => SIGNS.map(([sg, tg]) => ((1 + S3 * sc * sg) * (1 + S3 * tc * tg)) / 4))

/**
 * A triangle's three outer Gauss points `(.6,.2,.2) (.2,.6,.2) (.2,.2,.6)` sit nearest nodes 0, 1 and 2 (recorder indices 2, 1, 3; the
 * centre point, with its negative weight, is left out). The linear field through them has corner values `M^-1 f` with
 * `M = 0.4 I + 0.2 J`, i.e. `2.5 f_k - 0.5 (f_0 + f_1 + f_2)`.
 */
const TRI_EXTRAPOLATION: number[][] = [2, 1, 3].map((own) => [0, 1, 2, 3].map((g) => (g === 0 ? 0 : (g === own ? 2.5 : 0) - 0.5)))
/** An `ASDShellT3`'s three points are the side midpoints, of sides 1-2, 0-1 and 2-0 in order; the linear field through them has at each
 * corner the sum of its two sides' values less the opposite side's. */
const T3_EXTRAPOLATION: number[][] = [[-1, 1, 1], [1, 1, -1], [1, -1, 1]]

/** One resultant (`k` in `SHELL_RESULTANTS`) at each of a shell's Gauss points, from its recorder columns (8 per point). */
export const shellGaussValues = (row: ArrayLike<number>, entry: { offset: number; labels: readonly string[] }, k: number): number[] =>
  Array.from({ length: entry.labels.length / SHELL_RESULTANTS.length }, (_, g) => row[entry.offset + g * SHELL_RESULTANTS.length + k])

/** Corner values of a shell from its Gauss-point values (recorder order): four for a quad or a `ShellDKGT`, three for an `ASDShellT3`. */
export function extrapolateToCorners(gauss: ArrayLike<number>, corners: 3 | 4): number[] {
  const table = corners === 4 ? QUAD_EXTRAPOLATION : gauss.length === 3 ? T3_EXTRAPOLATION : TRI_EXTRAPOLATION
  return table.map((weights) => weights.reduce((sum, w, g) => sum + w * gauss[g], 0))
}

/**
 * Smoothed nodal value of one resultant over the whole step row: each shell's Gauss values are extrapolated to its corners
 * and the corner values at a shared node are averaged. `out` has one entry per node (NaN where no shell with recorded
 * resultants touches it). Returns the range over the nodes that have a value.
 */
export function shellNodalValues(index: SceneIndex, layout: RunLayout, row: Float64Array, component: ContourQuantity, out: Float32Array, counts: Uint16Array): { min: number; max: number } | null {
  out.fill(0)
  counts.fill(0)
  if (isDisplacementContour(component)) {
    // The node's own displacement, at every node of a shell.
    const axes = component === 'U' ? ['dx', 'dy', 'dz'] : [`d${component[1].toLowerCase()}`]
    index.elementIds.forEach((_, e) => {
      if (index.elementKind[e] !== 'shell') return
      for (const r of index.elementNodes[e]) {
        if (counts[r]) continue
        const entry = layout.columns.disp.get(index.nodeIds[r])
        if (!entry) continue
        const v = axes.map((a) => entry.labels.indexOf(a)).filter((k) => k >= 0).map((k) => row[entry.offset + k])
        if (!v.length) continue
        out[r] = component === 'U' ? Math.hypot(...v) : v[0]
        counts[r] = 1
      }
    })
  }
  if (component === 'q') {
    // Each soil spring's force (its ground node's reaction along the spring's axis) over its tributary area; compression positive.
    for (const b of index.bearing) {
      const entry = layout.columns.reaction.get(b.ground)
      if (!entry) continue
      const f = ['Fx', 'Fy', 'Fz'].reduce((sum, l, k) => { const c = entry.labels.indexOf(l); return sum + (c < 0 ? 0 : row[entry.offset + c] * b.axis[k]) }, 0)
      out[b.row] += f / b.area
      counts[b.row] = 1
    }
  }
  const c = SHELL_RESULTANTS.indexOf(component as ShellResultant)
  index.elementIds.forEach((id, e) => {
    if (c < 0 || index.elementKind[e] !== 'shell') return
    const entry = layout.columns.shell.get(id)
    if (!entry) return
    const rows = index.elementNodes[e]
    extrapolateToCorners(shellGaussValues(row, entry, c), rows.length as 3 | 4).forEach((v, k) => { out[rows[k]] += v; counts[rows[k]]++ })
  })
  let min = Infinity, max = -Infinity
  for (let i = 0; i < out.length; i++) {
    if (counts[i] === 0) { out[i] = NaN; continue }
    out[i] /= counts[i]
    min = Math.min(min, out[i]); max = Math.max(max, out[i])
  }
  return min <= max ? { min, max } : null
}

/** Contour colour maps, low to high as evenly spaced stops (the choice is a scene style setting, `SceneStyle.contourMap`). Rainbow is the
 * classic FEM ramp (pure blue, cyan, green, yellow, red); turbo and viridis are perceptual; red–blue diverges through grey. */
export type ColorMapId = 'rainbow' | 'soft' | 'turbo' | 'viridis' | 'redBlue' | 'grey'
export const COLOR_MAPS: Record<ColorMapId, { label: string; stops: [number, number, number][] }> = {
  rainbow: { label: 'Rainbow (classic FEM)', stops: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
  soft: { label: 'Soft rainbow', stops: [[0.05, 0.2, 0.85], [0.1, 0.75, 0.9], [0.2, 0.8, 0.3], [0.95, 0.85, 0.15], [0.85, 0.15, 0.1]] },
  turbo: { label: 'Turbo', stops: [[0.19, 0.07, 0.23], [0.27, 0.55, 0.98], [0.11, 0.9, 0.62], [0.64, 0.99, 0.24], [0.98, 0.73, 0.22], [0.89, 0.25, 0.08], [0.48, 0.02, 0.01]] },
  viridis: { label: 'Viridis', stops: [[0.267, 0.005, 0.329], [0.229, 0.322, 0.546], [0.128, 0.567, 0.551], [0.369, 0.789, 0.383], [0.993, 0.906, 0.144]] },
  redBlue: { label: 'Blue – red (diverging)', stops: [[0.23, 0.3, 0.75], [0.55, 0.69, 0.99], [0.87, 0.87, 0.87], [0.96, 0.6, 0.48], [0.71, 0.02, 0.15]] },
  grey: { label: 'Greyscale', stops: [[0.1, 0.1, 0.1], [0.95, 0.95, 0.95]] },
}
export function rampColor(t: number, map: ColorMapId = 'rainbow'): [number, number, number] {
  const ramp = (COLOR_MAPS[map] ?? COLOR_MAPS.rainbow).stops
  const x = Math.min(1, Math.max(0, t)) * (ramp.length - 1)
  const i = Math.min(ramp.length - 2, Math.floor(x))
  const f = x - i
  return [0, 1, 2].map((k) => ramp[i][k] + f * (ramp[i + 1][k] - ramp[i][k])) as [number, number, number]
}
/** The map as a CSS gradient, for legends. */
export const rampCss = (map: ColorMapId = 'rainbow') => {
  const ramp = (COLOR_MAPS[map] ?? COLOR_MAPS.rainbow).stops
  return `linear-gradient(to right, ${ramp.map(([r, g, b], i) => `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)}) ${(i / (ramp.length - 1)) * 100}%`).join(', ')})`
}

/** Writes `rgb` per node from the values and range (a flat range maps to the middle colour); nodes without a value stay grey. */
export function fillContourColors(values: Float32Array, range: { min: number; max: number }, out: Float32Array, map: ColorMapId = 'rainbow'): void {
  const span = range.max - range.min
  for (let i = 0; i < values.length; i++) {
    const [r, g, b] = Number.isNaN(values[i]) ? [0.7, 0.7, 0.7] : rampColor(span > 1e-12 ? (values[i] - range.min) / span : 0.5, map)
    out[i * 3] = r; out[i * 3 + 1] = g; out[i * 3 + 2] = b
  }
}

/**
 * Contour line levels for a range: a round interval (1, 2, 2.5 or 5 × 10ⁿ, in display units when `toDisplay` (display per model unit) is
 * given) giving about 10–20 pieces, preferring 15, and the levels at its multiples strictly inside the range. A flat range has none.
 */
export function contourLevels(min: number, max: number, toDisplay = 1): { step: number; levels: number[] } {
  // Round in the units shown: pick the levels on the displayed range, then return them in the model's.
  if (toDisplay !== 1 && toDisplay > 0) { const d = contourLevels(min * toDisplay, max * toDisplay); return { step: d.step / toDisplay, levels: d.levels.map((l) => l / toDisplay) } }
  const span = max - min
  if (!(span > 0) || !Number.isFinite(span)) return { step: 0, levels: [] }
  const mag = 10 ** Math.floor(Math.log10(span / 15))
  const steps = [0.5, 1, 2, 2.5, 5, 10, 20].map((m) => m * mag)
  const count = (s: number) => Math.floor(max / s) - Math.ceil(min / s) + 1
  const inBand = steps.filter((s) => count(s) >= 10 && count(s) <= 20)
  const step = (inBand.length ? inBand : steps).reduce((b, s) => (Math.abs(count(s) - 15) < Math.abs(count(b) - 15) ? s : b))
  const levels: number[] = []
  // Levels as k × step (rounded, so 0.1 × 3 prints as 0.3), excluding the range ends where a line would trace the extreme itself.
  for (let k = Math.ceil(min / step); k * step <= max; k++) {
    const v = Number((k * step).toPrecision(12))
    if (v > min && v < max) levels.push(v)
  }
  return { step, levels }
}

/** Iso-lines through triangles (node-row indices, with per-node values and xyz positions) at each level, as segments (6 floats each). A
 * node without a value (NaN) skips its triangles. */
export function isoSegments(triangles: ArrayLike<number>, values: ArrayLike<number>, positions: ArrayLike<number>, levels: number[]): Float32Array {
  const out: number[] = []
  if (!levels.length) return new Float32Array(0)
  const l0 = levels[0], step = levels.length > 1 ? levels[1] - levels[0] : 1
  const point = (i: number, j: number, t: number) => { for (let k = 0; k < 3; k++) out.push(positions[i * 3 + k] + t * (positions[j * 3 + k] - positions[i * 3 + k])) }
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const n = [triangles[t], triangles[t + 1], triangles[t + 2]], v = n.map((i) => values[i])
    if (v.some(Number.isNaN)) continue
    const lo = Math.min(...v), hi = Math.max(...v)
    const first = Math.max(0, Math.ceil((lo - l0) / step - 1e-9)), last = Math.min(levels.length - 1, Math.floor((hi - l0) / step + 1e-9))
    for (let k = first; k <= last; k++) {
      const L = levels[k]
      let found = 0
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        // An edge is crossed when its ends lie on opposite sides (a node exactly on the level counts as above, so a line through it is drawn once).
        if ((v[a] < L) === (v[b] < L)) continue
        point(n[a], n[b], (L - v[a]) / (v[b] - v[a]))
        found++
      }
      if (found !== 2) out.length -= found * 3
    }
  }
  return Float32Array.from(out)
}
