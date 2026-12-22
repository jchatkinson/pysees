/**
 * Maps a parsed `.e2k` (`parse.ts`) onto a PySees project: model (area objects, members, supports, masses, loads, mass source), levels,
 * gridlines, analysis blocks and load combinations. What PySees cannot represent is approximated with a warning or skipped with a
 * diagnostic. Mapping and assumptions: `docs/etabs-import-plan.md`.
 */
import type { ImportDiagnostic } from '@/app/lib/scriptImport/types'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import type { ElementEntity, MassSource, Model, PatternEntity } from '@/app/types/model'
import { emptyModel } from '@/app/types/model'
import type { ComboSet, LoadType } from '@/app/types/combos'
import type { BaseUnits, ForceUnit, LengthUnit } from '@/app/lib/units/units'
import type { AiscSection } from '@/app/lib/sections/aisc'
import type { AreaArgs, EdgeSupport } from '@/app/lib/areas'
import type { ShellModifiers } from '@/app/lib/shellModifiers'
import { assignDiaphragms } from '@/app/lib/editor/edit'
import { tributaryLineLoads, type SupportSegment } from '@/app/lib/etabs/tributary'
import type { E2kAssign, E2kFrameSection, E2kModel } from '@/app/lib/etabs/parse'

export interface E2kBuild {
  model: Model
  levels: LevelEntity[]
  gridlines: GridlineEntity[]
  analysisCommands: AnalysisCommand[]
  comboSet: ComboSet
  units?: BaseUnits
  diagnostics: ImportDiagnostic[]
}
export interface E2kBuildOptions {
  /** The AISC shape table (`public/sections.v16.json`), for library sections such as `W14X22`. */
  aisc?: AiscSection[]
}

type V3 = [number, number, number]
type V2 = [number, number]

/** What is left of a stiffness ETABS leaves out (a membrane's out of plane, a member's torsion past a release), so no DOF is without any. */
const RESIDUAL = 1e-6

const FORCES: Record<string, ForceUnit> = { LB: 'lbf', LBF: 'lbf', KIP: 'kip', KIPS: 'kip', N: 'N', KN: 'kN', MN: 'MN' }
const LENGTHS: Record<string, LengthUnit> = { IN: 'in', INCH: 'in', FT: 'ft', FEET: 'ft', M: 'm', MM: 'mm', CM: 'cm' }
/** Standard gravity and one inch in each length unit. */
const G_SI = 9.80665
const PER_M: Record<LengthUnit, number> = { m: 1, mm: 1000, cm: 100, in: 1 / 0.0254, ft: 1 / 0.3048 }
const DOFS: Record<string, number> = { UX: 1, UY: 2, UZ: 3, RX: 4, RY: 5, RZ: 6 }
/** ETABS pattern types → PySees load types for generated combinations. */
const LOAD_TYPES: Record<string, LoadType> = { dead: 'D', 'super dead': 'D', live: 'L', 'reducible live': 'L', 'roof live': 'L', snow: 'S', wind: 'W', seismic: 'E', 'seismic (drift)': 'E' }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const addv = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: V3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: V3): V3 => scale(a, 1 / (len(a) || 1))
const round = (x: number) => (Math.abs(x) < 1e-12 ? 0 : Number(x.toPrecision(12)))

/**
 * ETABS frame local axes (**verify**): 1 from i to j; a vertical member's 2 is +X, any other member's 2 is the upward direction square
 * to 1; 3 = 1 × 2; `ANG` turns 2 and 3 about 1. Axis 2 is OpenSees' local y, so `vecxz` is axis 3.
 */
export function frameAxes(i: V3, j: V3, angDeg = 0) {
  const e1 = unit(sub(j, i))
  const vertical = Math.hypot(e1[0], e1[1]) < 1e-3
  let e2: V3 = vertical ? [1, 0, 0] : unit(sub([0, 0, 1], scale(e1, e1[2])))
  let e3 = cross(e1, e2)
  if (angDeg) {
    const r = (angDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r)
    ;[e2, e3] = [addv(scale(e2, c), scale(e3, s)), addv(scale(e3, c), scale(e2, -s))]
  }
  return { e1, e2, e3 }
}

/** Collects diagnostics, folding repeats of one message into a count with its first line. */
class Notes {
  private seen = new Map<string, ImportDiagnostic & { count: number }>()
  add(severity: ImportDiagnostic['severity'], message: string, line?: number) {
    const d = this.seen.get(message)
    if (d) d.count++
    else this.seen.set(message, { severity, message, line, count: 1 })
  }
  list(): ImportDiagnostic[] {
    return [...this.seen.values()].map(({ count, ...d }) => (count > 1 ? { ...d, message: `${d.message} (${count} times)` } : d))
  }
}

interface FrameProps { A: number; I22: number; I33: number; J: number; AS2: number; AS3: number; D: number; B: number; material: string }

export function buildE2k(m: E2kModel, opts: E2kBuildOptions = {}): E2kBuild {
  const notes = new Notes()
  for (const d of m.diagnostics) notes.add(d.severity, d.message, d.line)
  const force = FORCES[m.units.force.toUpperCase()], length = LENGTHS[m.units.length.toUpperCase()]
  const units: BaseUnits | undefined = force && length ? { force, length, time: 's' } : undefined
  if (!units) notes.add('warning', `Units "${m.units.force}, ${m.units.length}" are not recognised; the model is imported unitless and g is taken as 9.80665.`)
  const g = length ? G_SI * PER_M[length] : G_SI
  const inch = length ? 0.0254 * PER_M[length] : 1
  const model: Model = { ...emptyModel(), config: { ndm: 3, ndf: 6, ...(units ? { units } : {}) } }
  const ids = { node: 0, material: 0, section: 0, transf: 0, element: 0, ts: 0, pattern: 0, constraint: 0 }

  // ---- stories and levels ------------------------------------------------------------------------------------------------------------
  // Stories run from the top; each tower (or the one building) ends with its base (`ELEV`). A story's elevation is its base's plus the
  // heights of the stories up to it; `below` counts in an object step down its tower's stack. A multi-tower file's assigns name a story
  // `T1-L06` (tower, story).
  const stacks = new Map<string, string[]>()
  const elev = new Map<string, number>()
  const where = new Map<string, { tower: string; index: number }>()
  {
    const byTower = new Map<string, typeof m.stories>()
    for (const s of m.stories) { const t = s.tower ?? ''; const l = byTower.get(t) ?? []; l.push(s); byTower.set(t, l) }
    for (const [tower, list] of byTower) {
      const up = [...list].reverse()
      let z = up[0]?.elev ?? 0
      if (up[0] && up[0].elev === undefined) notes.add('warning', `The lowest story of ${tower ? `tower "${tower}"` : 'the model'} has no elevation; it is taken as 0.`, up[0].line)
      const key = (s: { name: string }) => (byTower.size > 1 && tower ? `${tower}-${s.name}` : s.name)
      up.forEach((s, i) => { if (i > 0) z += s.height ?? 0; elev.set(key(s), z); where.set(key(s), { tower, index: i }) })
      stacks.set(tower, up.map(key))
    }
    if (byTower.size > 1) notes.add('info', `${byTower.size} towers: their stories are merged into one set of levels by elevation.`)
  }
  const storyBelow = (story: string, n: number): string | undefined => {
    const w = where.get(story)
    if (!w) return undefined
    const own = stacks.get(w.tower)?.[w.index - n]
    if (own !== undefined || stacks.size < 2) return own
    // Past its own tower's base (a tower standing on another): step down the stories of every tower, by elevation (**verify**).
    const all = [...elev].sort((a, b) => a[1] - b[1]).filter((x, i, l) => i === 0 || Math.abs(x[1] - l[i - 1][1]) > 1e-6)
    const i = all.findIndex(([, z]) => Math.abs(z - elev.get(story)!) < 1e-6)
    if (i - n >= 0) notes.add('warning', 'Objects reaching below their own tower\'s base continue down the other towers\' stories by elevation (verify).')
    return i - n >= 0 ? all[i - n][0] : undefined
  }
  const levels: LevelEntity[] = []
  {
    const zs = [...new Set([...elev.values()].map(round))].sort((a, b) => a - b)
    let prev = 0
    zs.forEach((z, i) => {
      const names = [...elev].filter(([, e]) => round(e) === z).map(([n]) => n)
      levels.push({ id: i + 1, label: [...new Set(names)].join(' / '), height: round(i === 0 ? z : z - prev) })
      prev = z
    })
  }

  // ---- nodes -------------------------------------------------------------------------------------------------------------------------
  const tol = Math.max(m.mergeTol || 0, 1e-6)
  const nodeAt = new Map<string, number>()
  const keyOf = (p: V3) => p.map((c) => Math.round(c / tol)).join(',')
  const node = (p: V3): number => {
    const k = keyOf(p)
    let id = nodeAt.get(k)
    if (id === undefined) { id = ++ids.node; nodeAt.set(k, id); model.nodes.set(id, { id, coords: p.map(round) }) }
    return id
  }
  /** A plan point at a story (n stories below the one named), or null when either is unknown. */
  const pointAt = (name: string, story: string, n = 0, line?: number): V3 | null => {
    const p = m.points.get(name), s = n ? storyBelow(story, n) : story, z = s !== undefined ? elev.get(s) : undefined
    if (!p) { notes.add('error', `Point "${name}" is not defined; objects using it are skipped.`, line); return null }
    if (z === undefined) { notes.add('error', `Story "${story}"${n ? ` (${n} below)` : ''} is not defined; objects on it are skipped.`, line); return null }
    if (p.dz) notes.add('warning', 'Points with a vertical offset below their story (POINT x y dz) are placed dz below the story (verify).')
    return [p.x, p.y, z - p.dz]
  }

  // ---- materials -------------------------------------------------------------------------------------------------------------------
  const materialOf = (name: string | undefined, line?: number) => {
    const mat = name ? m.materials.get(name) : undefined
    if (!mat) { notes.add('error', `Material "${name ?? '(none)'}" is not defined; what uses it is skipped.`, line); return null }
    if (!(mat.e! > 0)) { notes.add('error', `Material "${mat.name}" has no elastic modulus E; what uses it is skipped.`, mat.line); return null }
    const nu = mat.u ?? 0.2
    if (mat.u === undefined) notes.add('warning', `Material "${mat.name}" has no Poisson's ratio; 0.2 is used.`, mat.line)
    return { E: mat.e!, nu, G: mat.e! / (2 * (1 + nu)), w: mat.w, rho: mat.w / g }
  }

  // ---- frame sections ----------------------------------------------------------------------------------------------------------------
  const aisc = new Map<string, AiscSection>()
  for (const s of opts.aisc ?? []) { aisc.set(s.AISC_Manual_Label.toUpperCase(), s); aisc.set(s.Name.toUpperCase(), s) }
  const frameCache = new Map<string, FrameProps | null>()
  const frameProps = (name: string, line?: number): FrameProps | null => {
    if (frameCache.has(name)) return frameCache.get(name)!
    let s: E2kFrameSection | undefined = m.frameSections.get(name)
    if (s?.shape === 'Auto Select') {
      const start = m.autoSections.get(name)
      notes.add('warning', `Auto-select section "${name}" is imported as its start section${start ? ` "${start}"` : ''}.`, s.line)
      s = start ? m.frameSections.get(start) : undefined
    }
    const props = s ? sectionProps(s) : null
    if (!s) notes.add('error', `Frame section "${name}" is not defined; members using it are skipped.`, line)
    frameCache.set(name, props)
    return props
  }
  function sectionProps(s: E2kFrameSection): FrameProps | null {
    const d = s.dims, material = s.material ?? ''
    const shape = s.shape
    const rect = (D: number, B: number): FrameProps => {
      const a = Math.max(D, B), b = Math.min(D, B)
      const J = a * b ** 3 * (1 / 3 - 0.21 * (b / a) * (1 - b ** 4 / (12 * a ** 4)))
      return { A: D * B, I33: (B * D ** 3) / 12, I22: (D * B ** 3) / 12, J, AS2: (5 / 6) * D * B, AS3: (5 / 6) * D * B, D, B, material }
    }
    const circle = (D: number): FrameProps => { const I = (Math.PI * D ** 4) / 64; return { A: (Math.PI * D * D) / 4, I33: I, I22: I, J: 2 * I, AS2: 0.9 * (Math.PI * D * D) / 4, AS3: 0.9 * (Math.PI * D * D) / 4, D, B: D, material } }
    let p: FrameProps | null = null
    if (/^(Concrete )?Rectangular$/i.test(shape) || shape === 'Concrete Rectangular' || shape === 'Rectangular') { if (d.D > 0 && d.B > 0) p = rect(d.D, d.B) }
    else if (/Circle$/i.test(shape)) { if (d.D > 0) p = circle(d.D) }
    else if (shape === 'Steel I/Wide Flange' || shape === 'I/Wide Flange') {
      const D = d.D, bt = d.B, tf = d.TF, tw = d.TW, bb = d.T2 ?? bt, tb = d.TF2 ?? tf
      if (D > 0 && bt > 0 && tf > 0 && tw > 0) {
        const hw = D - tf - tb, A = bt * tf + bb * tb + hw * tw
        const yc = (bt * tf * (D - tf / 2) + bb * tb * (tb / 2) + hw * tw * (tb + hw / 2)) / A
        const I33 = (bt * tf ** 3) / 12 + bt * tf * (D - tf / 2 - yc) ** 2 + (bb * tb ** 3) / 12 + bb * tb * (tb / 2 - yc) ** 2 + (tw * hw ** 3) / 12 + tw * hw * (tb + hw / 2 - yc) ** 2
        const I22 = (tf * bt ** 3) / 12 + (tb * bb ** 3) / 12 + (hw * tw ** 3) / 12
        p = { A, I33, I22, J: (bt * tf ** 3 + bb * tb ** 3 + hw * tw ** 3) / 3, AS2: D * tw, AS3: (5 / 3) * (bt * tf + bb * tb) / 2, D, B: Math.max(bt, bb), material }
      }
    } else if (shape === 'Steel Tube' || shape === 'Box/Tube') {
      const D = d.D, B = d.B, tf = d.TF, tw = d.TW
      if (D > 0 && B > 0 && tf > 0 && tw > 0) {
        const A = D * B - (D - 2 * tf) * (B - 2 * tw)
        const J = (2 * (B - tw) ** 2 * (D - tf) ** 2) / ((B - tw) / tf + (D - tf) / tw)
        p = { A, I33: (B * D ** 3 - (B - 2 * tw) * (D - 2 * tf) ** 3) / 12, I22: (D * B ** 3 - (D - 2 * tf) * (B - 2 * tw) ** 3) / 12, J, AS2: 2 * D * tw, AS3: 2 * B * tf, D, B, material }
      }
    } else if (shape === 'Steel Pipe' || shape === 'Pipe') {
      const D = d.D, t = d.TW ?? d.T
      if (D > 0 && t > 0) { const di = D - 2 * t, I = (Math.PI * (D ** 4 - di ** 4)) / 64, A = (Math.PI * (D * D - di * di)) / 4; p = { A, I33: I, I22: I, J: 2 * I, AS2: A / 2, AS3: A / 2, D, B: D, material } }
    } else if (shape === 'General') {
      if (d.A > 0 && d.I33 > 0 && d.I22 > 0) p = { A: d.A, I33: d.I33, I22: d.I22, J: d.J ?? 0, AS2: d.AS2 ?? 0, AS3: d.AS3 ?? 0, D: d.D || Math.sqrt(12 * d.I33 / d.A), B: d.B || Math.sqrt(12 * d.I22 / d.A), material }
    } else {
      // A library shape (`SHAPE "W14X22" FILE "AISC14"`): the AISC table's properties, in inches.
      const a = aisc.get(shape.toUpperCase())
      const n = (k: string) => Number((a as unknown as Record<string, unknown> | undefined)?.[k])
      if (a && n('A') > 0 && n('Ix') > 0) {
        const D = (a.d ?? a.Ht ?? a.OD ?? 0) * inch, B = (a.bf ?? a.B ?? a.OD ?? 0) * inch
        const AS2 = a.Type === 'HSS' && a.tdes ? 2 * (a.Ht ?? a.OD ?? 0) * a.tdes : a.tw ? (a.d ?? 0) * a.tw : n('A') / 2
        const AS3 = a.Type === 'HSS' && a.tdes ? 2 * (a.B ?? a.OD ?? 0) * a.tdes : a.tf ? (5 / 3) * (a.bf ?? 0) * a.tf : n('A') / 2
        const i2 = inch * inch, i4 = i2 * i2
        p = { A: n('A') * i2, I33: n('Ix') * i4, I22: n('Iy') * i4, J: (n('J') || 0) * i4, AS2: AS2 * i2, AS3: AS3 * i2, D, B, material }
      } else if (!opts.aisc && s.file) notes.add('error', `Library section "${shape}" needs the AISC shape table, which was not loaded; members using it are skipped.`, s.line)
    }
    if (!p) notes.add('error', `Frame section "${s.name}" (${shape}) is not supported or has missing dimensions; members using it are skipped.`, s.line)
    else if (!(p.J > 0)) { notes.add('warning', `Frame section "${s.name}" has no torsion constant; a small one is used.`, s.line); p.J = 1e-3 * Math.min(p.I22, p.I33) }
    return p
  }

  // ---- shell sections ----------------------------------------------------------------------------------------------------------------
  const shellSecs = new Map<string, number>()
  const shellSection = (propName: string, a: E2kAssign): { secTag: number; oneWay: boolean; membrane: boolean } | null => {
    const prop = m.shellProps.get(propName)
    if (!prop) { notes.add('error', `Shell property "${propName}" is not defined; areas using it are skipped.`, a.line); return null }
    const mat = materialOf(prop.material, prop.line)
    if (!mat) return null
    let h = prop.thickness ?? 0
    if (prop.propType === 'Deck') {
      h = (prop.deck?.slabDepth ?? 0) + (prop.deck?.ribDepth ?? 0) / 2
      notes.add('warning', `Deck "${prop.name}" is imported as a slab of the concrete above the deck plus half the ribs (${round(h)}).`, prop.line)
    }
    if (!(h > 0)) { notes.add('error', `Shell property "${prop.name}" has no thickness; areas using it are skipped.`, prop.line); return null }
    const membrane = /membrane/i.test(prop.modeling ?? '')
    if (prop.modeling && !/^(shellthin|shellthick|membrane|plate)/i.test(prop.modeling)) notes.add('warning', `Shell property "${prop.name}" (${prop.modeling}) is imported as an elastic shell.`, prop.line)
    const pm = a.f.prefixed('PROPMOD')
    const mods: ShellModifiers = {}
    for (const k of ['F11', 'F22', 'F12', 'M11', 'M22', 'M12', 'V13', 'V23'] as const) if (pm[k] !== undefined && pm[k] !== 1) mods[k.toLowerCase() as keyof ShellModifiers] = pm[k]
    if (membrane) {
      // ETABS' membrane has no stiffness out of plane; a little keeps the mesh stable (its loads go to the supports, see the one-way floors).
      // Transverse shear too: over the short gap between two walls it would tie them vertically, as flanges of each other.
      for (const k of ['m11', 'm22', 'm12', 'v13', 'v23'] as const) mods[k] = (mods[k] ?? 1) * RESIDUAL
    }
    const mMod = (prop.mods.MMOD ?? 1) * (pm.M ?? 1), wMod = (prop.mods.WMOD ?? 1) * (pm.W ?? 1)
    if (Math.abs(mMod - wMod) > 1e-9) notes.add('warning', `Shell property "${prop.name}": its mass and weight modifiers differ (${round(mMod)}, ${round(wMod)}); the mass modifier is used for both.`, prop.line)
    const args = { type: 'ElasticMembranePlateSection', secTag: 0, eMod: mat.E, nu: mat.nu, h, rho: round(mat.rho * mMod), ...(Object.keys(mods).length ? { modifiers: mods } : {}) }
    const key = JSON.stringify({ ...args, secTag: 0 })
    let id = shellSecs.get(key)
    if (id === undefined) { id = ++ids.section; shellSecs.set(key, id); model.sections.set(id, { id, secType: 'ElasticMembranePlateSection', args: { ...args, secTag: id }, children: [] }) }
    return { secTag: id, oneWay: prop.oneWay, membrane }
  }

  // ---- restraints, point masses and point diaphragms ---------------------------------------------------------------------------------
  // Read first: an area's bottom edge between two restrained corners is supported along its length (ADDRESTRAINT).
  const restraintAt = new Map<string, number[]>() // `${point}@${story}` → dofs
  const pointDiaph = new Map<string, Map<string, string[]>>() // story → diaphragm → points
  for (const a of m.pointAssigns) {
    const r = a.f.str('RESTRAINT')
    if (r !== undefined) {
      const dofs = r.split(/\s+/).map((t) => DOFS[t.toUpperCase()]).filter(Boolean).sort((x, y) => x - y)
      if (dofs.length) restraintAt.set(`${a.obj}@${a.story}`, dofs)
    }
    const d = a.f.str('DIAPH')
    if (d !== undefined && d !== '' && !/^none$/i.test(d)) {
      const byName = pointDiaph.get(a.story) ?? new Map<string, string[]>()
      byName.set(d, [...(byName.get(d) ?? []), a.obj]); pointDiaph.set(a.story, byName)
    }
    if (a.f.has('SPRING') || a.f.has('SPRINGPROP')) notes.add('warning', 'Point springs are not imported.', a.line)
  }

  // ---- areas -------------------------------------------------------------------------------------------------------------------------
  interface AreaRec { id: number; obj: string; story: string; z: number; horizontal: boolean; outline: number[]; plan: V2[]; diaph?: string; oneWay: boolean; plain: boolean; spanAngle: number; line: number }
  const floors: AreaRec[] = []
  const walls: { id: number; outline: V3[] }[] = []
  const openings: { obj: string; story: string; z: number; ids: number[]; plan: V2[]; line: number }[] = []
  const wallMesh = m.mesh.wall ?? 48 * inch, floorMesh = m.mesh.floor ?? 48 * inch
  const noEdgeSupport = new Set<number>()
  for (const a of m.areaAssigns) {
    const area = m.areas.get(a.obj)
    if (!area) { notes.add('error', `Area "${a.obj}" has assigns but no connectivity; skipped.`, a.line); continue }
    const pts = area.points.map((p, k) => pointAt(p, a.story, area.below[k], a.line))
    if (pts.some((p) => !p)) continue
    let xyz = pts as V3[]
    // Repeated corners (a wall panel lists its two plan points twice, at two stories) are distinct; drop exact repeats.
    xyz = xyz.filter((p, k) => k === 0 || keyOf(p) !== keyOf(xyz[k - 1]))
    if (xyz.length > 2 && keyOf(xyz[0]) === keyOf(xyz[xyz.length - 1])) xyz.pop()
    if (xyz.length < 3) { notes.add('warning', 'Areas with fewer than three distinct corners are skipped.', a.line); continue }
    const normal = newell(xyz)
    if (len(normal) < 1e-9) { notes.add('warning', 'Areas of zero area are skipped.', a.line); continue }
    const horizontal = Math.abs(unit(normal)[2]) > 1 - 1e-6
    if (horizontal && normal[2] < 0) xyz.reverse() // floors counter-clockwise from above: their normal points up, a downward pressure is negative
    if (a.f.yes('OPENING')) {
      if (!horizontal) { notes.add('warning', 'Openings that are not level (a sloped or vertical opening) are skipped.', a.line); continue }
      openings.push({ obj: a.obj, story: a.story, z: xyz[0][2], ids: xyz.map(node), plan: xyz.map((p) => [p[0], p[1]] as V2), line: a.line }); continue
    }
    const section = a.f.str('SECTION')
    if (!section || /^none$/i.test(section)) { notes.add('info', 'Areas with no section ("None", null areas) are skipped; loads on them are lost.', a.line); continue }
    const sec = shellSection(section, a)
    if (!sec) continue
    const ids2 = xyz.map(node)
    // Walls with one label on a story act as one (`wallPiers`), so a panel in both a pier and a spandrel takes the pier's name alone.
    const label = [a.f.str('PIER'), a.f.str('SPANDREL')].find((n) => n && !/^none$/i.test(n)) ?? a.obj
    const args: AreaArgs & Record<string, unknown> = { secTag: sec.secTag, meshSize: horizontal ? floorMesh : wallMesh, shellType: 'quad', label }
    const ang = a.f.num('ANG') ?? 0
    if (ang && !horizontal) args.meshAngle = ang
    if (a.f.has('ADDRESTRAINT') && !a.f.yes('ADDRESTRAINT')) noEdgeSupport.add(ids.element + 1)
    const d = a.f.str('DIAPH')
    let diaph: string | undefined
    if (d && !/^none$/i.test(d)) {
      const type = m.diaphragms.get(d)
      if (type === 'RIGID' || type === undefined) { diaph = d; if (horizontal) args.diaphragm = d; else notes.add('warning', 'A diaphragm on a wall is not imported.', a.line) }
      else notes.add('info', `Semi-rigid diaphragm "${d}": no constraint; the floor shells carry it.`, a.line)
    }
    // A membrane floor on a rigid diaphragm needs no shells: the diaphragm is its in-plane stiffness and its loads go to the supports.
    // Another membrane floor only ties its nodes in plane: free triangles, not lines from every wall corner across the whole floor.
    const plain = !!args.diaphragm && sec.membrane
    if (plain) {
      args.diaphragmOnly = true
      if (!sec.oneWay) args.twoWay = true
      else if (ang) args.spanAngle = ang
      notes.add('info', `${sec.oneWay ? 'One-way' : 'Two-way'} membrane floors on a rigid diaphragm are imported as "diaphragm and mass only": no shells, and their loads and self-weight go to the ${sec.oneWay ? 'walls and beams along the span' : 'nearest walls and beams'}.`, a.line)
    } else if (sec.membrane) {
      if (horizontal) args.meshMethod = 'free'
      notes.add('info', `Membrane property "${section}" is imported as a shell with a millionth of its bending and transverse shear stiffness.`, a.line)
    }
    const id = ++ids.element
    model.elements.set(id, { id, eleType: 'area', nodes: ids2, args })
    if (horizontal) floors.push({ id, obj: a.obj, story: a.story, z: xyz[0][2], horizontal, outline: ids2, plan: xyz.map((p) => [p[0], p[1]] as V2), diaph, oneWay: sec.oneWay, plain, spanAngle: ang, line: a.line })
    else walls.push({ id, outline: xyz })
  }
  // Openings into the floor they lie in.
  for (const o of openings) {
    const c: V2 = [o.plan.reduce((s, p) => s + p[0], 0) / o.plan.length, o.plan.reduce((s, p) => s + p[1], 0) / o.plan.length]
    const f = floors.find((x) => x.story === o.story && Math.abs(x.z - o.z) < tol && inPolygon(c, x.plan))
    if (!f) { notes.add('warning', 'Openings that lie in no floor are skipped.', o.line); continue }
    const e = model.elements.get(f.id)!
    const args = e.args as unknown as AreaArgs
    model.elements.set(f.id, { ...e, nodes: [...e.nodes, ...o.ids], args: { ...e.args, openings: [...(args.openings ?? []), o.ids.length] } })
  }

  // ---- members -----------------------------------------------------------------------------------------------------------------------
  const transfs = new Map<string, number>()
  const transf = (vecxz: V3, dI?: V3, dJ?: V3) => {
    const args: Record<string, unknown> = { type: 'Linear', transfTag: 0, vecxz: vecxz.map(round) }
    if (dI && dJ && (len(dI) > 0 || len(dJ) > 0)) { args.dI = dI.map(round); args.dJ = dJ.map(round) }
    const key = JSON.stringify(args)
    let id = transfs.get(key)
    if (id === undefined) { id = ++ids.transf; transfs.set(key, id); model.geomTransfs.set(id, { id, transfType: 'Linear', args: { ...args, transfTag: id } }) }
    return id
  }
  const memberWeights: { id: number; w: V3 }[] = [] // local (wx, wy, wz) of the member's self-weight per length, at g = 1
  const members: { id: number; a: V3; b: V3 }[] = []
  for (const a of m.lineAssigns) {
    const line = m.lines.get(a.obj)
    if (!line) { notes.add('error', `Line "${a.obj}" has assigns but no connectivity; skipped.`, a.line); continue }
    const pi = pointAt(line.i, a.story, line.below, a.line), pj = pointAt(line.j, a.story, 0, a.line)
    if (!pi || !pj) continue
    if (len(sub(pj, pi)) < tol) { notes.add('warning', 'Lines of zero length are skipped.', a.line); continue }
    const secName = a.f.str('SECTION')
    if (!secName || /^none$/i.test(secName)) { notes.add('info', 'Lines with no section (null lines) are skipped.', a.line); continue }
    const p = frameProps(secName, a.line)
    if (!p) continue
    const mat = materialOf(p.material, a.line)
    if (!mat) continue
    const sm = m.frameSections.get(secName)?.mods ?? {}, pm = a.f.prefixed('PROPMOD')
    const mod = (s: string, q: string) => (sm[s] ?? 1) * (pm[q] ?? 1)
    // Releases: M2 about local 2 (OpenSees y), M3 about local 3 (z); codes 1 end i, 2 end j, 3 both. Released for torsion at either end, a
    // member carries none.
    const rel = (a.f.str('RELEASE') ?? '').toUpperCase().split(/\s+/).filter(Boolean)
    const twistFree = rel.includes('TI') || rel.includes('TJ')
    if (twistFree) notes.add('info', 'Members released for torsion (TI, TJ) keep a millionth of their torsional stiffness.', a.line)
    const A = p.A * mod('AMOD', 'A'), Iy = p.I22 * mod('I2MOD', 'I22'), Iz = p.I33 * mod('I3MOD', 'I33'), J = p.J * mod('JMOD', 'T') * (twistFree ? RESIDUAL : 1)
    const Avy = p.AS2 * mod('A2MOD', 'A2'), Avz = p.AS3 * mod('A3MOD', 'A3')
    const mMod = mod('MMOD', 'M'), wMod = mod('WMOD', 'W')
    if (Math.abs(mMod - wMod) > 1e-9) notes.add('warning', 'A frame\'s mass and weight modifiers differ; the mass modifier is used for both.', a.line)
    if (!(A > 0) || !(Iy > 0) || !(Iz > 0)) { notes.add('warning', 'Members with a zero area or inertia after their modifiers are skipped.', a.line); continue }
    const { e1, e2, e3 } = frameAxes(pi, pj, a.f.num('ANG') ?? 0)
    // Cardinal point (**verify**): the line is at that point of the section; the centroid sits off it. As in ETABS, it and the joint offsets
    // count in the stiffness only with TRANSFORMSTIFF; otherwise they place the drawn section and the member runs node to node.
    const transform = a.f.yes('TRANSFORMSTIFF')
    const cp = transform ? a.f.num('CARDINALPT') ?? 10 : 10
    let off: V3 = [0, 0, 0]
    if (cp >= 1 && cp <= 9 && cp !== 5) {
      const row = Math.floor((cp - 1) / 3), col = (cp - 1) % 3
      off = addv(scale(e2, ((1 - row) * p.D) / 2), scale(e3, ((col - 1) * p.B) / 2))
    } else if (cp === 11) notes.add('warning', 'Cardinal point 11 (shear centre) is taken as the centroid.', a.line)
    const offY = [a.f.num('OFFSETYI'), a.f.num('OFFSETYJ')], offZ = [a.f.num('OFFSETZI'), a.f.num('OFFSETZJ')], offX = [a.f.num('OFFSETXI'), a.f.num('OFFSETXJ')]
    let dI = off, dJ = off
    if (transform && [...offX, ...offY, ...offZ].some((v) => v !== undefined)) {
      const local = /local/i.test(a.f.str('OFFSETSYS') ?? '')
      const v = (k: 0 | 1): V3 => (local ? addv(scale(e2, offY[k] ?? 0), scale(e3, offZ[k] ?? 0)) : [offX[k] ?? 0, offY[k] ?? 0, offZ[k] ?? 0])
      dI = addv(off, v(0)); dJ = addv(off, v(1))
      if (local && (offX[0] || offX[1])) notes.add('warning', 'A frame insertion offset along its own axis is not imported.', a.line)
    }
    if (a.f.has('LENGTHOFFI') || a.f.has('LENGTHOFFJ') || a.f.has('RIGIDZONE')) notes.add('warning', 'Frame end length offsets (rigid zones) are not imported.', a.line)
    const pinned = rel.includes('PINNED')
    const code = (q: string) => (pinned || rel.includes(`${q}I`) ? 1 : 0) | (pinned || rel.includes(`${q}J`) ? 2 : 0)
    const releasey = code('M2'), releasez = code('M3')
    const other = rel.filter((r) => !/^(M2|M3|T)[IJ]$/.test(r) && r !== 'PINNED')
    if (other.length) notes.add('warning', `Frame releases other than moments (${[...new Set(other)].join(' ')}) are not imported: PySees releases bending only.`, a.line)
    const tag = transf(e3, dI, dJ)
    const i = node(pi), j = node(pj)
    const mass = round(mat.rho * A * mMod)
    const id = ++ids.element
    const e: ElementEntity = releasey || releasez || !(Avy > 0 && Avz > 0)
      ? { id, eleType: 'ElasticBeamColumn', nodes: [i, j], args: { A, E: mat.E, G: mat.G, J, Iy, Iz, transfTag: tag, ...(mass ? { mass } : {}), ...(releasez ? { releasez } : {}), ...(releasey ? { releasey } : {}) } }
      : { id, eleType: 'ElasticTimoshenkoBeamColumn', nodes: [i, j], args: { E: mat.E, G: mat.G, A, J, Iy, Iz, Avy, Avz, transfTag: tag, ...(mass ? { mass } : {}) } }
    for (const k of Object.keys(e.args)) if (typeof e.args[k] === 'number') e.args[k] = round(e.args[k] as number)
    model.elements.set(id, e)
    const wpl = mat.w * A * mMod // weight per length
    if (wpl) memberWeights.push({ id, w: [-wpl * e1[2], -wpl * e2[2], -wpl * e3[2]] })
    members.push({ id, a: pi, b: pj }) // the drawn line (its nodes), not the offset axis: a support for one-way floors
  }
  if (m.lines.size && !members.length && m.lineAssigns.length) notes.add('warning', 'No frame member could be imported.')

  // Restraints and point masses, on nodes that objects use (or that carry mass or a diaphragm).
  const nodeRestraint = new Map<number, number[]>()
  for (const a of m.pointAssigns) {
    const r = restraintAt.get(`${a.obj}@${a.story}`)
    const mxy = a.f.num('MASSUXUY'), mrz = a.f.num('MASSRZ'), mz = a.f.num('MASSUZ')
    const p = (r || mxy || mrz) ? pointAt(a.obj, a.story, 0, a.line) : null
    if (!p) continue
    const existing = nodeAt.get(keyOf(p))
    if (r && existing !== undefined) { model.fixes.set(existing, { nodeId: existing, dofs: r }); nodeRestraint.set(existing, r) }
    if (mxy || mrz || mz) { const id = node(p); model.masses.set(id, { nodeId: id, values: [mxy ?? 0, mxy ?? 0, mz ?? 0, 0, 0, mrz ?? 0] }) }
  }
  // ADDRESTRAINT (ETABS' default): an area edge between two corners restrained alike is supported along its length (its mesh nodes too).
  for (const e of model.elements.values()) {
    if (e.eleType !== 'area' || noEdgeSupport.has(e.id)) continue
    const outline = e.nodes.slice(0, e.nodes.length - ((e.args.openings as number[] | undefined) ?? []).reduce((s, n) => s + n, 0))
    const supports: EdgeSupport[] = []
    for (let k = 0; k < outline.length; k++) {
      const ra = nodeRestraint.get(outline[k]), rb = nodeRestraint.get(outline[(k + 1) % outline.length])
      if (ra && rb) { const dofs = ra.filter((d) => rb.includes(d)); if (dofs.length) supports.push({ edge: k, dofs }) }
    }
    if (supports.length) e.args.edgeSupports = supports
    else delete e.args.edgeSupports
  }

  // ---- diaphragms --------------------------------------------------------------------------------------------------------------------
  // On floors: the floor diaphragm (resolved over the mesh when the model runs). Points assigned to a diaphragm at a story where floors
  // carry it join it; at a story with no such floor they form a plain rigid diaphragm of their own.
  const pointsOnly: number[][] = []
  for (const [story, byName] of pointDiaph) for (const [name, pts] of byName) {
    if (m.diaphragms.get(name) === 'SEMIRIGID') continue
    const nodes = pts.map((p) => pointAt(p, story)).filter((p): p is V3 => !!p).map((p) => nodeAt.get(keyOf(p))).filter((n): n is number => n !== undefined)
    if (!nodes.length) continue
    const floor = floors.find((f) => f.story === story && f.diaph === name)
    if (floor) { const e = model.elements.get(floor.id)!; e.args.diaphragmNodes = [...new Set([...((e.args.diaphragmNodes as number[]) ?? []), ...nodes])] }
    else pointsOnly.push(nodes)
  }
  let built: Model = finish(model)
  for (const nodes of pointsOnly) built = assignDiaphragms(built, nodes).model
  const diaphragmNodeOf = (story: string, name: string): number | undefined => {
    const f = floors.find((x) => x.story === story && x.diaph === name)
    if (f) return f.outline[0]
    const z = elev.get(story)
    for (const c of built.mpConstraints.values()) {
      if (c.kind !== 'rigidDiaphragm') continue
      const r = Number(c.args.rNodeTag)
      if (z !== undefined && Math.abs((built.nodes.get(r)?.coords[2] ?? NaN) - z) < tol) return r
    }
    return undefined
  }

  // ---- loads -------------------------------------------------------------------------------------------------------------------------
  const patterns = new Map<string, PatternEntity>()
  const loadTypes: Record<string, LoadType> = {}
  built.timeSeries.set(1, { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } })
  ids.ts = 1
  for (const p of m.patterns) {
    const id = ++ids.pattern
    const pat: PatternEntity = { id, name: p.name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children: [] }
    patterns.set(p.name, pat)
    const t = LOAD_TYPES[p.type.toLowerCase()]
    if (t) loadTypes[p.name] = t
    if (p.selfWeight) {
      const shells = [...built.elements.values()].filter((e) => e.eleType === 'area').map((e) => e.id)
      if (shells.length) pat.children.push({ kind: 'eleLoad', args: { eleTags: shells, loadType: 'Shell self-weight', bx: 0, by: 0, bz: round(-g * p.selfWeight) } })
      // Members: their weight per length as uniform local loads, grouped by equal components.
      const groups = new Map<string, number[]>()
      for (const { id: e, w } of memberWeights) { const k = w.map((c) => round(c * p.selfWeight)).join(','); groups.set(k, [...(groups.get(k) ?? []), e]) }
      for (const [k, eleTags] of groups) { const [wx, wy, wz] = k.split(',').map(Number); pat.children.push({ kind: 'eleLoad', args: { eleTags, wy, wz, wx } }) }
    }
    if (m.autoLateral.has(p.name)) notes.add('warning', `Pattern "${p.name}": code-generated lateral loads are not imported (the pattern is empty unless it has other loads).`, m.autoLateral.get(p.name))
  }
  const patternOf = (name: string | undefined, line?: number) => {
    const p = name !== undefined ? patterns.get(name) : undefined
    if (!p) notes.add('warning', `Load pattern "${name}" is not defined; its loads are skipped.`, line)
    return p
  }
  // Story user loads (seismic, wind) at the diaphragm's centre of mass, or at XLOC, YLOC.
  for (const u of m.userLoads) {
    const pat = patternOf(u.pattern, u.line)
    if (!pat) continue
    const n = diaphragmNodeOf(u.story, u.diaphragm)
    if (n === undefined) { notes.add('warning', 'Story user loads on a diaphragm that has no floor or point on that story are skipped.', u.line); continue }
    const z = elev.get(u.story)!
    pat.children.push({ kind: 'diaphragmLoad', args: { nodeTag: n, fx: u.fx, fy: u.fy, mz: u.mz, ...(u.at ? { at: [u.at[0], u.at[1], z] } : {}) } })
  }
  // Area loads: a pressure on the area, or on a one-way floor its strips' loads on the supports (tributary).
  const floorById = new Map(floors.map((f) => [`${f.obj}@${f.story}`, f]))
  const oneWay = new Map<AreaRec, { pattern: PatternEntity; w: number }[]>()
  for (const l of m.areaLoads) {
    const parts: [string, number][] = l.type === 'UNIFLOADSET' ? (m.loadSets.get(l.set ?? '') ?? []) : l.type === 'UNIFF' && l.pattern !== undefined && l.value !== undefined ? [[l.pattern, l.value]] : []
    if (l.type === 'UNIFLOADSET' && !parts.length) notes.add('warning', `Uniform load set "${l.set}" is not defined; skipped.`, l.line)
    if (l.type !== 'UNIFLOADSET' && l.type !== 'UNIFF') { notes.add('warning', `Area loads of type ${l.type} are not imported.`, l.line); continue }
    if (l.type === 'UNIFF' && l.dir && !/^grav/i.test(l.dir)) { notes.add('warning', `Area loads in direction ${l.dir} are not imported (gravity only).`, l.line); continue }
    const f = floorById.get(`${l.obj}@${l.story}`)
    if (!f) { notes.add('warning', 'Area loads on walls, openings or skipped areas are not imported.', l.line); continue }
    for (const [pn, w] of parts) {
      const pat = patternOf(pn, l.line)
      if (!pat || !w) continue
      if (f.oneWay && !f.plain) { const list = oneWay.get(f) ?? []; list.push({ pattern: pat, w }); oneWay.set(f, list) }
      else pat.children.push({ kind: 'eleLoad', args: { eleTags: [f.id], loadType: 'Shell pressure', pressure: round(-w) } })
    }
  }
  // One-way floors: supports are wall edges and members at the floor's level.
  if (oneWay.size) {
    let lostArea = 0, totalArea = 0, lostFloors = 0
    const supportsAt = (z: number): SupportSegment[] => {
      const out: SupportSegment[] = []
      for (const w of walls) for (let k = 0; k < w.outline.length; k++) {
        const a = w.outline[k], b = w.outline[(k + 1) % w.outline.length]
        if (Math.abs(a[2] - z) < tol && Math.abs(b[2] - z) < tol && Math.hypot(b[0] - a[0], b[1] - a[1]) > tol) out.push({ a, b })
      }
      for (const mb of members) if (Math.abs(mb.a[2] - z) < tol && Math.abs(mb.b[2] - z) < tol) out.push({ a: mb.a, b: mb.b })
      return out
    }
    for (const [f, loads] of oneWay) {
      const e = built.elements.get(f.id)!
      const outlineCount = e.nodes.length - ((e.args.openings as number[] | undefined) ?? []).reduce((s, n) => s + n, 0)
      const loops: V2[][] = [], counts = [outlineCount, ...((e.args.openings as number[] | undefined) ?? [])]
      let at = 0
      for (const c of counts) { loops.push(e.nodes.slice(at, at + c).map((n) => { const q = built.nodes.get(n)!.coords; return [q[0], q[1]] as V2 })); at += c }
      const r = (f.spanAngle * Math.PI) / 180
      const res = tributaryLineLoads({ outline: loops[0], openings: loops.slice(1), z: f.z, span: [Math.cos(r), Math.sin(r)] }, supportsAt(f.z), floorMesh)
      for (const { pattern, w } of loads) {
        for (const s of res.segments) pattern.children.push({ kind: 'lineLoad', args: { from: s.a.map(round), to: s.b.map(round), w: s.w.map(([t, q]) => [round(t), round(q * w)]), dir: [0, 0, -1] } })
      }
      if (res.lost > 1e-9 * res.total) { lostArea += res.lost; lostFloors++ }
      totalArea += res.total
    }
    if (lostFloors) notes.add('warning', `One-way floors: ${round((100 * lostArea) / totalArea).toPrecision(3)}% of their area (on ${lostFloors} floors) finds no wall or beam along the span; the loads there are lost.`)
    notes.add('info', 'One-way floors (ONEWAYLOADDIST): their area loads go to the walls and beams along the span as line loads (tributary width), not through the slab.')
  }
  // Frame and point loads.
  for (const l of m.lineLoads) {
    const pat = patternOf(l.pattern, l.line)
    if (!pat) continue
    if (l.type !== 'UNIFF' || (l.dir && !/^grav/i.test(l.dir))) { notes.add('warning', `Frame loads other than uniform gravity loads (${l.type} ${l.dir ?? ''}) are not imported.`, l.line); continue }
    const line = m.lines.get(l.obj)
    const pi = line ? pointAt(line.i, l.story, line.below) : null, pj = line ? pointAt(line.j, l.story) : null
    const e = pi && pj ? [...built.elements.values()].find((x) => x.nodes.length === 2 && x.nodes[0] === nodeAt.get(keyOf(pi)) && x.nodes[1] === nodeAt.get(keyOf(pj))) : undefined
    if (!e || !l.value) { if (!e) notes.add('warning', 'A frame load on a member that was not imported is skipped.', l.line); continue }
    const t = built.geomTransfs.get(Number(e.args.transfTag))?.args.vecxz as V3
    const x = unit(sub(pj!, pi!)), z3 = unit(t), y = cross(z3, x)
    const w = l.value
    pat.children.push({ kind: 'eleLoad', args: { eleTags: [e.id], wy: round(-w * y[2]), wz: round(-w * z3[2]), wx: round(-w * x[2]) } })
  }
  for (const l of m.pointLoads) {
    if (l.type === 'GROUNDDISP') { notes.add('warning', 'Ground displacement loads are not imported.', l.line); continue }
    const pat = patternOf(l.pattern, l.line)
    const p = pointAt(l.obj, l.story)
    const n = p ? nodeAt.get(keyOf(p)) : undefined
    if (!pat || n === undefined) { notes.add('warning', 'A point load on a point no object uses is skipped.', l.line); continue }
    const v = ['FX', 'FY', 'FZ', 'MX', 'MY', 'MZ'].map((k) => l.f.num(k) ?? 0)
    if (v.some(Boolean)) pat.children.push({ kind: 'load', args: { nodeTag: n, values: v } })
  }
  for (const p of patterns.values()) built.patterns.set(p.id, p)

  // ---- mass source -------------------------------------------------------------------------------------------------------------------
  const src = m.massSources.find((s) => s.isDefault) ?? m.massSources[0]
  if (src) {
    if (m.massSources.length > 1) notes.add('info', `${m.massSources.length} mass sources: "${src.name}" (the default) is used.`, src.line)
    const sourcePatterns = src.loads ? src.patterns.map(([n, f]) => ({ id: patterns.get(n)?.id ?? 0, factor: f, name: n })).filter((p) => p.id) : []
    // Element mass comes from the materials. ETABS counts self-weight either as element mass or through a self-weight pattern in the
    // source: both give the same mass when the self-weight factor × source factor sums to 1.
    const swFactor = sourcePatterns.reduce((s, p) => s + p.factor * (m.patterns.find((x) => x.name === p.name)?.selfWeight ?? 0), 0)
    const elementMass = (src.elements ? 1 : 0) + swFactor
    const exclude: MassSource['exclude'] = elementMass > 0 ? undefined : ['beams', 'shells']
    if (elementMass > 0 && Math.abs(elementMass - 1) > 1e-9) notes.add('warning', `Mass source "${src.name}" counts the structure's self-weight ${round(elementMass)} times; PySees counts it once (element mass).`, src.line)
    if (src.added) notes.add('info', 'Added point masses are included.', src.line)
    if (src.lumpAtStories) notes.add('info', 'ETABS lumps the mass at the stories; PySees keeps it where it is (walls\' mass along their height).', src.line)
    if (src.vertical && !src.lateral) notes.add('warning', 'A mass source with vertical mass only is imported with lateral mass.', src.line)
    built.massSource = { patterns: sourcePatterns.map(({ id, factor }) => ({ id, factor })), g: round(g), lateralOnly: !src.vertical, ...(exclude ? { exclude } : {}) }
    if (!src.added && built.masses.size) { built.masses.clear(); notes.add('info', 'Point masses are left out: the mass source excludes added mass.', src.line) }
  }

  // ---- analysis ----------------------------------------------------------------------------------------------------------------------
  const analysisCommands: AnalysisCommand[] = [{ type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: {} }]
  const stageOfCase = new Map<string, string>()
  const stageCount = new Map<string, number>()
  const stageId = (base: string) => { const n = (stageCount.get(base) ?? 0) + 1; stageCount.set(base, n); return n === 1 ? base : `${base}-${n}` }
  const scaled = new Map<string, number>()
  const spectra = new Map<string, number>() // function name → its time series
  const caseTypes: Record<string, LoadType> = {}
  const modalModes = (name?: string) => m.cases.get(name ?? '')?.maxModes ?? [...m.cases.values()].find((c) => /modal/i.test(c.type))?.maxModes ?? 12
  if (m.pDelta) notes.add('warning', 'P-Delta is not imported: every case is linear without it.')
  for (const c of m.cases.values()) {
    const t = c.type.toLowerCase()
    if (t === 'linear static') {
      const ids2: number[] = []
      for (const [pn, sf] of c.loads) {
        const pat = patternOf(pn, c.line)
        if (!pat) continue
        if (sf === 1) { ids2.push(pat.id); continue }
        // A factor other than 1: a copy of the pattern with that factor.
        const key = `${pn}|${sf}`
        let id = scaled.get(key)
        if (id === undefined) { id = ++ids.pattern; scaled.set(key, id); built.patterns.set(id, { ...structuredClone(pat), id, name: `${pn} × ${sf}`, args: { ...pat.args, patternTag: id, fact: sf } }) }
        ids2.push(id)
      }
      if (!ids2.length) { notes.add('warning', `Case "${c.name}" has no loads; skipped.`, c.line); continue }
      analysisCommands.push({ type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: ids2, steps: 1, holdLoads: 'Yes', name: c.name } })
      const sid = stageId('static-load')
      stageOfCase.set(c.name, sid)
      const types = new Set(c.loads.map(([pn]) => loadTypes[pn]).filter(Boolean))
      if (types.size === 1) caseTypes[sid] = [...types][0]
    } else if (t.startsWith('modal')) {
      if (t.includes('ritz')) notes.add('info', `Modal case "${c.name}" (Ritz vectors) is imported as an eigen analysis.`, c.line)
      analysisCommands.push({ type: 'ANALYSIS_BLOCK', blockId: 'run-eigen-analysis', params: { modes: c.maxModes ?? 12 } })
      stageOfCase.set(c.name, stageId('eigen'))
    } else if (t === 'response spectrum') {
      if (c.eccentricity) notes.add('warning', `Response spectrum case "${c.name}": the accidental eccentricity (${c.eccentricity}) is not imported.`, c.line)
      const dirs = c.accel.filter((a) => /^U[123]$/.test(a.dir))
      if (dirs.length !== 1) { notes.add('warning', `Response spectrum case "${c.name}" ${dirs.length ? 'loads more than one direction' : 'has no U1, U2 or U3 load'}; only single-direction cases are imported.`, c.line); continue }
      const acc = dirs[0]
      const fn = m.functions.get(acc.func)
      if (!fn || fn.type.toUpperCase() !== 'SPECTRUM' || fn.values.length < 2) { notes.add('warning', `Response spectrum case "${c.name}": function "${acc.func}" is not a user spectrum with values (code spectra and files are not imported); skipped.`, c.line); continue }
      let ts = spectra.get(fn.name)
      if (ts === undefined) {
        ts = ++ids.ts
        spectra.set(fn.name, ts)
        const pts = fn.values[0][0] === 0 ? fn.values : [[0, fn.values[0][1]] as [number, number], ...fn.values]
        built.timeSeries.set(ts, { id: ts, tsType: 'Path', args: { type: 'Path', tag: ts, values: pts.map((p) => p[1]), time: pts.map((p) => p[0]), '-useLast': true } })
      }
      analysisCommands.push({ type: 'ANALYSIS_BLOCK', blockId: 'run-response-spectrum', params: { seriesTag: ts, direction: ['X', 'Y', 'Z'][Number(acc.dir[1]) - 1], modes: modalModes(c.modalCase), scale: acc.sf, rule: 'CQC', damping: c.damping ?? 0.05, name: c.name } })
      const sid = stageId('response-spectrum')
      stageOfCase.set(c.name, sid)
      caseTypes[sid] = 'E'
    } else notes.add('warning', `Case "${c.name}" (${c.type}) is not imported: only linear static, modal and response spectrum cases are.`, c.line)
  }

  // ---- combinations ------------------------------------------------------------------------------------------------------------------
  const comboSet: ComboSet = { combos: [], envelopes: [], caseTypes, nextId: 1 }
  const expand = (name: string, depth = 0): Record<string, number> | null => {
    const c = m.combos.find((x) => x.name === name)
    if (!c || depth > 20 || !/linear add/i.test(c.type)) return null
    const out: Record<string, number> = {}
    for (const it of c.items) {
      if (it.isCombo || (!stageOfCase.has(it.name) && m.combos.some((x) => x.name === it.name))) {
        const sub2 = expand(it.name, depth + 1)
        if (!sub2) return null
        for (const [k, v] of Object.entries(sub2)) out[k] = (out[k] ?? 0) + v * it.sf
      } else {
        const sid = stageOfCase.get(it.name)
        if (!sid || sid.startsWith('eigen')) return null
        out[sid] = (out[sid] ?? 0) + it.sf
      }
    }
    return out
  }
  const comboIds = new Map<string, number>()
  for (const c of m.combos) {
    if (!/linear add/i.test(c.type)) continue
    const factors = expand(c.name)
    if (!factors) { notes.add('warning', `Combination "${c.name}" uses a case or combination that was not imported; skipped.`, c.line); continue }
    const id = comboSet.nextId++
    comboSet.combos.push({ id, name: c.name, factors })
    comboIds.set(c.name, id)
  }
  for (const c of m.combos) {
    if (/linear add/i.test(c.type)) continue
    if (/envelope/i.test(c.type)) {
      const list = c.items.map((it) => comboIds.get(it.name))
      if (list.some((x) => x === undefined) || !list.length) { notes.add('warning', `Envelope "${c.name}" holds cases or combinations PySees cannot envelope (only linear combinations); skipped.`, c.line); continue }
      comboSet.envelopes.push({ id: comboSet.nextId++, name: c.name, combos: list as number[] })
    } else notes.add('warning', `Combination "${c.name}" (${c.type}) is not imported: only linear additions and envelopes are.`, c.line)
  }

  // ---- gridlines ---------------------------------------------------------------------------------------------------------------------
  const gridlines: GridlineEntity[] = []
  {
    const xs = m.grids.filter((q) => q.dir === 'X').map((q) => q.coord), ys = m.grids.filter((q) => q.dir === 'Y').map((q) => q.coord)
    const px = [...m.points.values()].map((p) => p.x), py = [...m.points.values()].map((p) => p.y)
    const span = (v: number[], w: number[]) => { const all = v.length ? v : w; const lo = Math.min(...all), hi = Math.max(...all), pad = 0.05 * (hi - lo || 1); return [lo - pad, hi + pad] }
    const [y0, y1] = span(ys, py), [x0, x1] = span(xs, px)
    for (const s of m.gridSystems) if (s[1].toUpperCase() !== 'CARTESIAN') notes.add('warning', `Grid system "${s[0]}" (${s[1]}) is not imported.`)
    for (const q of m.grids) {
      if (m.gridSystems.get(q.system)?.toUpperCase() !== undefined && m.gridSystems.get(q.system)!.toUpperCase() !== 'CARTESIAN') continue
      const id = gridlines.length + 1
      gridlines.push(q.dir === 'X' ? { id, label: q.label, start: [round(q.coord), round(y0)], end: [round(q.coord), round(y1)] } : { id, label: q.label, start: [round(x0), round(q.coord)], end: [round(x1), round(q.coord)] })
    }
  }

  if (!built.elements.size) notes.add('error', 'The file has no frame or area objects PySees could import.')
  if (m.edgeReleases) notes.add('warning', `${m.edgeReleases} area edge releases are not imported.`)
  if (m.curvedEdges) notes.add('warning', `${m.curvedEdges} curved area edges are imported straight.`)
  return { model: finish(built), levels, gridlines, analysisCommands, comboSet, units, diagnostics: notes.list() }

  function finish(model: Model): Model {
    const next = (xs: Iterable<number>) => { let n = 1; for (const x of xs) if (x >= n) n = x + 1; return n }
    return {
      ...model,
      nextIds: {
        node: next(model.nodes.keys()), material: next(model.materials.keys()), section: next(model.sections.keys()), geomTransf: next(model.geomTransfs.keys()),
        beamIntegration: 1, element: next(model.elements.keys()), mpConstraint: next(model.mpConstraints.keys()), region: 1, timeSeries: next(model.timeSeries.keys()), pattern: next(model.patterns.keys()), misc: 1,
      },
    }
  }
}

function newell(pts: V3[]): V3 {
  const n: V3 = [0, 0, 0]
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1])
  }
  return n
}

function inPolygon(q: V2, poly: V2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if ((yi > q[1]) !== (yj > q[1]) && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
