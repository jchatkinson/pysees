import { describe, expect, it } from 'vitest'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'
import { compareRuns } from '@/app/lib/commands/comparison'
import { opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'
import { exportScript } from '@/app/lib/exportScript'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { matFoundationTemplate } from './matTemplate'
import { buildSceneIndex } from '@/app/components/r3f/sceneIndex'
import { shellNodalValues } from './shellContour'
import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'

describe('mat foundation template', () => {
  const t = matFoundationTemplate(), model = modelFromWrites(t.ndm, t.ndf, t.writes)
  const history = { commands: t.analysisCommands, cursor: t.analysisCommands.length - 1 }
  const analysis = withAnalysisModel(model)

  it('meshes the mat and pad together and puts a spring at every mesh node', () => {
    expect(analysis.problems).toEqual([])
    const shells = [...analysis.model.elements.values()].filter((e) => e.eleType === 'ShellMITC4')
    expect(shells.length).toBe(30 * 20)
    const springs = [...analysis.model.elements.values()].filter((e) => typeof e.args.springOf === 'number')
    // Every mesh node of the mat and pad, plus the strap's pieces' nodes (its end on the mat's edge gets its own line spring, apart
    // from the mat's area spring there, so the bearing pressure is the mat's alone).
    expect(springs.length).toBe(31 * 21 + 13)
  })

  it('runs, balances the vertical load with the soil and the pile, and lifts the west edge under overturning', () => {
    const run = runCarapace(model, history)
    expect(run.error).toBeNull()
    expect(run.compile.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const m = analysis.model
    const uz = (id: number, step: number) => run.columns[run.compile.recorderPlans.find((p) => p.kind === 'disp' && p.targetTag === id)!.columnOffset + 2][step]
    const at = (x: number, y: number) => [...m.nodes.values()].find((n) => n.coords[0] === x && n.coords[1] === y && n.coords[2] === 0 && !m.fixes.has(n.id))!.id
    const gravityEnd = run.stageOfStep.lastIndexOf(run.stageOfStep[0]), last = run.stageOfStep.length - 1
    // Gravity: the whole mat settles (the core most); about the total load over ks × area for a rigid mat.
    expect(uz(at(15, 10), gravityEnd)).toBeLessThan(uz(at(0, 0), gravityEnd))
    expect(uz(at(0, 0), gravityEnd)).toBeLessThan(0)
    // Reactions at the fixed ground nodes balance the applied vertical load.
    const ground = [...m.fixes.keys()]
    const rz = (step: number) => ground.reduce((s, id) => { const p = run.compile.recorderPlans.find((q) => q.kind === 'reaction' && q.targetTag === id); return s + (p ? run.columns[p.columnOffset + 2][step] : 0) }, 0)
    const weight = (30 * 20 * 1.2 - 36 * 1.2 + 36 * 2.0) * 2400 * 9.81
    const columns = (4 * 1200 + 8 * 2000 + 2 * 3200 + 9000 + 2500 + 4 * 400 + 8 * 700 + 2 * 1200 + 2500 + 800) * 1e3
    expect(rz(gravityEnd) / (weight + columns)).toBeCloseTo(1, 6)
    // Overturning: the west edge lifts (its springs carry nothing), the east edge goes down further.
    expect(uz(at(0, 10), last)).toBeGreaterThan(0)
    expect(uz(at(30, 10), last)).toBeLessThan(uz(at(30, 10), gravityEnd))
    expect(rz(last) / (weight + columns)).toBeCloseTo(1, 6)
    // Bearing pressure: never tension; nothing under the lifted west edge, most under the core, and over the mat it sums to the soil's share.
    const columnsOf: RunLayout['columns'] = { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map() }
    for (const p of run.compile.recorderPlans) columnsOf[p.kind as keyof RunLayout['columns']]?.set(p.targetTag, { offset: p.columnOffset, labels: p.componentLayout })
    const index = buildSceneIndex(m.nodes, m.elements, m.geomTransfs, 3)
    const q = new Float32Array(index.nodeIds.length), counts = new Uint16Array(index.nodeIds.length)
    const range = shellNodalValues(index, { columns: columnsOf } as RunLayout, Float64Array.from(run.columns.map((c) => c[last])), 'q', q, counts)!
    expect(range.min).toBeGreaterThan(-1e-6)
    const qAt = (x: number, y: number) => q[index.nodeIndex.get(at(x, y))!]
    expect(qAt(0, 10)).toBeCloseTo(0, 6)
    expect(qAt(15, 10)).toBeGreaterThan(qAt(9, 10))
    const soil = index.bearing.reduce((sum, b) => sum + q[b.row] * b.area, 0)
    expect(soil / (weight + columns)).toBeGreaterThan(0.9)
    expect(soil).toBeLessThan(weight + columns)
  })

  it.skipIf(!opensesAvailable)('agrees with OpenSees running the export', () => {
    const run = runCarapace(model, history), os = runOpenSees(exportScript(model, history, 'py'))
    expect(os.failures, os.stderr).toEqual([])
    const cmp = compareRuns(analysis.model, run, os.files)
    expect(cmp.compared.disp).toBeGreaterThan(0)
    expect(cmp.maxRel.disp).toBeLessThan(1e-5)
  }, 120_000)
})
