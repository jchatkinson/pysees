/// <reference types="node" />
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A real OpenSeesPy (the repo's `.venv`) for tests that check what we print is what OpenSees accepts. Tests skip when it isn't there. */
const PY = join(process.cwd(), '.venv/bin/python')
export const opensesAvailable = (() => {
  if (!existsSync(PY)) return false
  try { execFileSync(PY, ['-c', 'import openseespy.opensees'], { stdio: 'ignore' }); return true } catch { return false }
})()

/** An OpenSees Tcl interpreter for the same checks on exported `.tcl`: `OPENSEES_TCL` (a command taking the script path, run in its folder),
 * else the `pysees-opensees-tcl` Docker image (`scripts/opensees-tcl/build.sh`) through `scripts/opensees-tcl/run.sh`. Tests skip without one. */
const TCL = (() => {
  if (process.env.OPENSEES_TCL) return existsSync(process.env.OPENSEES_TCL) ? process.env.OPENSEES_TCL : null
  try { execFileSync('docker', ['image', 'inspect', 'pysees-opensees-tcl'], { stdio: 'ignore' }) } catch { return null }
  return join(process.cwd(), 'scripts/opensees-tcl/run.sh')
})()
export const openseesTclAvailable = TCL !== null

/** Benign stderr from OpenSees itself (Tcl reports a command that stopped the script with `while executing`); anything else mentioning a failure means the script was not accepted. */
const FAILURE = /error|unknown|invalid|not found|failed|while executing/i
const ALLOWED = /can't set handler after analysis is created/

/** Runs a script (an `out/` directory exists in its cwd) and reports whether OpenSees accepted it: exit 0 and no failure text on either stream.
 * Either language prints `@@ <nodes> <elements>` at the end. */
export function runOpenSees(script: string, lang: 'py' | 'tcl' = 'py') {
  const dir = mkdtempSync(join(tmpdir(), 'pysees-ops-'))
  mkdirSync(join(dir, 'out'))
  if (lang === 'tcl' && !TCL) throw new Error('No OpenSees Tcl interpreter (set OPENSEES_TCL or build scripts/opensees-tcl)')
  const file = `m.${lang}`
  writeFileSync(join(dir, file), lang === 'py' ? `${script}\nprint('@@', len(ops.getNodeTags()), len(ops.getEleTags()))\n` : `${script}\nputs "@@ [llength [getNodeTags]] [llength [getEleTags]]"\n`)
  const r = spawnSync(lang === 'py' ? PY : TCL!, [file], { cwd: dir, encoding: 'utf8', timeout: 120_000 })
  const output = `${r.stdout}\n${r.stderr}`
  const failures = output.split('\n').filter((l) => FAILURE.test(l) && !ALLOWED.test(l))
  // Whatever the recorders wrote, by file name (`out/disp.out` -> `disp.out`).
  const files: Record<string, string> = {}
  for (const f of readdirSync(join(dir, 'out'))) files[f] = readFileSync(join(dir, 'out', f), 'utf8')
  return { ok: r.status === 0 && failures.length === 0, stdout: r.stdout, stderr: r.stderr, failures, files }
}
