import type { Call, Tok } from '@/app/lib/commands/tokens'

export type ScriptLanguage = 'py' | 'tcl'

/** Shortest round-tripping form; both languages read JS-style exponents (`1e-7`, `2e+11`). */
const fmtNum = (n: number) => String(n)

export const pyLiteral = (v: Tok): string => (typeof v === 'string' ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'` : fmtNum(v))
const tclWord = (v: Tok): string => {
  if (typeof v === 'number') return fmtNum(v)
  return v === '' || /[\s{}[\]$"\\;]/.test(v) ? `{${v}}` : v
}

function printCall(c: Call, lang: ScriptLanguage, depth: number): string[] {
  const pad = '    '.repeat(depth)
  const out: string[] = []
  if (c.fn === '#') return [`${pad}# ${c.args[0]}`]
  for (const b of c.before ?? []) out.push(...printCall(b, lang, depth))
  if (c.comment) out.push(`${pad}# ${c.comment}`)
  if (c.fn === 'rayleighFromModes') {
    const [mode1, mode2, ratio] = c.args.slice(0, 3).map(Number)
    // OpenSees `rayleigh alphaM betaK betaKinit betaKcomm`: the anchored beta goes in betaK or betaKcomm.
    const committed = c.args[3] === 'committed'
    if (![mode1, mode2].every((v) => Number.isInteger(v) && v > 0) || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) throw new Error('Invalid modal damping anchors')
    const count = Math.max(mode1, mode2)
    const lines = lang === 'py' ? [
      `# Resolve T${mode1} and T${mode2} from the current model state for Rayleigh damping.`,
      `_pysees_damping_eigen = ops.eigen('-fullGenLapack', ${count})`,
      `if not all(0 < value < 1e300 for value in (_pysees_damping_eigen[${mode1 - 1}], _pysees_damping_eigen[${mode2 - 1}])): raise ValueError('Requested damping modes must have finite positive eigenvalues')`,
      `_pysees_damping_w1 = _pysees_damping_eigen[${mode1 - 1}] ** 0.5`,
      `_pysees_damping_w2 = _pysees_damping_eigen[${mode2 - 1}] ** 0.5`,
      `ops.rayleigh(2 * ${ratio} * _pysees_damping_w1 * _pysees_damping_w2 / (_pysees_damping_w1 + _pysees_damping_w2), ${committed ? '0, 0, ' : ''}2 * ${ratio} / (_pysees_damping_w1 + _pysees_damping_w2)${committed ? '' : ', 0, 0'})`,
    ] : [
      `# Resolve T${mode1} and T${mode2} from the current model state for Rayleigh damping.`,
      `set _pysees_damping_eigen [eigen -fullGenLapack ${count}]`,
      `if {!([lindex $_pysees_damping_eigen ${mode1 - 1}] > 0 && [lindex $_pysees_damping_eigen ${mode1 - 1}] < 1e300 && [lindex $_pysees_damping_eigen ${mode2 - 1}] > 0 && [lindex $_pysees_damping_eigen ${mode2 - 1}] < 1e300)} {error "Requested damping modes must have finite positive eigenvalues"}`,
      `set _pysees_damping_w1 [expr {sqrt([lindex $_pysees_damping_eigen ${mode1 - 1}])}]`,
      `set _pysees_damping_w2 [expr {sqrt([lindex $_pysees_damping_eigen ${mode2 - 1}])}]`,
      `rayleigh [expr {2 * ${ratio} * $_pysees_damping_w1 * $_pysees_damping_w2 / ($_pysees_damping_w1 + $_pysees_damping_w2)}] ${committed ? '0 0 ' : ''}[expr {2 * ${ratio} / ($_pysees_damping_w1 + $_pysees_damping_w2)}]${committed ? '' : ' 0 0'}`,
    ]
    return [...out, `${pad}# PySees: modal damping begin`, ...lines.map((line) => pad + line), `${pad}# PySees: modal damping end`]
  }
  if (c.fn === 'analyzeRecovery') return [...out, ...recoveryLoop(c.args, lang).map((line) => pad + line)]
  if (lang === 'py') {
    out.push(`${pad}ops.${c.fn}(${c.args.map(pyLiteral).join(', ')})`)
    for (const child of c.body ?? []) out.push(...printCall(child, lang, depth))
    return out
  }
  const args = c.fn === 'model' && c.args[0] === 'basic' ? ['BasicBuilder', ...c.args.slice(1)] : c.args
  const head = `${pad}${[c.fn, ...args.map(tclWord)].join(' ')}`
  if (!c.body) return [...out, head]
  return [...out, `${head} {`, ...c.body.flatMap((child) => printCall(child, lang, depth + 1)), `${pad}}`]
}

/** `analyzeRecovery nSteps dt maxHalvings testType tol maxIter algorithm` followed by `maxIter algorithm` for each fallback (the
 * algorithm as one string of `algorithm` arguments): the earthquake block's steps with Carapace's `recovery`. A step that fails is
 * retried at the same dt with each fallback (the same test with that fallback's iterations), then in two halves that are each retried
 * the same way, down to `maxHalvings`; OpenSees reverts a failed `analyze` to the last committed state, as Carapace restores the step.
 * A step that still fails ends the time history, as a plain `analyze` would. */
function recoveryLoop(args: Tok[], lang: ScriptLanguage): string[] {
  const [nSteps, dt, maxHalvings, testType, tol, maxIter, algorithm, ...rest] = args
  const fallbacks: [Tok, Tok][] = []
  for (let i = 0; i + 1 < rest.length; i += 2) fallbacks.push([rest[i], rest[i + 1]])
  const words = (f: Tok) => String(f).split(/\s+/).map((w): Tok => (w !== '' && Number.isFinite(Number(w)) ? Number(w) : w))
  if (lang === 'py') {
    const tuple = ([iters, f]: [Tok, Tok]) => `(${pyLiteral(iters)}, (${words(f).map(pyLiteral).join(', ')}${words(f).length === 1 ? ',' : ''}))`
    return [
      '# PySees: recovery begin',
      'def _pysees_analyze_step(dt, halvings):',
      '    if ops.analyze(1, dt) == 0:',
      '        return True',
      '    ok = False',
      `    for iterations, algorithm in (${fallbacks.map(tuple).join(', ')}${fallbacks.length === 1 ? ',' : ''}):`,
      `        ops.test(${[testType, tol].map(pyLiteral).join(', ')}, iterations)`,
      '        ops.algorithm(*algorithm)',
      '        if ops.analyze(1, dt) == 0:',
      '            ok = True',
      '            break',
      `    ops.test(${[testType, tol, maxIter].map(pyLiteral).join(', ')})`,
      `    ops.algorithm(${pyLiteral(algorithm)})`,
      '    if ok:',
      '        return True',
      '    if halvings == 0:',
      '        return False',
      '    return _pysees_analyze_step(dt / 2, halvings - 1) and _pysees_analyze_step(dt / 2, halvings - 1)',
      '',
      `for _pysees_step in range(${fmtNum(Number(nSteps))}):`,
      `    if not _pysees_analyze_step(${fmtNum(Number(dt))}, ${fmtNum(Number(maxHalvings))}):`,
      "        print(f'Failed to converge at step {_pysees_step + 1}')",
      '        break',
      '# PySees: recovery end',
    ]
  }
  return [
    '# PySees: recovery begin',
    'proc _pysees_analyze_step {dt halvings} {',
    '    if {[analyze 1 $dt] == 0} {return 1}',
    '    set ok 0',
    `    foreach {iterations alg} {${fallbacks.map(([iters, f]) => `${tclWord(iters)} {${words(f).map(tclWord).join(' ')}}`).join(' ')}} {`,
    `        test ${[testType, tol].map(tclWord).join(' ')} $iterations`,
    '        algorithm {*}$alg',
    '        if {[analyze 1 $dt] == 0} {set ok 1; break}',
    '    }',
    `    test ${[testType, tol, maxIter].map(tclWord).join(' ')}`,
    `    algorithm ${tclWord(algorithm)}`,
    '    if {$ok} {return 1}',
    '    if {$halvings == 0} {return 0}',
    '    return [expr {[_pysees_analyze_step [expr {$dt / 2.0}] [expr {$halvings - 1}]] && [_pysees_analyze_step [expr {$dt / 2.0}] [expr {$halvings - 1}]]}]',
    '}',
    `for {set _pysees_step 1} {$_pysees_step <= ${fmtNum(Number(nSteps))}} {incr _pysees_step} {`,
    `    if {![_pysees_analyze_step ${fmtNum(Number(dt))} ${fmtNum(Number(maxHalvings))}]} {puts "Failed to converge at step $_pysees_step"; break}`,
    '}',
    '# PySees: recovery end',
  ]
}

/** Prints commands as an OpenSeesPy or OpenSees Tcl script. Deterministic: the same calls always give the same text. */
export function printScript(calls: Call[], lang: ScriptLanguage): string {
  const lines = lang === 'py' ? ['import openseespy.opensees as ops', ''] : []
  for (const c of calls) lines.push(...printCall(c, lang, 0))
  return lines.join('\n') + '\n'
}
