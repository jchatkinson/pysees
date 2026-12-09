import type { FiberSectionItem, MaterialEntity, Model } from '@/app/types/model'
import { emptyModel } from '@/app/types/model'
import { emptyAnalysisHistory } from '@/app/types/analysisCommands'
import type * as W from '@/app/types/carapaceInputV1'
import { compileInputV1 } from '@/app/lib/carapace/compileInputV1'
import { loadCarapaceWasm } from '@/app/lib/carapace/wasm'
import { sectionFibers } from '@/app/lib/sections/fibers'

type Wasm = Awaited<ReturnType<typeof loadCarapaceWasm>>

/** `moment`: the protocol is curvature, with `axial` held on the section; `axial`: the protocol is axial strain, with no moment. */
export type SectionPreviewMode = 'moment' | 'axial'

export interface SectionPreviewRequest {
  mode: SectionPreviewMode
  /** Bending axis: `z` (Mz, strain −y·κ) or, for a 3D section, `y` (My, strain z·κ). */
  axis: 'z' | 'y'
  /** Axial force held during a moment–curvature run (tension positive). */
  axial: number
  /** Curvature (moment mode) or axial strain (axial mode) targets. */
  protocol: number[]
}

/** The section's state at one protocol target: axial strain at the centroid, curvature, axial force and moment. */
export interface SectionPreviewPoint { eps: number; kappa: number; n: number; m: number }

export interface SectionPreviewResult {
  points: SectionPreviewPoint[]
  /** Why the run stopped early (points holds what was reached). */
  error: string | null
  /** Where it stopped: applying the held axial load (`reached`: the axial force carried at the last converged step), or on the way to
   * protocol target `index` (`target`), after `last`, the last converged state. */
  failure?: { phase: 'axial'; load: number; reached: number } | { phase: 'protocol'; index: number; target: number; last: SectionPreviewPoint }
  /** Notes about the section (items left out of the fibers). */
  warnings: string[]
}

const GRAVITY_STEPS = 10

/** Every material `roots` refer to, with the ones they wrap (Parallel, Series, MinMax). */
function materialClosure(roots: Iterable<number>, materials: ReadonlyMap<number, MaterialEntity>): Map<number, MaterialEntity> {
  const out = new Map<number, MaterialEntity>()
  const stack = [...roots]
  while (stack.length) {
    const tag = stack.pop()!
    const mat = materials.get(tag)
    if (!mat || out.has(tag)) continue
    out.set(tag, mat)
    const refs = mat.args.matTags
    if (Array.isArray(refs)) for (const r of refs) stack.push(Number(r))
    if (mat.args.otherTag !== undefined && mat.args.otherTag !== '') stack.push(Number(mat.args.otherTag))
  }
  return out
}

/** The probe: two coincident 2D nodes joined by a zeroLengthSection with the section's fibers. Node 1 is fixed; node 2 moves along x
 * (axial strain) and rotates about z (curvature), held in y. Bending about y uses the section turned a quarter turn (y' = −z), which
 * gives the same strain at every fiber. */
function probeModel(children: readonly FiberSectionItem[], materials: ReadonlyMap<number, MaterialEntity>, axis: 'z' | 'y') {
  const { fibers, skipped } = sectionFibers(children)
  const model: Model = emptyModel()
  model.config = { ndm: 2, ndf: 3 }
  model.nodes.set(1, { id: 1, coords: [0, 0] })
  model.nodes.set(2, { id: 2, coords: [0, 0] })
  model.fixes.set(1, { nodeId: 1, dofs: [1, 2, 3] })
  model.fixes.set(2, { nodeId: 2, dofs: [2] })
  model.materials = materialClosure(fibers.map((f) => f.matTag), materials)
  model.sections.set(1, {
    id: 1, secType: 'Fiber', args: { secTag: 1, type: 'Fiber' },
    children: fibers.map((f) => ({ kind: 'fiber', subType: 'fiber', args: { yloc: axis === 'y' ? -f.z : f.y, zloc: 0, A: f.area, matTag: f.matTag } })),
  })
  model.elements.set(1, { id: 1, eleType: 'zeroLengthSection', nodes: [1, 2], args: { secTag: 1 } })
  return { model, fiberCount: fibers.length, skipped }
}

/** Groups consecutive equal increments of `targets` (from 0) into legs; a zero increment is a leg of no steps. */
function legs(targets: number[]): { increment: number; steps: number }[] {
  const out: { increment: number; steps: number }[] = []
  const scale = Math.max(1e-300, ...targets.map(Math.abs))
  let prev = 0
  for (const t of targets) {
    const d = t - prev
    prev = t
    const last = out[out.length - 1]
    if (Math.abs(d) <= 1e-12 * scale) out.push({ increment: 0, steps: 0 })
    else if (last && last.steps > 0 && Math.abs(last.increment - d) <= 1e-9 * Math.abs(d)) last.steps++
    else out.push({ increment: d, steps: 1 })
  }
  return out
}

function describeAnalysisError(error: unknown): string {
  const e = error as { kind?: string; step?: number } | undefined
  switch (e?.kind) {
    case 'failedToConverge': return 'The section failed to converge (it may have lost its capacity).'
    case 'singularSystem': return 'The section has no stiffness (for example concrete alone in tension).'
    case 'zeroLoadSensitivity': return 'The section has no stiffness.'
    default: return `Analysis stopped: ${e?.kind ?? String(error)}`
  }
}

/** Runs a fiber section through a curvature (or axial strain) protocol in Carapace, the section's material history carried from one
 * target to the next, and returns its response at every target. A failed step ends the run with the points reached so far. */
export async function runSectionPreview(children: readonly FiberSectionItem[], materials: ReadonlyMap<number, MaterialEntity>, request: SectionPreviewRequest, { isCancelled = () => false, wasm }: { isCancelled?: () => boolean; wasm?: Wasm } = {}): Promise<SectionPreviewResult> {
  const { model, fiberCount, skipped } = probeModel(children, materials, request.axis)
  const warnings = skipped.length ? [`Left out (not supported here): ${[...new Set(skipped)].join(', ')}.`] : []
  if (!fiberCount) throw new Error('The section has no fibers.')
  const missing = [...new Set((model.sections.get(1)!.children).map((c) => Number(c.args.matTag)).filter((t) => !model.materials.has(t)))]
  if (missing.length) throw new Error(`Assign a defined material to every fiber (missing ${missing.map((t) => Number.isFinite(t) ? `#${t}` : 'none').join(', ')}).`)

  const compiled = compileInputV1(model, emptyAnalysisHistory())
  const failure = compiled.diagnostics.find((d) => d.severity === 'error')
  if (failure || !compiled.input) throw new Error(failure?.message ?? 'The section could not be compiled.')
  for (const d of compiled.diagnostics) if (d.severity === 'warning' && !/records no node displacements/.test(d.message)) warnings.push(d.message)

  // Node indices: 0 is node 1 (fixed), 1 is node 2. DOFs 0 = ux (axial), 2 = rz (curvature).
  const controlled = request.mode === 'moment' ? 2 : 0
  const holdAxial = request.mode === 'moment' && request.axial !== 0 && Number.isFinite(request.axial)
  const stages: W.StageSpec[] = []
  const nodalLoads: W.NodalLoadTable = { pattern: [], node: [], dof: [], value: [], stage: [] }
  const algorithm: W.AlgorithmSpec = { kind: 'newton' }
  // Displacement increments are curvatures or strains; converge to a small fraction of the protocol's largest.
  const convergence: W.ConvergenceSpec = { kind: 'normDispIncr', tol: 1e-9 * Math.max(1e-12, ...request.protocol.map(Math.abs)), maxIter: 50 }
  if (holdAxial) {
    stages.push({ kind: 'static', id: 'axial', steps: GRAVITY_STEPS, integrator: { kind: 'loadControl', increment: 1 / GRAVITY_STEPS }, algorithm, convergence, holdPatternsAfter: [0] })
    nodalLoads.pattern.push(0); nodalLoads.node.push(1); nodalLoads.dof.push(0); nodalLoads.value.push(request.axial); nodalLoads.stage.push(0)
  }
  const plan = legs(request.protocol)
  const firstLeg = stages.length
  plan.forEach((leg, i) => {
    if (leg.steps) stages.push({ kind: 'static', id: `leg${i}`, steps: leg.steps, integrator: { kind: 'displacementControl', node: 1, dof: controlled, increment: leg.increment }, algorithm, convergence, holdPatternsAfter: [] })
  })
  if (stages.length === firstLeg) return { points: request.protocol.map(() => ({ eps: 0, kappa: 0, n: 0, m: 0 })), error: null, warnings }
  // The reference load the displacement control scales, registered with the first leg.
  nodalLoads.pattern.push(1); nodalLoads.node.push(1); nodalLoads.dof.push(controlled); nodalLoads.value.push(1); nodalLoads.stage.push(firstLeg)

  const recorders: W.RecorderSpecWire[] = [
    { response: 'nodeDisp', node: 1, dof: 0 }, { response: 'nodeDisp', node: 1, dof: 2 },
    { response: 'reaction', node: 0, dof: 0 }, { response: 'reaction', node: 0, dof: 2 },
  ]
  const input: W.CarapaceInputV1 = {
    ...compiled.input,
    header: { ...compiled.input.header, recordInitial: false },
    loadPatterns: { series: [{ kind: 'linear', slope: 1 }, { kind: 'linear', slope: 1 }], scaleFactor: [1, 1] },
    nodalLoads,
    sequence: { stages, recorders },
  }

  const mod = wasm ?? await loadCarapaceWasm()
  const session = mod.decodeInput(input as never)
  const samples: number[][] = recorders.map(() => [])
  let error: string | null = null
  try {
    let sliceStart = performance.now()
    for (;;) {
      if (isCancelled()) break
      const outcome = session.advance(50)
      const rs = outcome.recorderSamples
      for (let j = 0; j < rs.recorderIndex.length; j++) {
        const values = rs.values.subarray(rs.offsets[j], rs.offsets[j + 1])
        for (const v of values) samples[rs.recorderIndex[j]].push(v)
      }
      if (outcome.error) { error = describeAnalysisError(outcome.error); break }
      if (outcome.done) break
      if (performance.now() - sliceStart >= 50) { await new Promise<void>((r) => setTimeout(r, 0)); sliceStart = performance.now() }
    }
  } finally {
    session.free()
  }

  // The section resultant is the force node 2 applies to node 1's support, so the reaction with its sign turned.
  const [ux, rz, rx, rm] = samples
  const at = (k: number): SectionPreviewPoint => ({ eps: ux[k], kappa: rz[k], n: -rx[k], m: -rm[k] })
  const gravity = holdAxial ? GRAVITY_STEPS : 0
  if (ux.length < gravity) {
    if (!error) return { points: [], error: null, warnings }
    return { points: [], error: `Could not apply the axial load: ${error}`, warnings, failure: { phase: 'axial', load: request.axial, reached: ux.length ? -rx[ux.length - 1] : 0 } }
  }
  let state: SectionPreviewPoint = gravity ? at(gravity - 1) : { eps: 0, kappa: 0, n: 0, m: 0 }
  let k = gravity
  const points: SectionPreviewPoint[] = []
  for (const leg of plan) {
    if (leg.steps === 0) { points.push(state); continue }
    let stop = false
    for (let s = 0; s < leg.steps; s++) {
      if (k >= ux.length) { stop = true; break }
      state = at(k++)
      points.push(state)
    }
    if (stop) break
  }
  if (!error || points.length >= request.protocol.length) return { points, error, warnings }
  return { points, error, warnings, failure: { phase: 'protocol', index: points.length, target: request.protocol[points.length], last: points[points.length - 1] ?? state } }
}
