import { S, fail, qty, unitsOf } from '../args'
import { BUILD_TOOLS } from './build'
import type { AnyTool, Args } from '../types'
import { parseGroundMotion } from '@/app/lib/groundMotion'

/** A record's accelerations and step: PEER .AT2 (NPTS / DT header), two columns (time, value) or a list of values. */
export function parseMotion(text: string, dt?: number): { values: number[]; dt: number; format: string } {
  const lines = text.split(/\r?\n/)
  // PEER: NGA-West2 `NPTS= 5590, DT= .0050 SEC` or the older `1999    0.0100    NPTS, DT` (as PySees's own LOS000.AT2).
  if (lines.slice(0, 8).some((l) => /\bNPTS\b/i.test(l) && /\bDT\b/i.test(l))) {
    try { const r = parseGroundMotion(text); return { values: r.values, dt: r.dt ?? dt ?? fail('The PEER header gives no DT: give dt.'), format: 'PEER AT2' } } catch (e) { fail(`Could not read the PEER record: ${e instanceof Error ? e.message : e}`) }
  }
  const rows = lines.map((l) => l.trim()).filter((l) => l && !/^[#%!a-z]/i.test(l)).map((l) => l.split(/[\s,]+/).map(Number))
  if (rows.length && rows.every((r) => r.length === 2 && r.every(Number.isFinite))) {
    const t = rows.map((r) => r[0]), step = t[1] - t[0]
    if (!(step > 0) || t.some((v, i) => i && Math.abs(v - t[i - 1] - step) > 1e-6 * Math.max(1, step))) fail('The time column is not evenly spaced.')
    return { values: rows.map((r) => r[1]), dt: step, format: 'time, value' }
  }
  const values = rows.flat()
  if (!values.length || values.some((v) => !Number.isFinite(v))) fail('Could not read the record: expected PEER AT2, two columns (time, value) or numbers.')
  return { values, dt: dt ?? fail('A plain list of values needs dt.'), format: 'values' }
}

export const MOTION_TOOLS: AnyTool[] = [
  {
    name: 'ground_motion',
    description: 'A ground motion record as a Path time series, for run-earthquake-analysis: from file (a path on the user\'s computer, read by the MCP server: PEER .AT2, two columns time and value, or a list of values with dt) or values. Values in g (default) are converted to the model\'s acceleration units; scale multiplies them.',
    input: S.obj({ file: S.str('Path of the record on the user\'s computer'), values: S.arr(S.num()), text: S.str('The record\'s text (the MCP server fills this from file)'), dt: S.qty('time step'), units: S.str('Units of the values', ['g', 'model']), scale: S.num(), tag: S.int('Time series tag (default the next free)'), direction: S.int('Also make the UniformExcitation pattern that shakes the base along this DOF (1 = X, 2 = Y, 3 = Z)') }),
    run: async (a: Args, h) => {
      const m = h.project().model
      if (a.file && a.text === undefined) fail('Files are read by the MCP server (pysees-mcp); give values or text here.')
      const rec = a.text !== undefined ? parseMotion(a.text, a.dt === undefined ? undefined : qty(m, a.dt, 'time', 'dt')) : a.values ? { values: a.values as number[], dt: qty(m, a.dt ?? fail('Give dt.'), 'time', 'dt'), format: 'values' } : fail('Give file, text or values.')
      const g = (a.units ?? 'g') === 'g' ? (unitsOf(m) === 'unitless' ? fail('A unitless model: give units "model" with values already in its acceleration units.') : qty(m, '9.80665 m/s^2', 'acceleration', 'g')) : 1
      const tag = a.tag ?? m.nextIds.timeSeries, factor = g * (a.scale ?? 1)
      const define = BUILD_TOOLS.find((t) => t.name === 'define')!
      const out = await define.run({ script: `ops.timeSeries('Path', ${tag}, '-dt', ${rec.dt}, '-values', ${rec.values.join(', ')}, '-factor', ${factor})` }, h)
      if (out.error) return out
      const peak = rec.values.reduce((p, v) => Math.max(p, Math.abs(v)), 0) * (a.scale ?? 1)
      let pattern: number | undefined
      if (a.direction !== undefined) {
        pattern = h.project().model.nextIds.pattern
        // Named as the templates name theirs: record · direction ground motion (scale).
        const record = typeof a.file === 'string' ? a.file.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '') : 'Record'
        const label = `${record} · ${'XYZ'[a.direction - 1] ?? `DOF ${a.direction}`} ground motion${a.scale !== undefined && a.scale !== 1 ? ` (${a.scale}×)` : ''}`.replace(/[\r\n]/g, ' ')
        const made = await define.run({ script: `# ${label}\nops.pattern('UniformExcitation', ${pattern}, ${a.direction}, '-accel', ${tag})` }, h)
        if (made.error) return { error: `The time series ${tag} was made, but not the pattern: ${made.error}` }
      }
      const peakText = (a.units ?? 'g') === 'g' ? `${Number(peak.toPrecision(6))} g` : `${Number(peak.toPrecision(6))} (model acceleration units)`
      return { data: {
        timeSeries: tag, ...(pattern !== undefined ? { pattern } : {}), format: rec.format, points: rec.values.length, dt: rec.dt, duration: rec.dt * (rec.values.length - 1), peak: peakText, factor, units: unitsOf(m),
        next: pattern !== undefined ? `set_analysis with run-earthquake-analysis (pattern ${pattern}; analysis_blocks lists its parameters), after a gravity block if the model has gravity loads.` : `A ground motion acts through a UniformExcitation pattern: call again with direction, or define ops.pattern('UniformExcitation', <tag>, <dof>, '-accel', ${tag}); then set_analysis with run-earthquake-analysis.`,
      } }
    },
  },
]
