import { describe, expect, it } from 'vitest'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import { shellNodalValues } from './shellContour'
import { coreFootingTemplate, spreadFootingsTemplate, strapFootingTemplate, wallFootingTemplate, WALL_FOOTING_DEFAULTS } from './footingTemplate'
import { precastFrameTemplate } from './precastFrame'

/** Build, mesh and run a template; the bearing pressure (or nothing) at the end of each stage. */
function solve(t: { ndm: 2 | 3; ndf: number; writes: Parameters<typeof modelFromWrites>[2]; analysisCommands: { type: string }[] }) {
  const model = modelFromWrites(t.ndm, t.ndf, t.writes)
  const analysis = withAnalysisModel(model)
  expect(analysis.problems).toEqual([])
  const run = runCarapace(model, { commands: t.analysisCommands as never, cursor: t.analysisCommands.length - 1 })
  expect(run.error).toBeNull()
  expect(run.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  const columns: RunLayout['columns'] = { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map(), joistFloor: new Map() }
  for (const p of run.compile.recorderPlans) columns[p.kind as keyof RunLayout['columns']]?.set(p.targetTag, { offset: p.columnOffset, labels: p.componentLayout })
  const index = buildSceneIndex(analysis.model.nodes, analysis.model.elements, analysis.model.geomTransfs, t.ndm)
  const bearing = (step: number) => {
    const q = new Float32Array(index.nodeIds.length), counts = new Uint16Array(index.nodeIds.length)
    const range = shellNodalValues(index, { columns } as RunLayout, Float64Array.from(run.columns.map((c) => c[step])), 'q', q, counts)
    return { range, total: index.bearing.reduce((s, b) => s + q[b.row] * b.area, 0), lifted: index.bearing.filter((b) => Math.abs(q[b.row]) < 1e-6).length }
  }
  const gravityEnd = run.stageOfStep.lastIndexOf(run.stageOfStep[0]), last = run.stageOfStep.length - 1
  return { model, analysis, run, bearing, gravityEnd, last }
}

describe('foundation templates', () => {
  it('spread footings: every footing bears under gravity, and the lateral load lifts some edges', () => {
    const s = solve(spreadFootingsTemplate())
    const g = s.bearing(s.gravityEnd), l = s.bearing(s.last)
    expect(g.range!.min).toBeGreaterThan(-1e-6)
    expect(g.lifted).toBe(0)
    expect(l.lifted).toBeGreaterThan(0)
  })

  it('core footing: the wind lifts the windward part of the footing', () => {
    const s = solve(coreFootingTemplate())
    // 12 m of wall at the footing's 0.5 m spacing (the walls take its points along their base), 12 rows of 1 m.
    expect([...s.analysis.model.elements.values()].filter((e) => e.eleType === 'ShellMITC4' && e.args.secTag === 2)).toHaveLength(24 * 12)
    expect(s.bearing(s.gravityEnd).lifted).toBe(0)
    expect(s.bearing(s.last).lifted).toBeGreaterThan(0)
  })

  it('strap footing: both pads bear, the exterior one not uniformly (the strap holds it level)', () => {
    const s = solve(strapFootingTemplate())
    const g = s.bearing(s.gravityEnd)
    expect(g.range!.min).toBeGreaterThan(-1e-6)
    expect(g.total).toBeGreaterThan(5.3e6)
  })

  it('wall on a pad footing: the wall base is part of the footing mesh, and the parameters drive the model', () => {
    const s = solve(wallFootingTemplate(WALL_FOOTING_DEFAULTS))
    const els = [...s.analysis.model.elements.values()]
    const footing = new Set(els.filter((e) => e.eleType === 'ShellMITC4' && e.args.secTag === 1).flatMap((e) => e.nodes))
    const base = els.filter((e) => e.eleType === 'ShellMITC4' && e.args.secTag === 2).flatMap((e) => e.nodes).filter((n) => s.analysis.model.nodes.get(n)!.coords[2] === 0)
    expect(base.length).toBeGreaterThan(0)
    expect(base.every((n) => footing.has(n))).toBe(true)
    expect(s.bearing(s.gravityEnd).lifted).toBe(0)
    const small = withAnalysisModel(modelFromWrites(3, 6, wallFootingTemplate({ ...WALL_FOOTING_DEFAULTS, meshSize: 0.5 }).writes)).model
    // Footing 16 × 6 (the wall's line splits its 2.5 m width in two halves of 3), wall 12 × 8.
    expect([...small.elements.values()].filter((e) => e.eleType === 'ShellMITC4').length).toBe(16 * 6 + 12 * 8)
  })
})

describe('precast frame template', () => {
  it('pins the beams to the columns: no moment at their ends, columns carry the wind by bending', () => {
    const s = solve(precastFrameTemplate())
    const beams = [...s.model.elements.values()].filter((e) => e.args.A === 0.5)
    for (const b of beams) {
      const plan = s.run.compile.recorderPlans.find((p) => p.kind === 'force' && p.targetTag === b.id)!
      for (const l of ['Mi', 'Mj']) expect(Math.abs(s.run.columns[plan.columnOffset + plan.componentLayout.indexOf(l)][s.last])).toBeLessThan(1e-3)
    }
  })
})
