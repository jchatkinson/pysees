import type { MassSource, Model } from '@/app/types/model'
import type { MeshProblem } from '@/app/lib/autoMesh'
import { eleLoadKind, shellNodalAreas } from '@/app/lib/shells'
import { memberFrame } from '@/app/lib/memberFrame'
import { flexibleEnds, memberEndsOf } from '@/app/lib/memberEnds'
import { isShell } from '@/app/lib/commands/tables'

type Vec3 = [number, number, number]

/** What a mass source adds: mass per node and per pattern (the weight each pattern's loads give, × its factor, over g). */
export interface MassFromLoads { byNode: Map<number, number>; byPattern: Map<number, number>; total: number; problems: MeshProblem[] }

/**
 * The nodal masses a mass source makes from its patterns' loads (`MassSource`): the downward (−Y in 2D, −Z in 3D) component of each load,
 * × the pattern's factor, over g. Nodal loads go to their node; a member's uniform load (`eleLoad -beamUniform`, its local components
 * turned global by the member's axes) over its deformable length, half to each end; shell pressure by the shell's tributary areas, as
 * the export expands it. Shell self-weight is left out: a shell's density already gives it that mass. Floor and wall loads are not
 * counted (warned). A node whose loads net upward gets no mass (warned).
 */
export function massFromLoads(model: Model, source: MassSource): MassFromLoads {
  const problems: MeshProblem[] = [], byNode = new Map<number, number>(), byPattern = new Map<number, number>()
  const cfg = model.config
  if (!cfg) return { byNode, byPattern, total: 0, problems }
  const ndm = cfg.ndm as 2 | 3, up = ndm - 1
  if (!(source.g > 0) || !Number.isFinite(source.g)) return { byNode, byPattern, total: 0, problems: [{ severity: 'error', message: 'Mass source: g must be a positive number in the model\'s units.' }] }
  const coords = (n: number): Vec3 | null => { const c = model.nodes.get(n)?.coords; return c ? [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0] : null }
  const weights = new Map<number, number>()
  const skipped = new Set<string>()
  for (const { id, factor } of source.patterns) {
    const p = model.patterns.get(id)
    if (!p || p.patternType !== 'Plain') { problems.push({ severity: 'warning', message: `Mass source: pattern ${id} ${p ? 'is not a Plain pattern' : 'does not exist'}; it adds no mass.` }); continue }
    if (!factor) continue
    let patternWeight = 0
    const add = (node: number, w: number) => { weights.set(node, (weights.get(node) ?? 0) + w * factor); patternWeight += w * factor }
    for (const c of p.children) {
      if (c.kind === 'load') {
        const v = Array.isArray(c.args.values) ? Number(c.args.values[up]) || 0 : 0
        if (v) add(Number(c.args.nodeTag), -v)
        continue
      }
      if (c.kind !== 'eleLoad') { if (c.kind === 'floorLoad') skipped.add('floor loads'); continue }
      const kind = eleLoadKind(c.args), tags = Array.isArray(c.args.eleTags) ? c.args.eleTags.map(Number) : []
      if (kind === 'wall') { skipped.add('stud-wall loads'); continue }
      if (kind === 'selfWeight') { skipped.add('shell self-weight (the shells\' density already gives that mass)'); continue }
      for (const t of tags) {
        const e = model.elements.get(t)
        if (!e) continue
        const xyz = e.nodes.map(coords)
        if (xyz.some((x) => !x)) continue
        if (kind === 'beam' && e.nodes.length === 2) {
          const [a, b] = flexibleEnds(xyz[0]!, xyz[1]!, memberEndsOf(e, model.geomTransfs, ndm))
          const f = memberFrame(a, b, ndm, model.geomTransfs.get(Number(e.args.transfTag))?.args.vecxz)
          if (!f) continue
          const w = (Number(c.args.wx) || 0) * f.x[up] + (Number(c.args.wy) || 0) * f.y[up] + (ndm === 3 ? (Number(c.args.wz) || 0) * f.z[up] : 0)
          const half = -w * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2
          if (half) { add(e.nodes[0], half); add(e.nodes[1], half) }
        } else if (kind === 'pressure' && isShell(e.eleType)) {
          const g = shellNodalAreas(xyz as Vec3[])
          if (!g) continue
          const pz = g.normal[up] * (Number(c.args.pressure) || 0)
          e.nodes.forEach((n, i) => { if (pz) add(n, -pz * g.areas[i]) })
        }
      }
    }
    byPattern.set(id, patternWeight / source.g)
  }
  for (const s of skipped) problems.push({ severity: 'warning', message: `Mass source: ${s} add no mass.` })
  const upward: number[] = []
  for (const [n, w] of weights) {
    if (!model.nodes.has(n)) continue
    if (w < -1e-12 * Math.max(1, Math.abs(w))) { upward.push(n); continue }
    if (w > 0) byNode.set(n, w / source.g)
  }
  if (upward.length) problems.push({ severity: 'warning', message: `Mass source: the loads on node${upward.length > 1 ? 's' : ''} ${upward.slice(0, 8).join(', ')}${upward.length > 8 ? '…' : ''} net upward; ${upward.length > 1 ? 'they get' : 'it gets'} no mass.` })
  return { byNode, byPattern, total: [...byNode.values()].reduce((a, b) => a + b, 0), problems }
}

const cache = new WeakMap<Model, { model: Model; problems: MeshProblem[] }>()

/** The model with its mass source's masses added to the nodes' (translational; vertical too unless `lateralOnly`). Cached per model. */
export function withMassSource(model: Model): { model: Model; problems: MeshProblem[] } {
  const source = model.massSource
  if (!source || !source.patterns.length || !model.config) return { model, problems: [] }
  const hit = cache.get(model)
  if (hit) return hit
  const { ndm, ndf } = model.config
  const r = massFromLoads(model, source)
  const masses = new Map(model.masses)
  for (const [n, m] of r.byNode) {
    const cur = masses.get(n)?.values ?? []
    masses.set(n, { nodeId: n, values: Array.from({ length: ndf }, (_, d) => (cur[d] ?? 0) + (d < ndm && !(source.lateralOnly && d === ndm - 1) ? m : 0)) })
  }
  const out = { model: r.byNode.size ? { ...model, masses } : model, problems: r.problems }
  cache.set(model, out)
  return out
}
