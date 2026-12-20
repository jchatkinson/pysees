#!/usr/bin/env node
// A stand-in for the Carapace CLI in the companion's tests: `version`, and `run --store <dir> --progress … <input>` that takes
// input.steps steps (input.stepMs each), writes a manifest and a step file, prints progress records on stderr, stops on `cancel` on
// stdin, and fails when input.fail is set.
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
if (args[0] === 'version') {
  console.log(JSON.stringify({ release: 'v0.0.0-test', commit: 'abc', engineVersion: '0.0.0', storeVersion: 1, features: ['store'] }))
  process.exit(0)
}
const at = (name) => args[args.indexOf(name) + 1]
const store = at('--store'), input = JSON.parse(readFileSync(args[args.length - 1], 'utf8'))
mkdirSync(store, { recursive: true })
const manifest = (status) => writeFileSync(join(store, 'manifest.json'), JSON.stringify({ format: 'carapace-results', storeVersion: 1, status, threads: Number(at('--threads')), inputHash: at('--input-hash') }))
manifest('running')
let cancelled = false
process.stdin.on('data', (d) => { if (String(d).includes('cancel')) cancelled = true })
let step = 0
const timer = setInterval(() => {
  if (cancelled || step >= input.steps || (input.fail && step === 2)) {
    clearInterval(timer)
    const status = cancelled ? 'cancelled' : input.fail ? 'failed' : 'complete'
    manifest(status)
    console.log(JSON.stringify({ valid: true, status, error: input.fail ? { kind: 'diverged' } : null, steps: step }))
    process.exit(status === 'complete' ? 0 : 1)
  }
  step++
  appendFileSync(join(store, 'steps.dat'), Buffer.alloc(32, step))
  process.stderr.write(JSON.stringify({ stageIndex: 0, stageId: 's', kind: 'transient', stageCount: 1, stageStep: step, stepsPlanned: input.steps, steps: step, done: step === input.steps, elapsed: step / 100 }) + '\n')
}, input.stepMs ?? 5)
