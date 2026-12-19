import { describe, expect, it } from 'vitest'
import { importScript } from '@/app/lib/scriptImport'
import { exportScript } from '@/app/lib/exportScript'
import { getAvailableSchemas, validateSchemaResult } from '@/app/lib/commandSchemas'
import { shellNodalAreas, shellFrame } from '@/app/lib/shells'
import { shellFixture, shellFixtures, shellPressureFixture } from '@/app/lib/commands/testkit'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { extrapolateToCorners } from '@/app/lib/shellContour'
import { opensesAvailable } from '@/app/lib/commands/opensesRunner'
import { verifyCase } from '@/app/lib/verification/verify'
import { SRC } from '@/app/lib/verification/helpers'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import type { Vec3 } from '@/app/lib/memberFrame'

const tilted = (xy: number[][]): Vec3[] => xy.map(([x, y]) => [x, y, 0.3 * x + 0.1 * y])

describe('shell geometry', () => {
  it('gives a quad area-weighted nodal shares that sum to its area, normal up for counter-clockwise nodes', () => {
    const xyz = tilted([[0, 0], [2, 0.2], [2.3, 1.7], [-0.1, 1.4]])
    const { normal, areas } = shellNodalAreas(xyz)!
    const d1 = [xyz[2][0] - xyz[0][0], xyz[2][1] - xyz[0][1], xyz[2][2] - xyz[0][2]], d2 = [xyz[3][0] - xyz[1][0], xyz[3][1] - xyz[1][1], xyz[3][2] - xyz[1][2]]
    const cross = [d1[1] * d2[2] - d1[2] * d2[1], d1[2] * d2[0] - d1[0] * d2[2], d1[0] * d2[1] - d1[1] * d2[0]]
    expect(areas.reduce((a, b) => a + b, 0)).toBeCloseTo(0.5 * Math.hypot(...cross), 12)
    expect(normal[2]).toBeGreaterThan(0)
  })

  it('gives a triangle a third of its area per node', () => {
    const { areas } = shellNodalAreas([[0, 0, 0], [2, 0, 0], [0, 3, 0]])!
    expect(areas).toEqual([1, 1, 1])
  })

  it('returns null for degenerate shells', () => {
    expect(shellFrame([[0, 0, 0], [1, 0, 0], [1, 0, 0], [0, 0, 0]])).toBeNull()
  })
})

describe('shell script I/O', () => {
  it('reads shells and a self-weight back, with the sign OpenSees uses', () => {
    const { model, history } = shellFixture()
    const result = importScript(exportScript(model, history, 'py'), 'm.py')
    expect(result.model.elements.get(3)?.eleType).toBe('ShellDKGT')
    expect(result.model.elements.get(2)?.nodes).toEqual([2, 5, 6, 3])
    expect(result.model.patterns.get(1)?.children.at(-1)?.args).toMatchObject({ bz: -9.81 })
  })

  it('reads an ASDShellT3 back with its -local axis and -reducedIntegration, and skips options PySees cannot model', () => {
    const { model, history } = shellFixture()
    const script = exportScript(model, history, 'py')
    expect(script).toContain("ops.element('ASDShellT3', 4, 6, 7, 8, 1, '-local', 1, 0.5, 0.2)")
    expect(script).toContain("ops.element('ASDShellT3', 5, 3, 6, 9, 1, '-reducedIntegration')")
    const result = importScript(script, 'm.py')
    expect(result.model.elements.get(4)).toMatchObject({ eleType: 'ASDShellT3', nodes: [6, 7, 8], args: { secTag: 1, local: [1, 0.5, 0.2] } })
    expect(result.model.elements.get(5)?.args).toEqual({ secTag: 1, reducedIntegration: true })
    const corotational = importScript(script.replace("1, '-reducedIntegration')", "1, '-corotational')"), 'm.py')
    expect(corotational.model.elements.has(5)).toBe(false)
    expect(corotational.diagnostics.some((d) => /-corotational is not supported/.test(d.message))).toBe(true)
  })

  it('exports a pressure as nodal loads and warns when asked to read a shell pressure back', () => {
    const { model, history } = shellPressureFixture()
    const script = exportScript(model, history, 'py')
    expect(script).not.toMatch(/pressure'?\)/)
    expect(script).toContain('# shell pressure from elements 1, 2')
    const result = importScript(`${script}\nops.eleLoad('-ele', 1, '-type', '-shellPressure', 1.0)\n`, 'm.py')
    expect(result.diagnostics.some((d) => /pressure/i.test(d.message))).toBe(true)
  })
})

describe('shell form validation', () => {
  const { model } = shellFixture()
  const ctx = { ndm: 3 as const, ndf: 6 }
  const element = getAvailableSchemas(3).find((s) => s.fn === 'element')!
  const make = (eleType: string, nodes: number[], secTag = 1) => element.create({ eleType, nodes, secTag }, model)

  it('accepts a shell on existing nodes and a membrane-plate section', () => {
    expect(validateSchemaResult(make('ShellMITC4', [1, 2, 3, 4]), model, ctx)).toBeNull()
  })
  it('rejects a wrong node count, repeated nodes, a missing or wrong section, and 2D models', () => {
    expect(validateSchemaResult(make('ShellMITC4', [1, 2, 3]), model, ctx)).toMatch(/connects 4 nodes/)
    expect(validateSchemaResult(make('ShellMITC4', [1, 2, 2, 3]), model, ctx)).toMatch(/distinct/)
    expect(validateSchemaResult(make('ShellMITC4', [1, 2, 3, 4], 9), model, ctx)).toMatch(/Section does not exist/)
    expect(validateSchemaResult(make('ShellMITC4', [1, 2, 3, 4]), model, { ndm: 2, ndf: 3 })).toMatch(/3D/)
  })
  it('keeps shell loads on shells and beam loads off them', () => {
    const load = (cmd: Record<string, unknown>) => ({ target: 'model' as const, write: { kind: 'patternChild' as const, patternId: 1, child: { kind: 'eleLoad' as const, args: cmd } } })
    expect(validateSchemaResult(load({ eleTags: [1], loadType: 'Shell pressure', pressure: 1 }), model, ctx)).toBeNull()
    expect(validateSchemaResult(load({ eleTags: [1], wx: 0, wy: 1, wz: 0 }), model, ctx)).toMatch(/shell/)
    expect(validateSchemaResult(load({ eleTags: [99], pressure: 1 }), model, ctx)).toMatch(/does not exist/)
  })
})

/** OpenSeesPy 3.7.1.2 reported ASDShellT3 resultants in local axes turned 90° from 3.8.0.0's (and, with `-local`, the shear in yet another
 * frame); the displacements are the same. Carapace matches 3.8.0.0, the pinned version; these tests skip on an older one. */
const openSees38 = opensesAvailable && (() => {
  const v = execFileSync(join(process.cwd(), '.venv/bin/python'), ['-c', "import importlib.metadata as m; print(m.version('openseespy'))"], { encoding: 'utf8' }).trim().split('.').map(Number)
  return v[0] > 3 || (v[0] === 3 && v[1] >= 8)
})()

describe('ASDShellT3 in Carapace', () => {
  const asdFixture = () => shellFixtures().find((x) => x.name === 'shell-patch-with-asd-options')!
  it('compiles to shellT3s, with localX on every row once one row has it (the first edge elsewhere)', () => {
    const { model, history } = asdFixture()
    const { input, diagnostics } = compileInputV1(model, history)
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const t = input!.shellT3s!
    expect(t.section).toEqual([0, 0])
    expect(t.integration).toEqual(['full', 'reduced'])
    expect(t.localX![0]).toEqual([1, 0.5, 0.2])
    expect(t.localX![1].map((v) => +v.toFixed(12))).toEqual([2.2, -0.1, 0.65]) // node 6 - node 3
  })

  it('extrapolates its three side-midpoint values to the corners exactly for a linear field', () => {
    // f = 1 + 2r + 3s at (.5,.5), (.5,0), (0,.5): the corners (0,0), (1,0), (0,1) are 1, 3, 4.
    const f = (r: number, s: number) => 1 + 2 * r + 3 * s
    expect(extrapolateToCorners([f(0.5, 0.5), f(0.5, 0), f(0, 0.5)], 3)).toEqual([1, 3, 4])
  })

  it.skipIf(!openSees38)('agrees with OpenSees 3.8, with -local, -reducedIntegration, pressure and self-weight', () => {
    const build = () => { const f = asdFixture(); return { model: f.model, history: f.history } }
    const { result, opensees } = verifyCase({ id: 'shell-patch-with-asd-options', category: 'shells', build, skip: [{ quantity: 'force', why: 'pressured shells' }], plots: [], shot: { view: '3d', result: 'contour' }, sources: [SRC.shellT3, SRC.shellSection] })
    expect(result.problems, opensees.stderr).toEqual([])
    expect(result.pass).toBe(true)
  }, 60_000)
})
