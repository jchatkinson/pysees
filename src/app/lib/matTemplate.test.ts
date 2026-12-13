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

  it('meshes the mat, pad, footing and core walls together and puts a spring at every soil-bearing mesh node', () => {
    expect(analysis.problems).toEqual([])
    const els = [...analysis.model.elements.values()]
    const shells = els.filter((e) => e.eleType === 'ShellMITC4')
    // Mat and pad 30 × 20 at 1 m, the footing 4 × 4, the core walls 2 × (1 + 4 + 1) × 4.
    expect(shells.length).toBe(30 * 20 + 16 + 2 * 6 * 4)
    const springs = els.filter((e) => typeof e.args.springOf === 'number')
    // A spring at every node of a shell on soil, and every node of the strap's sprung pieces (its end on the mat's edge and on the
    // footing's get line springs apart from the area springs there, so the bearing pressure is the areas' alone).
    const nodesOf = (f: (e: (typeof els)[number]) => boolean) => new Set(els.filter(f).flatMap((e) => e.nodes)).size
    expect(springs.length).toBe(nodesOf((e) => e.eleType === 'ShellMITC4' && !!e.args.soil) + nodesOf((e) => e.eleType === 'ElasticBeamColumn' && !!e.args.soil))
    expect(springs.length).toBe(31 * 21 + 25 + 9)
    // The core walls stand on the pad: their base nodes are mesh nodes of the pad.
    const padNodes = new Set(els.filter((e) => e.args.meshOf === 2 || e.id === 2).flatMap((e) => e.nodes))
    const wallBase = els.filter((e) => e.eleType === 'ShellMITC4' && Number(e.args.secTag) === 3).flatMap((e) => e.nodes).filter((n) => analysis.model.nodes.get(n)!.coords[2] === 0)
    expect(wallBase.length).toBeGreaterThan(0)
    expect(wallBase.every((n) => padNodes.has(n))).toBe(true)
  })

  it('runs, balances the vertical load with the soil, and lifts the west edge under overturning', () => {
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
    // Mat, pad, core walls (12 m × 4 m × 0.3) and footing (4 × 4 × 0.8).
    const weight = (30 * 20 * 1.2 - 36 * 1.2 + 36 * 2.0 + 12 * 4 * 0.3 + 16 * 0.8) * 2400 * 9.81
    // Columns (corner, edge, interior), the core's load on its top beams, the exterior column.
    const columns = (4 * 1200 + 8 * 2000 + 2 * 3200 + 9000 + 2500 + 4 * 400 + 8 * 700 + 2 * 1200 + 2500 + 800) * 1e3
    expect(rz(gravityEnd) / (weight + columns)).toBeCloseTo(1, 6)
    // Overturning: the west edge lifts (its springs carry nothing), the east edge goes down further.
    expect(uz(at(0, 10), last)).toBeGreaterThan(0)
    expect(uz(at(30, 10), last)).toBeLessThan(uz(at(30, 10), gravityEnd))
    expect(rz(last) / (weight + columns)).toBeCloseTo(1, 6)
    // Bearing pressure: never tension; nothing under the lifted west edge, most under the core, and over the mat it sums to the soil's share.
    const columnsOf: RunLayout['columns'] = { disp: new Map(), vel: new Map(), accel: new Map(), reaction: new Map(), force: new Map(), shell: new Map(), studWall: new Map(), joistFloor: new Map() }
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
