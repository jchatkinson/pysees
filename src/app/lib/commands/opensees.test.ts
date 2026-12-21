import { describe, expect, it } from 'vitest'
import { exportScript } from '@/app/lib/exportScript'
import { ALL_FIXTURES } from '@/app/lib/commands/testkit'
import { openseesTclAvailable, opensesAvailable, runOpenSees } from '@/app/lib/commands/opensesRunner'

/**
 * Runs exported scripts in real OpenSees: the only check that what we print is what OpenSees accepts. OpenSeesPy from the repo's `.venv`;
 * Tcl from an OpenSees Tcl interpreter (`OPENSEES_TCL`, or the `scripts/opensees-tcl` Docker image), since OpenSeesPy has none.
 */
describe.skipIf(!opensesAvailable)('exported OpenSeesPy runs in real OpenSees', () => {
  it.each(ALL_FIXTURES())('$name builds every node and element', ({ model, history }) => {
    const r = runOpenSees(exportScript(model, history, 'py'))
    expect(r.failures, r.stderr).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.stdout).toContain(`@@ ${model.nodes.size} ${model.elements.size}`)
  })

  it('rejects a script OpenSees rejects (the check can fail)', () => {
    const r = runOpenSees("import openseespy.opensees as ops\nops.model('basic', '-ndm', 2, '-ndf', 3)\nops.node(1, 0, 0)\nops.node(2, 1, 0)\nops.geomTransf('Linear', 1)\nops.element('ElasticBeamColumn', 1, 1, 2, 1, 1, 1, 1)")
    expect(r.ok).toBe(false)
  })
})

describe.skipIf(!openseesTclAvailable)('exported Tcl runs in real OpenSees', () => {
  it.each(ALL_FIXTURES())('$name builds every node and element', ({ model, history }) => {
    const r = runOpenSees(exportScript(model, history, 'tcl'), 'tcl')
    expect(r.failures, r.stdout + r.stderr).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.stdout + r.stderr).toContain(`@@ ${model.nodes.size} ${model.elements.size}`)
  }, 120_000)

  it('rejects a script OpenSees rejects (the check can fail)', () => {
    const r = runOpenSees('model BasicBuilder -ndm 2 -ndf 3\nnode 1 0 0\nnode 2 1 0\ngeomTransf Linear 1\nelement ElasticBeamColumn 1 1 2 1 1 1 1', 'tcl')
    expect(r.ok).toBe(false)
  }, 120_000)
})
