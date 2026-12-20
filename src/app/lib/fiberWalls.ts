import type { ElementEntity, MaterialEntity, Model } from '@/app/types/model'

/**
 * Perform-3D style shear-wall panels (`FiberWall`, Carapace-only; Carapace `core::FiberWall`, PySees `docs/perform3d-import-plan.md` §4): four
 * nodes in ring order (`I J L K` in Perform's naming: `I`, `J` the bottom edge, `L` above `J`, `K` above `I`), a Fiber section whose
 * fibers lie across the panel (y from the panel centre toward the second node, z 0), `Gt` (shear modulus × shear thickness), `Et`
 * (horizontal modulus × transverse thickness) and the out-of-plane plate (`tb`, `Eoop`, `tt`, `nu`). `pDelta` adds its leaning-column
 * geometric stiffness.
 */
export const isFiberWall = (eleType: string) => eleType === 'FiberWall'

/** Carapace's node order (Perform's `I J K L`) from the element's ring order. */
export const performOrder = (e: ElementEntity): [number, number, number, number] => [e.nodes[0], e.nodes[1], e.nodes[3], e.nodes[2]]

/** Section tags the walls use: their fibers are placed from the panel centre, never recentred on the section's centroid. */
export const wallSectionTags = (model: Model) => new Set([...model.elements.values()].filter((e) => isFiberWall(e.eleType)).map((e) => Number(e.args.secTag)))

/** A material's initial modulus, where PySees can read it (Elastic, Hysteretic(SM), Steel01/02, Concrete01/02). */
function initialModulus(m: MaterialEntity | undefined): number | undefined {
  if (!m) return undefined
  const a = m.args, pair = (v: unknown) => (Array.isArray(v) && Number(v[1]) ? Number(v[0]) / Number(v[1]) : undefined)
  switch (m.matType) {
    case 'Elastic': return Number(a.e) || undefined
    case 'Hysteretic': return pair(a.n1) ?? pair(a.p1)
    case 'HystereticSM': return pair(a.negEnv) ?? pair(a.posEnv)
    case 'Steel01': case 'Steel02': return Number(a.e0) || undefined
    case 'Concrete01': case 'Concrete02': return Number(a.epsc0) ? Math.abs((2 * Number(a.fpc)) / Number(a.epsc0)) : undefined
    default: return undefined
  }
}

/**
 * A fiber wall as OpenSees' `MVLEM_3D` (Kolozvari et al.), for the script export: OpenSees has no FiberWall. Fibers at one `y` become one
 * macro-fiber: the largest is its concrete, the rest its steel (`rho` the steel's share of the two; MVLEM_3D's axial stiffness is
 * `Ec A (1 − rho) + Es A rho`), widths tiling the panel so the macro-fibers' centres fall on the fibers' `y`. Shear is an elastic spring
 * `G t b / h`; out of plane, MVLEM_3D's plate uses the concrete's modulus, so `-ThickMod` matches Perform's bending `E t³`. Approximate
 * (MVLEM_3D's rotation centre, no P-delta, no separate torsion thickness): `warnings` say what differs. `tag` numbers the materials it adds.
 */
export function mvlemCalls(model: Model, e: ElementEntity, tag: () => number): { calls: { fn: string; args: (string | number)[] }[]; warnings: string[] } {
  const warnings: string[] = []
  const section = model.sections.get(Number(e.args.secTag))
  const xyz = e.nodes.map((n) => model.nodes.get(n)?.coords ?? [0, 0, 0])
  const dist = (a: number[], b: number[]) => Math.hypot(...a.map((x, k) => x - (b[k] ?? 0)))
  const b = dist(xyz[1], xyz[0]), h = 0.5 * (dist(xyz[3], xyz[0]) + dist(xyz[2], xyz[1]))
  const groups = new Map<number, { y: number; parts: { a: number; mat: number }[] }>()
  for (const c of section?.children ?? []) {
    if (c.kind !== 'fiber') continue
    const y = Number(c.args.yloc) || 0, key = Math.round(y * 1e9)
    const g = groups.get(key) ?? { y, parts: [] }
    g.parts.push({ a: Number(c.args.A) || 0, mat: Number(c.args.matTag) })
    groups.set(key, g)
  }
  const fibers = [...groups.values()].sort((p, q) => p.y - q.y).map(({ y, parts }) => {
    const sorted = [...parts].sort((p, q) => q.a - p.a), concrete = sorted[0], steel = sorted.slice(1)
    const as = steel.reduce((s, p) => s + p.a, 0)
    return { y, area: concrete.a + as, rho: as / (concrete.a + as), concrete: concrete.mat, steel: steel[0]?.mat ?? concrete.mat }
  })
  if (!fibers.length) return { calls: [], warnings: [`fiber wall ${e.id}: its section has no fibers; not written.`] }
  // Widths that tile the panel with each macro-fiber centred on its fibers; else cells between midpoints.
  let edge = -b / 2
  let widths = fibers.map((f) => { const w = 2 * (f.y - edge); edge += w; return w })
  if (widths.some((w) => !(w > 0)) || Math.abs(edge - b / 2) > 1e-6 * b) {
    const cuts = [-b / 2, ...fibers.slice(1).map((f, k) => 0.5 * (f.y + fibers[k].y)), b / 2]
    widths = fibers.map((_, k) => cuts[k + 1] - cuts[k])
    warnings.push(`fiber wall ${e.id}: its fibers do not tile the panel, so MVLEM_3D's macro-fibers (side by side) are not centred on them.`)
  }
  const thick = fibers.map((f, k) => f.area / widths[k])
  const tMean = thick.reduce((s, t, k) => s + t * widths[k], 0) / b
  const ec = initialModulus(model.materials.get(fibers[0].concrete))
  const tb = Number(e.args.tb), eoop = Number(e.args.Eoop)
  const thickMod = ec ? Math.cbrt((eoop * tb ** 3) / (ec * tMean ** 3)) : tb / tMean
  if (!ec) warnings.push(`fiber wall ${e.id}: the concrete's modulus is unknown, so the out-of-plane stiffness uses it rather than ${eoop}.`)
  if (Number(e.args.tt) !== tb) warnings.push(`fiber wall ${e.id}: MVLEM_3D has one out-of-plane thickness; the torsion thickness is not separate.`)
  if (e.args.pDelta === true) warnings.push(`fiber wall ${e.id}: MVLEM_3D has no P-delta.`)
  const shear = tag()
  const r = (x: number) => Number(x.toPrecision(10))
  return {
    calls: [
      { fn: 'uniaxialMaterial', args: ['Elastic', shear, r((Number(e.args.Gt) * b) / h)] },
      { fn: 'element', args: ['MVLEM_3D', e.id, ...e.nodes, fibers.length, '-thick', ...thick.map(r), '-width', ...widths.map(r), '-rho', ...fibers.map((f) => r(f.rho)), '-matConcrete', ...fibers.map((f) => f.concrete), '-matSteel', ...fibers.map((f) => f.steel), '-matShear', shear, '-Poisson', Number(e.args.nu) || 0, '-ThickMod', r(thickMod)] },
    ],
    warnings,
  }
}
