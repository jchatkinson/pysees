import type { Call, Tok } from '@/app/lib/commands/tokens'

export type ScriptLanguage = 'py' | 'tcl'

/** Shortest round-tripping form; both languages read JS-style exponents (`1e-7`, `2e+11`). */
const fmtNum = (n: number) => String(n)

export const pyLiteral = (v: Tok): string => (typeof v === 'string' ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'` : fmtNum(v))
const tclWord = (v: Tok): string => {
  if (typeof v === 'number') return fmtNum(v)
  return v === '' || /[\s{}[\]$"\\;]/.test(v) ? `{${v}}` : v
}

/** Tcl `timeSeries Path` gets `-values` and `-time` as one list word each (`-values {0 1 0}`), the usual Tcl form. OpenSees 3.8.0
 * also reads them loose (checked in `opensees.test.ts`); OpenSeesPy takes them spread, as the `Call` holds them. */
const tclPathWords = (args: Tok[]): string[] => {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    out.push(tclWord(args[i]))
    if (args[i] !== '-values' && args[i] !== '-time') continue
    const list: Tok[] = []
    while (typeof args[i + 1] === 'number') list.push(args[++i])
    out.push(`{${list.map(tclWord).join(' ')}}`)
  }
  return out
}

/** OpenSees' Tcl `zeroLength` / `zeroLengthSection` parser needs `-orient x1 x2 x3 y1 y2 y3` in 2D too, where OpenSeesPy reads only x and
 * takes y = z × x = (-x2, x1, 0): a 2D orient of three numbers gets that y in Tcl. Decoding drops it again. */
const tclOrient = (args: Tok[]): Tok[] => {
  const at = args.indexOf('-orient')
  if (at < 0 || !['zeroLength', 'zeroLengthSection'].includes(String(args[0]))) return args
  let end = at + 1
  while (typeof args[end] === 'number') end++
  if (end - at - 1 !== 3) return args
  const [x1, x2] = args.slice(at + 1, at + 3) as number[]
  return [...args.slice(0, end), x2 === 0 ? 0 : -x2, x1, 0, ...args.slice(end)]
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
  const args = c.fn === 'model' && c.args[0] === 'basic' ? ['BasicBuilder', ...c.args.slice(1)] : c.fn === 'element' ? tclOrient(c.args) : c.args
  const words = c.fn === 'timeSeries' && args[0] === 'Path' ? tclPathWords(args) : args.map(tclWord)
  const head = `${pad}${[c.fn, ...words].join(' ')}`
  if (!c.body) return [...out, head]
  return [...out, `${head} {`, ...c.body.flatMap((child) => printCall(child, lang, depth + 1)), `${pad}}`]
}

/** `analyzeRecovery nSteps dt maxHalvings maxFailedAttempts testType tol maxIter algorithm` followed by `maxIter algorithm` for each
 * fallback (the algorithm as one string of `algorithm` arguments; `maxFailedAttempts` 0 = no cap): the earthquake block's steps with
 * Carapace's `recovery`, written as the same loop. A step that fails is retried at the same dt with each fallback (the same test with
 * that fallback's iterations), then in pieces from dt / 2 that get the same ladder: a failed piece halves the size (down to
 * dt / 2^maxHalvings), two converged pieces double it where the larger piece starts on its grid. The next step starts at the size
 * the last one ended with (growing back to whole steps the same way). Every failed attempt but a whole step's first counts against
 * the cap. OpenSees reverts a failed `analyze` to the last committed state, as Carapace restores the step. A
 * step that still fails ends the time history, as a plain `analyze` would. */
function recoveryLoop(args: Tok[], lang: ScriptLanguage): string[] {
  const [nSteps, dt, maxHalvings, maxFailed, testType, tol, maxIter, algorithm, ...rest] = args
  const fallbacks: [Tok, Tok][] = []
  for (let i = 0; i + 1 < rest.length; i += 2) fallbacks.push([rest[i], rest[i + 1]])
  const words = (f: Tok) => String(f).split(/\s+/).map((w): Tok => (w !== '' && Number.isFinite(Number(w)) ? Number(w) : w))
  const cap = fmtNum(Number(maxFailed))
  if (lang === 'py') {
    const tuple = ([iters, f]: [Tok, Tok]) => `(${pyLiteral(iters)}, (${words(f).map(pyLiteral).join(', ')}${words(f).length === 1 ? ',' : ''}))`
    return [
      '# PySees: recovery begin',
      `_pysees_fallbacks = (${fallbacks.map(tuple).join(', ')}${fallbacks.length === 1 ? ',' : ''})`,
      '_pysees_failed = 0',
      '_pysees_carry = (0, 0)  # piece size (halvings of dt) and converged pieces in a row the last step ended with',
      '',
      '# True when an attempt converged, False when all failed, None once the step spent its failed attempts.',
      'def _pysees_ladder(h, primary):',
      '    global _pysees_failed',
      '    for attempt in ([None] if primary else []) + list(_pysees_fallbacks):',
      '        if attempt is not None:',
      `            ops.test(${[testType, tol].map(pyLiteral).join(', ')}, attempt[0])`,
      '            ops.algorithm(*attempt[1])',
      '        ok = ops.analyze(1, h) == 0',
      '        if attempt is not None:',
      `            ops.test(${[testType, tol, maxIter].map(pyLiteral).join(', ')})`,
      `            ops.algorithm(${pyLiteral(algorithm)})`,
      '        if ok:',
      '            return True',
      '        _pysees_failed += 1',
      `        if ${cap} and _pysees_failed >= ${cap}:`,
      '            return None',
      '    return False',
      '',
      'def _pysees_analyze_step(dt, max_halvings):',
      '    global _pysees_failed, _pysees_carry',
      '    halvings, streak = _pysees_carry',
      '    if streak >= 2 and halvings > 0:',
      '        halvings, streak = halvings - 1, 0',
      '    _pysees_carry, _pysees_failed = (0, 0), 0',
      '    if halvings == 0:',
      '        if ops.analyze(1, dt) == 0:',
      '            return True',
      '        _pysees_failed = 1',
      '        ok = _pysees_ladder(dt, False)',
      '        if ok is not False:',
      '            return bool(ok)',
      '        if max_halvings == 0:',
      '            return False',
      '        halvings, streak = 1, 0',
      '    total, done = 2 ** max_halvings, 0',
      '    while done < total:',
      '        units = total >> halvings',
      '        ok = _pysees_ladder(dt / 2 ** halvings, True)',
      '        if ok is None:',
      '            return False',
      '        if ok:',
      '            done, streak = done + units, streak + 1',
      '            if streak >= 2 and halvings > 1 and done % (2 * units) == 0:',
      '                halvings, streak = halvings - 1, 0',
      '        elif halvings >= max_halvings:',
      '            return False',
      '        else:',
      '            halvings, streak = halvings + 1, 0',
      '    _pysees_carry = (halvings, streak)',
      '    return True',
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
    `set _pysees_fallbacks {${fallbacks.map(([iters, f]) => `${tclWord(iters)} {${words(f).map(tclWord).join(' ')}}`).join(' ')}}`,
    'set _pysees_failed 0',
    '# Piece size (halvings of dt) and converged pieces in a row the last step ended with.',
    'set _pysees_carry {0 0}',
    '# 1 when an attempt converged, 0 when all failed, -1 once the step spent its failed attempts.',
    'proc _pysees_ladder {h primary} {',
    '    global _pysees_fallbacks _pysees_failed',
    '    set tries $_pysees_fallbacks',
    '    if {$primary} {set tries [linsert $tries 0 - -]}',
    '    foreach {iterations alg} $tries {',
    `        if {$iterations ne "-"} {test ${[testType, tol].map(tclWord).join(' ')} $iterations; algorithm {*}$alg}`,
    '        set ok [expr {[analyze 1 $h] == 0}]',
    `        if {$iterations ne "-"} {test ${[testType, tol, maxIter].map(tclWord).join(' ')}; algorithm ${tclWord(algorithm)}}`,
    '        if {$ok} {return 1}',
    '        incr _pysees_failed',
    `        if {${cap} && $_pysees_failed >= ${cap}} {return -1}`,
    '    }',
    '    return 0',
    '}',
    'proc _pysees_analyze_step {dt maxHalvings} {',
    '    global _pysees_failed _pysees_carry',
    '    lassign $_pysees_carry halvings streak',
    '    if {$streak >= 2 && $halvings > 0} {incr halvings -1; set streak 0}',
    '    set _pysees_carry {0 0}; set _pysees_failed 0',
    '    if {$halvings == 0} {',
    '        if {[analyze 1 $dt] == 0} {return 1}',
    '        set _pysees_failed 1',
    '        set ok [_pysees_ladder $dt 0]',
    '        if {$ok != 0} {return [expr {$ok > 0}]}',
    '        if {$maxHalvings == 0} {return 0}',
    '        set halvings 1; set streak 0',
    '    }',
    '    set total [expr {1 << $maxHalvings}]; set done 0',
    '    while {$done < $total} {',
    '        set units [expr {$total >> $halvings}]',
    '        set ok [_pysees_ladder [expr {$dt / double(1 << $halvings)}] 1]',
    '        if {$ok < 0} {return 0}',
    '        if {$ok} {',
    '            incr done $units; incr streak',
    '            if {$streak >= 2 && $halvings > 1 && $done % (2 * $units) == 0} {incr halvings -1; set streak 0}',
    '        } elseif {$halvings >= $maxHalvings} {',
    '            return 0',
    '        } else {',
    '            incr halvings; set streak 0',
    '        }',
    '    }',
    '    set _pysees_carry [list $halvings $streak]',
    '    return 1',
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
