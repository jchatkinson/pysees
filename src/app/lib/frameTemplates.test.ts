import { describe, expect, it } from 'vitest'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { bracedFrameProblems, bracedFrameTemplate, CBF_DEFAULTS, CONFIGURATIONS, EBF_DEFAULTS, type BracedFrameParams } from './bracedFrame'
import { beamTemplate, BEAM_DEFAULTS, beamProblems } from './beamTemplate'
import { towerTemplate } from './templates'
import { FLAT_PLATE } from './ops/project'

const run = (t: { ndm: 2 | 3; ndf: number; writes: Parameters<typeof modelFromWrites>[2]; analysisCommands: { type: string }[] }) => {
  const model = modelFromWrites(t.ndm, t.ndf, t.writes)
  const r = runCarapace(model, { commands: t.analysisCommands as never, cursor: t.analysisCommands.length - 1 })
  expect(r.error).toBeNull()
  expect(r.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  return { model, r }
}

describe('multi-span beam template', () => {
  it('gives wL²/8 over the middle support of two equal spans, and each case on its own stage', () => {
    const p = { ...BEAM_DEFAULTS, spans: [6, 6], rightOverhang: 0, patternLive: false, point: 0, dead: 10, live: 0 }
    expect(beamProblems(p)).toEqual([])
    const { model, r } = run(beamTemplate(p))
    // The element ending at x = 6 (the middle support) has |Mj| = w L² / 8.
    const left = [...model.elements.values()].find((e) => model.nodes.get(e.nodes[1])!.coords[0] === 6)!
    const plan = r.compile.recorderPlans.find((q) => q.kind === 'force' && q.targetTag === left.id)!
    expect(Math.abs(r.columns[plan.columnOffset + plan.componentLayout.indexOf('Mj')].at(-1)!) / (10e3 * 36 / 8)).toBeCloseTo(1, 6)
  })

  it('makes pattern live cases, a point load station and overhangs', () => {
    const t = beamTemplate(BEAM_DEFAULTS), m = modelFromWrites(2, 3, t.writes)
    expect([...m.patterns.values()].map((q) => q.name)).toEqual(['Dead', 'Live', 'Live, spans 1, 3, …', 'Live, spans 2, 4, …', 'Point load'])
    expect([...m.nodes.values()].some((n) => n.coords[0] === 10)).toBe(true)
    expect(Math.max(...[...m.nodes.values()].map((n) => n.coords[0]))).toBe(21.5)
    run(t)
    expect(beamProblems({ ...BEAM_DEFAULTS, pointAt: 99 })[0]).toMatch(/on the beam/)
  })
})

describe('braced frame templates', () => {
  const all: BracedFrameParams[] = [
    ...CONFIGURATIONS.cbf.map((c) => ({ ...CBF_DEFAULTS, configuration: c.value })),
    ...CONFIGURATIONS.ebf.map((c) => ({ ...EBF_DEFAULTS, configuration: c.value })),
    { ...CBF_DEFAULTS, bracedBays: 'ends', configuration: 'x' }, { ...CBF_DEFAULTS, bracedBays: 'all', yielding: false },
  ]
  it.each(all)('runs gravity and the pushover ($kind $configuration, $bracedBays bays)', (p) => {
    expect(bracedFrameProblems(p)).toEqual([])
    const t = bracedFrameTemplate(p)
    const { model } = run(t)
    expect([...model.elements.values()].filter((e) => e.eleType === 'Truss').length).toBeGreaterThan(0)
    if (p.kind === 'ebf') expect(t.links.length).toBe(p.stories)
  })

  it('yields the braces in the CBF pushover (the base shear stops growing with drift)', () => {
    const { model, r } = run(bracedFrameTemplate({ ...CBF_DEFAULTS, drift: 2 }))
    const bases = [...model.fixes.keys()]
    const shear = (step: number) => bases.reduce((s, id) => { const p = r.compile.recorderPlans.find((q) => q.kind === 'reaction' && q.targetTag === id); return s - (p ? r.columns[p.columnOffset][step] : 0) }, 0)
    const n = r.stageOfStep.length, gravityEnd = r.stageOfStep.lastIndexOf(r.stageOfStep[0])
    const early = shear(gravityEnd + 6) / 6, late = (shear(n - 1) - shear(n - 7)) / 6
    expect(late).toBeLessThan(0.3 * early)
  })

  it('refuses a link longer than the bay allows', () => {
    expect(bracedFrameProblems({ ...EBF_DEFAULTS, linkLength: 6 })[0]).toMatch(/link/)
  })
})

describe('flat plate template', () => {
  it('runs: one storey, the slab an area object', () => {
    const t = towerTemplate(FLAT_PLATE), { model } = run(t)
    expect([...model.elements.values()].filter((e) => e.eleType === 'area')).toHaveLength(1)
  })
})
