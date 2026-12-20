import { isFiberWall } from '@/app/lib/fiberWalls'
import type { ElementEntity, Model, SectionEntity } from '@/app/types/model'
import type { SectionOutline } from '@/app/lib/sections/types'
import { sectionOutline } from '@/app/lib/sections/outline'
import { isShell } from '@/app/lib/commands/tables'

/**
 * What an extruded member looks like: its section outline in local (y, z), and whether that outline is real (a fiber section's shape)
 * or `nominal` (an elastic member's equivalent rectangle, from A and its second moments, or a square of the right area for an elastic
 * section or truss, which has no shape of its own). An elastic member deeper or wider than it is long is a stiff arm or link (a huge A and I
 * standing in for rigidity, as in the precast wall's arms) and is drawn as a thin bar instead of its equivalent rectangle. A fiber section with
 * point fibers and no patches gets the box around its fibers, a zero extent widened to make up their total area.
 */
export interface MemberShape { key: string; outline: SectionOutline; nominal: boolean }

const square = (area: number): SectionOutline => {
  const h = Math.sqrt(area) / 2
  return { outer: [{ y: -h, z: -h }, { y: h, z: -h }, { y: h, z: h }, { y: -h, z: h }], holes: [] }
}
const rect = (hy: number, hz: number): SectionOutline => ({ outer: [{ y: -hy, z: -hz }, { y: hy, z: -hz }, { y: hy, z: hz }, { y: -hy, z: hz }], holes: [] })
/** The rectangle with the member's A and second moments (3D: depth along local z from Iy, width along y from Iz; 2D: depth along y from
 * Iz, width A / depth), or a square of its area when they're missing. */
function elasticOutline(args: Record<string, unknown>): SectionOutline | null {
  const a = positive(args.A)
  if (!a) return null
  const iy = positive(args.Iy), iz = positive(args.Iz)
  if (iy && iz) return rect(Math.sqrt(12 * iz / a) / 2, Math.sqrt(12 * iy / a) / 2)
  if (iz && args.Iy === undefined) { const d = Math.sqrt(12 * iz / a); return rect(d / 2, a / d / 2) }
  return square(a)
}
const shape = (outline: SectionOutline, nominal: boolean): MemberShape => ({ key: `${nominal ? 'n' : 'f'}|${JSON.stringify(outline)}`, outline, nominal })
const positive = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null }

/** A thin bar (side 1/20 of the length) for a stiff arm or link: a huge A and I standing in for rigidity give an equivalent rectangle
 * far larger than the member is long, or larger and implausibly slender (the precast wall's arms: 28 m deep and 23 mm wide on members
 * under 2 m). A real wide member on a short segment (a slab equivalent beam's end zone: a few times wider than long, ~10:1) stays. */
function linkLimit(model: Model, e: ElementEntity, o: SectionOutline): SectionOutline {
  const a = model.nodes.get(e.nodes[0])?.coords, b = model.nodes.get(e.nodes[1])?.coords
  if (!a || !b) return o
  const len = Math.hypot(...a.map((v, i) => (b[i] ?? 0) - v))
  const wy = 2 * Math.max(...o.outer.map((p) => Math.abs(p.y))), wz = 2 * Math.max(...o.outer.map((p) => Math.abs(p.z)))
  const size = Math.max(wy, wz), aspect = size / Math.max(Math.min(wy, wz), 1e-300)
  return len > 0 && (size > 20 * len || (size > len && aspect > 50)) ? rect(len / 40, len / 40) : o
}

/** The box around a section's point fibers (2D wall panels built fiber by fiber), or null when it has none. */
function fiberBox(sec: SectionEntity): SectionOutline | null {
  const f = sec.children.filter((c) => c.kind === 'fiber').map((c) => ({ y: Number(c.args.yloc) || 0, z: Number(c.args.zloc) || 0, a: positive(c.args.A) ?? 0 }))
  const area = f.reduce((s, x) => s + x.a, 0)
  if (!f.length || !(area > 0)) return null
  const y0 = Math.min(...f.map((x) => x.y)), y1 = Math.max(...f.map((x) => x.y)), z0 = Math.min(...f.map((x) => x.z)), z1 = Math.max(...f.map((x) => x.z))
  const dy = y1 - y0, dz = z1 - z0, tiny = 1e-9 * Math.max(dy, dz, Math.sqrt(area))
  const hy = dy > tiny ? dy / 2 : dz > tiny ? area / dz / 2 : Math.sqrt(area) / 2
  const hz = dz > tiny ? dz / 2 : area / (2 * hy) / 2
  return { outer: [{ y: (y0 + y1) / 2 - hy, z: (z0 + z1) / 2 - hz }, { y: (y0 + y1) / 2 + hy, z: (z0 + z1) / 2 - hz }, { y: (y0 + y1) / 2 + hy, z: (z0 + z1) / 2 + hz }, { y: (y0 + y1) / 2 - hy, z: (z0 + z1) / 2 + hz }], holes: [] }
}

/** The section a beam-column integrates (through its beam integration), if any. */
export function memberSection(model: Model, e: ElementEntity): SectionEntity | undefined {
  if (e.eleType !== 'DispBeamColumn' && e.eleType !== 'ForceBeamColumn') return undefined
  const integ = model.beamIntegrations.get(Number(e.args.integrationTag))
  return integ ? model.sections.get(Number(integ.args.secTag)) : undefined
}

/** The shape to sweep along a two-node member, or null when it has none to draw (springs, shells, unknown sections). */
export function memberShape(model: Model, e: ElementEntity): MemberShape | null {
  if (e.nodes.length !== 2 || isShell(e.eleType) || /^zeroLength/.test(e.eleType)) return null
  if (e.eleType === 'ElasticBeamColumn' || e.eleType === 'ElasticTimoshenkoBeamColumn') { const o = elasticOutline(e.args); return o ? shape(linkLimit(model, e, o), true) : null }
  if (e.eleType === 'Truss') { const a = positive(e.args.A); return a ? shape(square(a), true) : null }
  const sec = memberSection(model, e)
  if (!sec) return null
  if (sec.secType === 'Elastic') { const a = positive(sec.args.a ?? sec.args.A); return a ? shape(square(a), true) : null }
  const outline = sectionOutline(sec)
  if (outline.outer.length >= 3) return shape(outline, false)
  const box = fiberBox(sec)
  return box ? shape(box, true) : null
}

/** A shell's thickness from its `ElasticMembranePlateSection`, or null. */
export function shellThickness(model: Model, e: ElementEntity): number | null {
  if (isFiberWall(e.eleType)) return fiberWallThickness(model, e)
  if (!isShell(e.eleType) && e.eleType !== 'area') return null
  return positive(model.sections.get(Number(e.args.secTag))?.args.h)
}

/** A fiber wall's thickness: its section's fibers tile the panel's width (concrete and steel), so their total area over the mean of the
 * bottom and top edges; else its out-of-plane bending thickness `tb`. */
export function fiberWallThickness(model: Model, e: ElementEntity): number | null {
  const xyz = e.nodes.slice(0, 4).map((n) => model.nodes.get(n)?.coords)
  const fibers = (model.sections.get(Number(e.args.secTag))?.children ?? []).filter((c) => c.kind === 'fiber')
  const area = fibers.reduce((s, c) => s + (Number(c.args.A) || 0), 0)
  if (xyz.every(Boolean) && area > 0) {
    const d = (a: number[], b: number[]) => Math.hypot(...a.map((x, k) => x - (b[k] ?? 0)))
    const width = 0.5 * (d(xyz[1]!, xyz[0]!) + d(xyz[2]!, xyz[3]!))
    if (width > 0) return area / width
  }
  return positive(e.args.tb)
}
