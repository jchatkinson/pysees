import { describe, expect, it } from 'vitest'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { irregularSlabTemplate, OPENINGS, SLAB_OUTLINE } from './irregularSlabTemplate'
import { templateInit } from './ops/project'

describe('irregular slab template', () => {
  const t = irregularSlabTemplate(), model = modelFromWrites(t.ndm, t.ndf, t.writes)
  const analysis = withAnalysisModel(model)

  it('is about 112 × 93 ft and meshes the slab and core walls without problems', () => {
    const xs = SLAB_OUTLINE.map((p) => p[0]), ys = SLAB_OUTLINE.map((p) => p[1])
    expect([Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]).toEqual([112, 93])
    expect(analysis.problems).toEqual([])
    // The slab runs through the core's lobby: shells there, none in the openings.
    const centre = (e: { nodes: number[] }) => e.nodes.map((n) => analysis.model.nodes.get(n)!.coords).reduce((c, p) => c.map((v, i) => v + p[i] / e.nodes.length), [0, 0, 0])
    const slabShells = [...analysis.model.elements.values()].filter((e) => e.args.meshOf === 1 || e.id === 1).map(centre)
    expect(slabShells.some(([x, y]) => x > 43 && x < 69 && y > 33 && y < 39)).toBe(true)
    expect(slabShells.some(([x, y]) => OPENINGS.some((o) => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1))).toBe(false)
    const shells = [...analysis.model.elements.values()].filter((e) => e.eleType === 'ShellMITC4' || e.eleType === 'ShellDKGT')
    expect(shells.length).toBeGreaterThan(2000)
    expect(templateInit({ name: 'irregularSlab' }).units).toEqual({ length: 'ft', force: 'kip', time: 's' })
  })

  it('runs dead then live, and the reactions carry the load', () => {
    const run = runCarapace(model, { commands: t.analysisCommands, cursor: t.analysisCommands.length - 1 })
    expect(run.error).toBeNull()
    expect(run.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const m = analysis.model
    const rz = (step: number) => [...m.fixes.keys()].reduce((s, id) => {
      const p = run.compile.recorderPlans.find((q) => q.kind === 'reaction' && q.targetTag === id)
      return s + (p ? run.columns[p.columnOffset + 2][step] : 0)
    }, 0)
    // Shoelace area of the outline less the stair and elevator openings; walls 3 × 28 (with the middle one) + 2 × 25 ft long, less the door openings' 7'-2" × width.
    const slabArea = SLAB_OUTLINE.reduce((s, [x, y], i) => { const [u, v] = SLAB_OUTLINE[(i + 1) % SLAB_OUTLINE.length]; return s + (x * v - u * y) / 2 }, 0) - OPENINGS.reduce((s, o) => s + (o.x1 - o.x0) * (o.y1 - o.y0), 0)
    const wallArea = (3 * 28 + 2 * 25) * 10 - (5 + 3 + 5 + 4) * (7 + 2 / 12)
    const dead = slabArea * ((8 / 12) * 0.15 + 0.025) + wallArea * 1 * 0.15
    const deadEnd = run.stageOfStep.lastIndexOf(run.stageOfStep[0]), last = run.stageOfStep.length - 1
    expect(rz(deadEnd) / dead).toBeCloseTo(1, 4)
    expect((rz(last) - rz(deadEnd)) / (slabArea * 0.04)).toBeCloseTo(1, 4)
  }, 60_000) // ~3.3 s alone (2000+ shells), past the 5 s default under the full parallel suite
})
