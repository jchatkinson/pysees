import { describe, expect, it } from 'vitest'
import { exportScript } from '@/app/lib/exportScript'
import { importScript } from '@/app/lib/scriptImport'
import { ALL_FIXTURES, plain } from '@/app/lib/commands/testkit'
import { CASES } from '@/app/lib/verification/cases'

const fixtures = ALL_FIXTURES()

/** A material's `usage` (stress-strain or force-deformation) is an app-only field a script cannot carry; a project file keeps it. */
const scriptView = (m: ReturnType<typeof plain>) => ({ ...m, materials: m.materials.map(({ usage: _usage, ...rest }) => { void _usage; return rest }) })

describe.each(['py', 'tcl'] as const)('export .%s then import', (lang) => {
  it.each(fixtures)('$name rebuilds the same model', ({ model, history }) => {
    const script = exportScript(model, history, lang)
    const result = importScript(script, `model.${lang}`)
    expect(result.diagnostics.filter((d) => d.severity !== 'info')).toEqual([])
    expect(scriptView(plain(result.model))).toEqual(scriptView(plain(model)))
  })
})

describe('Tcl and OpenSeesPy agree', () => {
  it.each(fixtures)('$name imports identically from both languages', ({ model, history }) => {
    const py = importScript(exportScript(model, history, 'py'), 'm.py')
    const tcl = importScript(exportScript(model, history, 'tcl'), 'm.tcl')
    expect(plain(tcl.model)).toEqual(plain(py.model))
  })
  // Real OpenSees runs only the Python export (`carapaceVsOpenSees.test.ts`): the Tcl of every verification case must say the same.
  it.each(CASES.map((c) => [c.id, c] as const))('verification case %s imports identically from both languages', (_id, c) => {
    const { model, history } = c.build()
    const tcl = importScript(exportScript(model, history, 'tcl'), 'm.tcl'), py = importScript(exportScript(model, history, 'py'), 'm.py')
    const issues = (r: typeof py) => r.diagnostics.filter((d) => d.severity !== 'info')
    expect(issues(tcl)).toEqual(issues(py))
    expect(plain(tcl.model)).toEqual(plain(py.model))
  })
})

describe('export is deterministic', () => {
  it.each(fixtures)('$name prints the same text twice and after a round trip', ({ model, history }) => {
    for (const lang of ['py', 'tcl'] as const) {
      const once = exportScript(model, history, lang)
      expect(exportScript(model, history, lang)).toBe(once)
      const again = exportScript(importScript(once, `m.${lang}`).model, history, lang)
      expect(again).toBe(once)
    }
  })
})
