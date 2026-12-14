import { describe, expect, it } from 'vitest'
import { importScript } from '@/app/lib/scriptImport'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { memberDetail, memberDetailOf, seriesAt, seriesExtremes } from '@/app/lib/memberDetail'
import { withAutoMesh } from '@/app/lib/autoMesh'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { AnalysisCommand } from '@/app/types/analysisCommands'

const E = 2e11, I = 1e-4, L = 6, w = 10e3
const block = (blockId: string, params: Record<string, unknown> = {}): AnalysisCommand => ({ type: 'ANALYSIS_BLOCK', blockId, params })

/** A simply supported elastic beam (one element) under a uniform load, run in Carapace; the detail at the last step. With `maxLength`
 * the beam is meshed at compile into pieces and the detail is stitched along them. */
function detail(script: string, maxLength?: number) {
  const imported = importScript(script, 'beam.py'), diagnostics = imported.diagnostics
  let model = imported.model
  if (maxLength) model = { ...model, elements: new Map(model.elements).set(1, { ...model.elements.get(1)!, args: { ...model.elements.get(1)!.args, autoMesh: { maxLength } } }) }
  expect(diagnostics.filter((x) => x.severity === 'error')).toEqual([])
  const commands = [block('whole-model-recorder', { directory: 'out' }), block('run-gravity-analysis', { patterns: [1], steps: 1 })]
  const run = runCarapace(model, { commands, cursor: 1 })
  expect(run.error).toBeNull()
  const columns: RunLayout['columns'] = { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map(), joistFloor: new Map() }
  for (const p of run.compile.recorderPlans) columns[p.kind as keyof RunLayout['columns']]?.set(p.targetTag, { offset: 1 + p.columnOffset, labels: p.componentLayout })
  const layout = { columns } as RunLayout
  const row = Float64Array.from([0, ...run.columns.map((c) => c.at(-1)!)])
  const analysis = withAutoMesh(model).model
  const index = buildSceneIndex(analysis.nodes, analysis.elements, analysis.geomTransfs, model.config!.ndm)
  return (maxLength ? memberDetailOf(index, layout, row, analysis.elements, 1) : memberDetail(index, layout, row, model.elements.get(1)!))!
}
const get = (d: ReturnType<typeof detail>, key: string) => d.series.find((s) => s.key === key)!.values

describe('member detail along a beam', () => {
  it('gives the simply supported beam: M = wL²/8 and δ = 5wL⁴/384EI at midspan (Hermite shape plus the load bulge)', () => {
    const d = detail(`import openseespy.opensees as ops
ops.model('basic', '-ndm', 2, '-ndf', 3)
ops.node(1, 0, 0)
ops.node(2, ${L}, 0)
ops.fix(1, 1, 1, 0)
ops.fix(2, 0, 1, 0)
ops.geomTransf('Linear', 1)
ops.element('elasticBeamColumn', 1, 1, 2, 0.01, ${E}, ${I}, 1)
ops.timeSeries('Linear', 1)
ops.pattern('Plain', 1, 1)
ops.eleLoad('-ele', 1, '-type', '-beamUniform', ${-w})
`)
    expect(d.length).toBeCloseTo(L, 12)
    const M = get(d, 'M'), V = get(d, 'V'), dy = get(d, 'dy')
    expect(seriesAt(d.x, M, L / 2) / (w * L * L / 8)).toBeCloseTo(1, 9)
    expect(seriesExtremes(d.x, M).max.x).toBeCloseTo(L / 2, 9)
    expect(Math.abs(V[0]) / (w * L / 2)).toBeCloseTo(1, 9)
    expect(seriesAt(d.x, dy, L / 2) / (-5 * w * L ** 4 / (384 * E * I))).toBeCloseTo(1, 9)
    expect(seriesExtremes(d.x, dy).min.x).toBeCloseTo(L / 2, 9)
    expect(dy[0]).toBeCloseTo(0, 12)
    expect(d.note).toBeUndefined()
  })

  it('recovers a released end\'s rotation: a beam pinned at both ends (-release 3) between fixed supports is a simple span', () => {
    const d = detail(`import openseespy.opensees as ops
ops.model('basic', '-ndm', 2, '-ndf', 3)
ops.node(1, 0, 0)
ops.node(2, ${L}, 0)
ops.fix(1, 1, 1, 1)
ops.fix(2, 1, 1, 1)
ops.geomTransf('Linear', 1)
ops.element('elasticBeamColumn', 1, 1, 2, 0.01, ${E}, ${I}, 1, '-release', 3)
ops.timeSeries('Linear', 1)
ops.pattern('Plain', 1, 1)
ops.eleLoad('-ele', 1, '-type', '-beamUniform', ${-w})
`)
    const M = get(d, 'M'), dy = get(d, 'dy')
    expect(Math.abs(M[0])).toBeLessThan(1e-6 * w * L * L)
    expect(Math.abs(M.at(-1)!)).toBeLessThan(1e-6 * w * L * L)
    expect(seriesAt(d.x, dy, L / 2) / (-5 * w * L ** 4 / (384 * E * I))).toBeCloseTo(1, 9)
  })

  it('runs along the deformable part between rigid end offsets: a fixed-ended span of L - 2a, measured from node i', () => {
    const a = 0.5, Lf = L - 2 * a
    const d = detail(`import openseespy.opensees as ops
ops.model('basic', '-ndm', 2, '-ndf', 3)
ops.node(1, 0, 0)
ops.node(2, ${L}, 0)
ops.fix(1, 1, 1, 1)
ops.fix(2, 1, 1, 1)
ops.geomTransf('Linear', 1, '-jntOffset', ${a}, 0, ${-a}, 0)
ops.element('elasticBeamColumn', 1, 1, 2, 0.01, ${E}, ${I}, 1)
ops.timeSeries('Linear', 1)
ops.pattern('Plain', 1, 1)
ops.eleLoad('-ele', 1, '-type', '-beamUniform', ${-w})
`)
    expect(d.length).toBeCloseTo(L, 12)
    expect(d.x[0]).toBeCloseTo(a, 12)
    expect(d.x.at(-1)!).toBeCloseTo(L - a, 12)
    const M = get(d, 'M'), dy = get(d, 'dy')
    expect(M[0] / (-w * Lf * Lf / 12)).toBeCloseTo(1, 9)
    expect(seriesAt(d.x, dy, L / 2) / (-w * Lf ** 4 / (384 * E * I))).toBeCloseTo(1, 9)
  })

  it('stitches a beam meshed at compile into pieces back into one diagram along it', () => {
    const d = detail(`import openseespy.opensees as ops
ops.model('basic', '-ndm', 2, '-ndf', 3)
ops.node(1, 0, 0)
ops.node(2, ${L}, 0)
ops.fix(1, 1, 1, 0)
ops.fix(2, 0, 1, 0)
ops.geomTransf('Linear', 1)
ops.element('elasticBeamColumn', 1, 1, 2, 0.01, ${E}, ${I}, 1)
ops.timeSeries('Linear', 1)
ops.pattern('Plain', 1, 1)
ops.eleLoad('-ele', 1, '-type', '-beamUniform', ${-w})
`, 2.5)
    expect(d.length).toBeCloseTo(L, 12)
    expect(seriesAt(d.x, get(d, 'M'), L / 2) / (w * L * L / 8)).toBeCloseTo(1, 9)
    expect(seriesAt(d.x, get(d, 'dy'), L / 2) / (-5 * w * L ** 4 / (384 * E * I))).toBeCloseTo(1, 9)
    expect(seriesAt(d.x, get(d, 'V'), 1) / (w * (L / 2 - 1))).toBeCloseTo(1, 9)
  })

  it('gives the 3D beam bending in its local x–z plane: My and δz', () => {
    const d = detail(`import openseespy.opensees as ops
ops.model('basic', '-ndm', 3, '-ndf', 6)
ops.node(1, 0, 0, 0)
ops.node(2, ${L}, 0, 0)
ops.fix(1, 1, 1, 1, 1, 0, 0)
ops.fix(2, 0, 1, 1, 0, 0, 0)
ops.geomTransf('Linear', 1, 0, -1, 0)
ops.element('elasticBeamColumn', 1, 1, 2, 0.01, ${E}, 8e10, 1e-5, ${I}, ${2 * I}, 1)
ops.timeSeries('Linear', 1)
ops.pattern('Plain', 1, 1)
ops.eleLoad('-ele', 1, '-type', '-beamUniform', 0, ${-w})
`)
    // vecxz = -Y: local z points along global -Y, so the load (−w along local z) pushes the beam toward +Y; Iy (the x–z plane) is I.
    expect(seriesAt(d.x, get(d, 'My'), L / 2) / (w * L * L / 8)).toBeCloseTo(1, 9)
    // Shear as in 2D: the support pushing along +z at end i is +wL/2, falling to −wL/2 at end j.
    expect(get(d, 'Vz')[0] / (w * L / 2)).toBeCloseTo(1, 9)
    expect(get(d, 'Vz').at(-1)! / (-w * L / 2)).toBeCloseTo(1, 9)
    expect(seriesAt(d.x, get(d, 'dz'), L / 2) / (-5 * w * L ** 4 / (384 * E * I))).toBeCloseTo(1, 9)
    expect(Math.max(...get(d, 'M').map(Math.abs))).toBeLessThan(1e-6 * w * L * L)
  })
})
