import * as wasm from '@/app/carapace/wasm/carapace_wasm.js'
import { emptyModel, type Model } from '@/app/types/model'
import { executeOp, opDef, type OpId, type OutputOf, type ParamsOf } from '@/app/lib/ops/registry'
import { initProject } from '@/app/lib/ops/project'
import type { OpContext, OpResult } from '@/app/lib/ops/types'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { withJoistFloors } from '@/app/lib/joistFloors'
import { MemoryStore } from '@/app/lib/resultsStore/reader'
import { runInfoFor } from '@/app/lib/resultsStore/runInfo'
import { StoreRun } from '@/app/lib/resultsStore/storeRun'
import { DEFAULT_RUN_OPTIONS, type RunOptions } from '@/app/lib/carapace/runOptions'
import { fromStoreRun } from './runResults'
import type { Host, RunResults, RunState } from './types'

/**
 * A project in memory, changed through the operations registry as the store changes it (snapshot undo, selection intents, replace resets),
 * and run in the bundled wasm into a memory results store. For Node tests; the tab's host is `storeHost`.
 */
export class MemoryHost implements Host {
  ctx: OpContext = { project: initProject({ ndm: 3, ndf: 6 }), selection: { scene: { nodes: [], elements: [] }, entity: null, analysis: { index: null, insertAt: null }, previous: null }, view: { kind: '3d' } }
  past: { label: string; model: Model }[] = []
  future: { label: string; model: Model }[] = []
  rev = 0
  confirms: string[] = []
  answer = true
  private run: RunState = { status: 'idle', runId: null }
  private res: RunResults | null = null
  private ranAt = -1
  private runs = 0

  constructor() { this.ctx.project = { ...this.ctx.project, model: emptyModel() } }

  project() { return this.ctx.project }
  selection() { return this.ctx.selection }
  view() { return this.ctx.view }
  revision() { return this.rev }
  fileName() { return 'untitled' }

  op<K extends OpId>(id: K, params: ParamsOf<K>): OpResult<OutputOf<K>> {
    const r = executeOp(this.ctx, id, params)
    if (r.diagnostics?.some((d) => d.severity === 'error')) return r
    const def = opDef(id), p = r.project ?? {}, before = this.ctx.project
    if (def.history === 'snapshot' && p.model) { this.past.push({ label: def.label, model: before.model }); this.future = [] }
    if (def.history === 'replace') { this.past = []; this.future = []; this.res = null; this.run = { status: 'idle', runId: null } }
    this.ctx = {
      ...this.ctx,
      project: { ...before, ...(p.model ? { model: p.model } : {}), ...(p.analysis ? { analysis: p.analysis } : {}), layout: { ...before.layout, ...p.layout }, report: { ...before.report, ...p.report } },
      selection: { ...this.ctx.selection, ...(r.selection?.scene ? { scene: r.selection.scene } : {}) },
    }
    if (r.project) this.rev++
    return r
  }

  private step(from: { label: string; model: Model }[], to: { label: string; model: Model }[], n: number): string[] {
    const done: string[] = []
    while (done.length < n && from.length) {
      const s = from.pop()!
      to.push({ label: s.label, model: this.ctx.project.model })
      this.ctx = { ...this.ctx, project: { ...this.ctx.project, model: s.model } }
      done.push(s.label)
    }
    if (done.length) this.rev++
    return done
  }
  undo(n: number) { return this.step(this.past, this.future, n) }
  redo(n: number) { return this.step(this.future, this.past, n) }

  async results() { return this.res }
  resultsStale() { return !!this.res && this.ranAt !== this.rev }
  runOptions(): RunOptions { return DEFAULT_RUN_OPTIONS }

  async startRun(): Promise<RunState> {
    const { model, analysis } = this.ctx.project
    const compiled = compileInputV1(model, analysis)
    if (!compiled.input) return (this.run = { status: 'error', runId: null, error: compiled.diagnostics.map((d) => d.message).join(' ') })
    const runId = `mem-${++this.runs}`
    const memory = new MemoryStore(), session = wasm.decodeInput(compiled.input as never)
    session.attachStore(memory.sink(), { precision: 'f64' })
    let error: unknown = null, steps = 0
    for (;;) {
      const o = session.advance(256) as { done: boolean; error: unknown; stepsTaken?: number }
      if (o.error) { error = o.error; break }
      if (o.done) break
      if (++steps > 100000) { error = 'too many chunks'; break }
    }
    session.finishStore(error ? 'failed' : 'complete', error ?? undefined)
    const run = await StoreRun.open(memory, runInfoFor(runId, { ...compiled, input: compiled.input }, 'hash'))
    this.res = fromStoreRun(runId, run, withJoistFloors(withAnalysisModel(model).model).model)
    this.ranAt = this.rev
    return (this.run = error ? { status: 'error', runId, error: typeof error === 'string' ? error : JSON.stringify(error) } : { status: 'done', runId, engine: 'browser' })
  }
  runState() { return this.run }
  async waitRun() { return this.run }
  cancelRun() {}
  async confirm(message: string) { this.confirms.push(message); return this.answer }
  async screenshot() { return null }
  show(target: { nodes: number[]; elements: number[] }) { this.ctx = { ...this.ctx, selection: { ...this.ctx.selection, scene: target } } }
}
