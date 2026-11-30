import type { ElementEntity, MaterialEntity, Model } from '@/app/types/model'
import { isShell } from '@/app/lib/commands/tables'
import { isArea, cross, len, newell, scale, sub, unit, v3, type V3 } from '@/app/lib/areas'
import { meshOwner } from '@/app/lib/autoMesh'

/**
 * Winkler soil springs, assigned to areas, shells and members as a modulus (`args.soil`) and made at compile time (never stored):
 * each node of the analysis mesh gets a `zeroLength` to a fixed ground node at its place, of stiffness k × its tributary measure,
 * summed over every element around it with the same spring (∫Nᵢ dA for a shell: A/3 at a triangle's corners, the bilinear quad's
 * shape functions by 2 × 2 Gauss otherwise, which is A/4 on a parallelogram; L/2 at each end of a member). It acts along the shell's
 * normal or a global axis; a compression-only spring (`ENT`) resists only the structure moving into the soil, which lies behind the
 * shell's back face (−z) for `normal`, or on the negative side of the axis.
 */
export interface SoilSpring {
  /** Subgrade modulus (force / length³) on an area or shell; force / length² on a member. */
  k: number
  behavior: 'linear' | 'compression'
  /** `normal` (shells and areas): along the shell's local z. A global axis otherwise (default: z in 3D, y in 2D). */
  dir?: 'normal' | 'x' | 'y' | 'z'
  /** For `normal`: the soil lies behind the back face (default) or in front of the front face. */
  front?: boolean
}

export const soilOf = (e: Pick<ElementEntity, 'args'>): SoilSpring | null => {
  const s = e.args.soil as SoilSpring | undefined
  return s && Number(s.k) > 0 ? s : null
}
const isMember = (e: ElementEntity) => e.nodes.length === 2 && (/BeamColumn$/i.test(e.eleType) || /^truss$/i.test(e.eleType))
/** Whether an element can take soil springs (an area, a shell or a member). */
export const takesSoil = (e: ElementEntity) => isArea(e.eleType) || isShell(e.eleType) || isMember(e)

/** Each corner's share of a 3- or 4-node shell's area: ∫Nᵢ dA. */
export function tributaryAreas(pts: V3[]): number[] {
  if (pts.length === 3) { const a = len(newell(pts)) / 2; return [a / 3, a / 3, a / 3] }
  const out = [0, 0, 0, 0], g = 1 / Math.sqrt(3)
  for (const xi of [-g, g]) for (const eta of [-g, g]) {
    const N = [(1 - xi) * (1 - eta), (1 + xi) * (1 - eta), (1 + xi) * (1 + eta), (1 - xi) * (1 + eta)].map((v) => v / 4)
    const dXi = [-(1 - eta), 1 - eta, 1 + eta, -(1 + eta)].map((v) => v / 4), dEta = [-(1 - xi), -(1 + xi), 1 + xi, 1 - xi].map((v) => v / 4)
    const a: V3 = [0, 0, 0], b: V3 = [0, 0, 0]
    pts.forEach((p, i) => { for (let k = 0; k < 3; k++) { a[k] += dXi[i] * p[k]; b[k] += dEta[i] * p[k] } })
    const J = len(cross(a, b))
    N.forEach((n, i) => { out[i] += n * J })
  }
  return out
}

export interface SoilSprings { model: Model; problems: { severity: 'error' | 'warning'; message: string }[]; springs: number }
const cache = new WeakMap<Model, SoilSprings>()

/** `model` (an analysis model: areas already meshed) with its soil springs: ground nodes, fixes, materials and zero-length springs. */
export function withSoilSprings(model: Model): SoilSprings {
  const hit = cache.get(model)
  if (hit) return hit
  const out = build(model)
  cache.set(model, out)
  return out
}

function build(model: Model): SoilSprings {
  const sprung = [...model.elements.values()].filter((e) => soilOf(e) && (isShell(e.eleType) || isMember(e))).sort((a, b) => a.id - b.id)
  if (!sprung.length) return { model, problems: [], springs: 0 }
  const ndm = model.config?.ndm ?? 3, ndf = model.config?.ndf ?? 6
  const problems: SoilSprings['problems'] = []
  // Per node, per (behaviour, direction): the summed stiffness and the object it came from (the first).
  // Area and line springs stay apart, so an area spring's force over its tributary area is the bearing pressure there.
  const acc = new Map<string, { node: number; x: V3; behavior: SoilSpring['behavior']; k: number; owner: number; area: number }>()
  const axis = (d: 'x' | 'y' | 'z'): V3 => (d === 'x' ? [1, 0, 0] : d === 'y' ? [0, 1, 0] : [0, 0, 1])
  for (const e of sprung) {
    const s = soilOf(e)!, pts = e.nodes.map((n) => model.nodes.get(n)?.coords)
    if (pts.some((p) => !p)) continue
    const xyz = pts.map((p) => v3(p!))
    let x: V3, w: number[]
    const surface = isShell(e.eleType)
    if (surface) {
      if (ndm !== 3) continue
      const n = unit(newell(xyz))
      x = (s.dir ?? 'normal') === 'normal' ? (s.front ? scale(n, -1) : n) : axis(s.dir as 'x' | 'y' | 'z')
      w = tributaryAreas(xyz)
    } else {
      const dir = s.dir === 'normal' || !s.dir ? (ndm === 3 ? 'z' : 'y') : s.dir
      if (ndm === 2 && dir === 'z') { problems.push({ severity: 'error', message: `Element ${meshOwner(e)}: a soil spring along z needs a 3D model.` }); continue }
      x = axis(dir)
      const L = len(sub(xyz[1], xyz[0]))
      w = [L / 2, L / 2]
    }
    const xk = x.map((v) => (Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(9))))
    e.nodes.forEach((node, i) => {
      const key = `${node}|${surface ? 'area' : 'line'}|${s.behavior}|${xk.join(',')}`
      const a = acc.get(key) ?? { node, x, behavior: s.behavior, k: 0, owner: meshOwner(e), area: 0 }
      a.k += s.k * w[i]
      if (surface) a.area += w[i]
      acc.set(key, a)
    })
  }

  const nodes = new Map(model.nodes), elements = new Map(model.elements), fixes = new Map(model.fixes), materials = new Map(model.materials)
  const nextIds = { ...model.nextIds }
  const matFor = new Map<string, number>()
  const material = (type: 'Elastic' | 'ENT', k: number) => {
    const e = Number(k.toPrecision(12)), key = `${type}|${e}`
    let id = matFor.get(key)
    if (id === undefined) {
      id = nextIds.material++
      const m: MaterialEntity = { id, kind: 'uniaxial', matType: type, args: { matTag: id, matType: type, e }, usage: 'force-deformation' }
      materials.set(id, m)
      matFor.set(key, id)
    }
    return id
  }
  let springs = 0
  for (const a of [...acc.values()].sort((p, q) => p.node - q.node)) {
    if (!(a.k > 0)) continue
    const ground = nextIds.node++
    nodes.set(ground, { id: ground, coords: [...model.nodes.get(a.node)!.coords] })
    fixes.set(ground, { nodeId: ground, dofs: Array.from({ length: ndf }, (_, i) => i + 1) })
    const mat = material(a.behavior === 'compression' ? 'ENT' : 'Elastic', a.k)
    // Deformation is (structure − ground) along x: moving into the soil (against x) is compression. Along a global axis the spring uses
    // that direction (ends swapped for a negative one), else `-orient` with any perpendicular yp.
    const k = a.x.findIndex((v) => Math.abs(Math.abs(v) - 1) < 1e-9)
    // An area spring records what its bearing pressure needs: the ground node's reaction along `axis` over `area` (compression positive).
    const args: Record<string, unknown> = { mat: [mat], dir: [k >= 0 ? k + 1 : 1], springOf: a.owner, ...(a.area > 0 ? { bearing: { node: a.node, ground, area: a.area, axis: a.x } } : {}) }
    let ends = [ground, a.node]
    if (k >= 0 && a.x[k] < 0) ends = [a.node, ground]
    if (k < 0) {
      const yp = unit(Math.abs(a.x[2]) < 0.9 ? cross([0, 0, 1], a.x) : cross(a.x, [1, 0, 0]))
      args.orient = ndm === 3 ? [...a.x, ...yp] : [a.x[0], a.x[1], 0]
    }
    const id = nextIds.element++
    elements.set(id, { id, eleType: 'zeroLength', nodes: ends, args })
    springs++
  }
  return { model: { ...model, nodes, elements, fixes, materials, nextIds }, problems, springs }
}
