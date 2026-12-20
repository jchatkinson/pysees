/**
 * Maps a parsed Perform-3D model (`parse.ts`) onto OpenSees-style commands, which `scriptImport/build.ts` turns into PySees model writes
 * with the same validation as a script import. Everything that cannot be represented, or is approximated, becomes a diagnostic.
 * Plan and the Perform conventions assumed here: `docs/perform3d-import-plan.md`.
 */
import type { Val } from '@/app/lib/scriptImport/expr'
import type { ImportDiagnostic, ParsedCall } from '@/app/lib/scriptImport/types'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { BaseUnits, ForceUnit, LengthUnit } from '@/app/lib/units/units'
import {
  backbone, connection, elasticFiberMaterial, fiberAt, elasticSegment, shearMaterial, slabMaterial, slabSection, wallSection,
  type ElasticSegment, type FrameElement, type P3dComponent, type P3dModel, type Vec3, type WallCompound,
} from '@/app/lib/perform3d/parse'
import { energyTarget, fitPinch, flatEnd, hystereticSmArgs, sidePoints } from '@/app/lib/perform3d/materials'

export interface PerformBuild {
  calls: ParsedCall[]
  diagnostics: ImportDiagnostic[]
  units?: BaseUnits
  analysisCommands: AnalysisCommand[]
  /** PySees element tags left out until the Install Staged Elements block (Perform's BUILD). */
  stagedTags: number[]
  /** PySees element tags of each Perform element, keyed `group:element` (a compound frame has several). */
  elementTags: Map<string, number[]>
}

export interface PerformBuildOptions {
  /** Modes for the eigen block after gravity. */
  modes?: number
  /** Every wall fiber elastic at its material's initial modulus (a quick linear model). */
  elasticFibers?: boolean
}

const FORCES: Record<string, ForceUnit> = { kip: 'kip', kips: 'kip', kn: 'kN', n: 'N', lb: 'lbf', lbf: 'lbf', mn: 'MN' }
const LENGTHS: Record<string, LengthUnit> = { in: 'in', inch: 'in', ft: 'ft', m: 'm', mm: 'mm', cm: 'cm' }

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: Vec3) => Math.hypot(...a)
const unit = (a: Vec3): Vec3 => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l] }
const round = (x: number) => Number(x.toPrecision(10))
const roundNum = (v: number | string) => (typeof v === 'number' ? round(v) : v)

/**
 * A frame's local axes. Perform's axis 2 at beta = 0 is assumed (**verify**, plan §3.2) to be +H1 for a vertical member and the upward
 * direction square to the member otherwise; beta rotates it about axis 1. Axis 2 becomes OpenSees' local y, so `vecxz` is axis 3.
 */
export function frameAxes(i: Vec3, j: Vec3, betaDeg: number) {
  const x = unit(sub(j, i))
  const vertical = Math.abs(x[2]) > 0.9999
  let y = vertical ? unit(sub([1, 0, 0], [x[0] * x[0], x[0] * x[1], x[0] * x[2]] as Vec3)) : unit(add([0, 0, 1], x, -x[2]))
  let z = cross(x, y)
  if (betaDeg) {
    const b = (betaDeg * Math.PI) / 180, c = Math.cos(b), s = Math.sin(b)
    ;[y, z] = [add(y.map((v) => v * c) as Vec3, z, s), add(z.map((v) => v * c) as Vec3, y, -s)]
  }
  return { x, y, z }
}

/** Collects diagnostics, folding repeats of one message into a count. */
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

export function buildPerform(m: P3dModel, opts: PerformBuildOptions = {}): PerformBuild {
  const notes = new Notes()
  for (const d of m.diagnostics) notes.add(d.severity, d.message, d.line)
  const calls: ParsedCall[] = []
  const call = (fn: string, args: Val[], line = 0, comment?: string) => calls.push({ fn, args, line, ...(comment ? { comment } : {}) })
  const elementTags = new Map<string, number[]>()

  // ---- units, nodes, supports, constraints, masses ------------------------------------------------------------------------------------
  const force = FORCES[m.units.force.toLowerCase()], length = LENGTHS[m.units.length.toLowerCase()]
  const units: BaseUnits | undefined = force && length ? { force, length, time: 's' } : undefined
  if (!units) notes.add('warning', `Units "${m.units.force}, ${m.units.length}" are not recognised; the model is imported unitless.`)
  call('model', ['basic', '-ndm', 3, '-ndf', 6])
  const coords = new Map(m.nodes)
  const masses = new Map([...m.masses].map(([n, v]) => [n, [...v]]))

  // Slaving rows: one DOF of `node` to `parent`. H1 + H2 + RV to one parent at the same level is a rigid diaphragm about the parent.
  const slaved = new Map<number, Map<number, Set<number>>>()
  for (const c of m.constraints) {
    const byParent = slaved.get(c.node) ?? new Map<number, Set<number>>()
    const dofs = byParent.get(c.parent) ?? new Set<number>()
    c.codes.forEach((v, i) => { if (v) dofs.add(i + 1) })
    byParent.set(c.parent, dofs)
    slaved.set(c.node, byParent)
  }
  const diaphragms = new Map<number, number[]>()
  const equalDofs: [number, number, number[]][] = []
  for (const [node, byParent] of slaved) for (const [parent, dofs] of byParent) {
    const key = [...dofs].sort().join('')
    const level = Math.abs((coords.get(node)?.[2] ?? NaN) - (coords.get(parent)?.[2] ?? NaN)) < 1e-6
    if (key === '126' && level) { const l = diaphragms.get(parent) ?? []; l.push(node); diaphragms.set(parent, l) }
    else {
      equalDofs.push([parent, node, [...dofs].sort()])
      notes.add('warning', 'Node slaving other than a rigid floor (H1, H2 and RV to a parent at the same level) is imported as equalDOF, which ties the DOFs without the rigid-body rotation term.')
    }
  }

  // Carapace keeps a lumped (diagonal) mass, and a diaphragm slave's in-plane mass has a lever arm about the parent. A parent that carries
  // nothing else (no element, load or mass) can sit anywhere in the floor, so it moves to the centre of the floor's mass: there the
  // diaphragm's mass is exactly diagonal (ΣM in H1 and H2, ΣI about the centre in RV). Out-of-plane masses stay on their nodes.
  const attached = new Set<number>([...m.patterns.flatMap((p) => p.loads.map((l) => l.node))])
  for (const g of m.groups) for (const e of [...g.walls, ...g.frames, ...g.slabs]) e.nodes.forEach((n) => attached.add(n))
  let moved = 0, lumpedAtParent = 0
  for (const [parent, nodes] of diaphragms) {
    let mx = 0, my = 0, sx = 0, sy = 0
    for (const n of nodes) { const v = masses.get(n); const c = coords.get(n)!; if (!v) continue; mx += v[0]; my += v[1]; sy += v[0] * c[1]; sx += v[1] * c[0] }
    if (mx === 0 && my === 0 && nodes.every((n) => !masses.get(n)?.[5])) continue
    const pc = coords.get(parent)!
    const movable = !attached.has(parent) && !masses.get(parent)?.some((x) => x)
    const centre: Vec3 = movable && mx > 0 && my > 0 ? [sx / my, sy / mx, pc[2]] : pc
    if (movable && centre !== pc) { coords.set(parent, centre); moved++ } else lumpedAtParent++
    let rz = 0
    for (const n of nodes) {
      const v = masses.get(n); if (!v) continue
      const c = coords.get(n)!
      rz += v[0] * (c[1] - centre[1]) ** 2 + v[1] * (c[0] - centre[0]) ** 2 + v[5]
      v[0] = v[1] = v[5] = 0
    }
    const pm = masses.get(parent) ?? [0, 0, 0, 0, 0, 0]
    pm[0] += mx; pm[1] += my; pm[5] += rz
    masses.set(parent, pm)
  }
  if (moved) notes.add('info', `${moved} diaphragm parent nodes moved to their floor's centre of mass, which carries the floor's lumped mass (ΣM, ΣM, ΣI); the parents carry nothing else, so the model is unchanged.`)
  if (lumpedAtParent) notes.add('warning', `${lumpedAtParent} diaphragms' in-plane masses were lumped at a parent that could not be moved to the centre of mass; the mass–rotation coupling is lost.`)

  for (const [n, c] of coords) call('node', [n, ...c.map(round)])
  let nextNode = Math.max(0, ...m.nodes.keys()) + 1
  const created = new Set<number>()
  const newNode = (c: Vec3) => { const n = nextNode++; coords.set(n, c); created.add(n); call('node', [n, ...c.map(round)]); return n }
  /** equalDOF with the importer's own node constrained, so a Perform node is never constrained twice. */
  const tie = (a: number, b: number, dofs: number[]) => call('equalDOF', created.has(b) ? [a, b, ...dofs] : [b, a, ...dofs])

  const fixes = new Map<number, number[]>()
  for (const r of m.restraints) {
    const f = fixes.get(r.node) ?? [0, 0, 0, 0, 0, 0]
    r.codes.forEach((c, i) => { if (c) f[i] = 1 })
    fixes.set(r.node, f)
  }
  for (const [n, f] of fixes) call('fix', [n, ...f])
  for (const [parent, nodes] of diaphragms) call('rigidDiaphragm', [3, parent, ...nodes])
  for (const [parent, node, dofs] of equalDofs) call('equalDOF', [parent, node, ...dofs])
  for (const [n, v] of masses) if (v.some((x) => x !== 0)) call('mass', [n, ...v.map(round)])

  // ---- property sets ----------------------------------------------------------------------------------------------------------------------
  const comp = (type: string, no: number): P3dComponent | undefined => m.components.get(type)?.get(no)
  const safe = <T,>(f: () => T, where: string): T | undefined => {
    try { return f() } catch (e) { notes.add('error', `${where}: ${e instanceof Error ? e.message : String(e)}`); return undefined }
  }
  let nextSection = 1, nextMaterial = 1, nextTransf = 1, nextElement = 1
  const sectionTags = new Map<string, number>()
  const section = (key: string, args: Val[], name: string) => {
    let tag = sectionTags.get(key)
    if (tag === undefined) { tag = nextSection++; sectionTags.set(key, tag); call('section', ['ElasticMembranePlateSection', tag, ...args], 0, name) }
    return tag
  }
  const materialTags = new Map<string, number>()
  const elastic = (k: number) => {
    const key = `E${k}`
    let tag = materialTags.get(key)
    if (tag === undefined) { tag = nextMaterial++; materialTags.set(key, tag); call('uniaxialMaterial', ['Elastic', tag, k]) }
    return tag
  }
  const transfTags = new Map<string, number>()
  const transf = (vecxz: Vec3) => {
    const v = vecxz.map((x) => round(Math.abs(x) < 1e-12 ? 0 : x))
    const key = v.join(',')
    let tag = transfTags.get(key)
    if (tag === undefined) { tag = nextTransf++; transfTags.set(key, tag); call('geomTransf', ['Linear', tag, ...v]) }
    return tag
  }
  const element = (group: number, elem: number, args: Val[], line: number) => {
    const tag = nextElement++
    call('element', [args[0], tag, ...args.slice(1)], line)
    const key = `${group}:${elem}`
    elementTags.set(key, [...(elementTags.get(key) ?? []), tag])
    return tag
  }

  /** Slab: membrane from the membrane material and thickness; the bending stiffness through `Ep_modifier`. */
  const slabTag = (no: number) => {
    const c = comp('ESLB', no)
    const s = c && safe(() => slabSection(c), `ESLB ${no}`)
    const mm = s && comp('SLME', s.membrane.matNo), mb = s && comp('SLME', s.bending.matNo)
    const em = mm && safe(() => slabMaterial(mm), `SLME ${s!.membrane.matNo}`), eb = mb && safe(() => slabMaterial(mb), `SLME ${s!.bending.matNo}`)
    if (!s || !em || !eb) return undefined
    const ep = (eb.e * s.bending.thickness ** 3) / (em.e * s.membrane.thickness ** 3)
    if (Math.abs(em.nu - eb.nu) > 1e-9) notes.add('info', 'Slab sections with different membrane and bending Poisson ratios use the membrane value.')
    return section(`ESLB${no}`, [em.e, em.nu, s.membrane.thickness, 0, round(ep)], c.name)
  }

  /**
   * A fiber material: EM1A elastic (compression modulus); SM1A and CM1A HystereticSM on Perform's backbone (`materials.ts`), concrete with
   * compression on the negative side and, where Perform has no tension strength, a token 1% of the compressive strength; with
   * `opts.elasticFibers` every fiber is elastic at its initial modulus.
   */
  const fiberMaterials = new Map<string, number>()
  const fiberMaterial = (type: string, no: number): number | undefined => {
    const key = `${type}${no}`
    if (fiberMaterials.has(key)) return fiberMaterials.get(key)
    const c = comp(type, no)
    if (!c) return notes.add('error', `Fiber material ${type} ${no} not found.`), undefined
    let tag: number | undefined
    if (type === 'EM1A' || opts.elasticFibers) {
      const e = safe(() => (type === 'EM1A' ? elasticFiberMaterial(c).compression : initialModulus(c)), `${type} ${no}`)
      if (type === 'EM1A' && e !== undefined && Math.abs(elasticFiberMaterial(c).tension - e) > 1e-9 * e) notes.add('info', 'EM1A fibers with a tension modulus other than their compression modulus use the compression modulus.')
      tag = e === undefined ? undefined : elastic(round(e))
    } else if (type === 'SM1A' || type === 'CM1A') {
      tag = safe(() => {
        const b = backbone(c)
        const first = sidePoints(b, 'pos')
        const [pos, negative] = type === 'SM1A' ? [first, sidePoints(b, 'neg')] : [b.noTension || !b.neg ? flatEnd([[0.01 * b.pos.y, (0.01 * b.pos.y) / b.initial]]) : sidePoints(b, 'neg'), first]
        if (type === 'CM1A' && (b.noTension || !b.neg)) notes.add('info', 'CM1A concrete with no tension strength gets a token tension strength of 1% of its compressive strength (HystereticSM needs one).')
        const target = energyTarget(type, b, first)
        const pinch = target ? fitPinch(pos, negative, target.amplitude, target.factor) : 1
        const t = nextMaterial++
        call('uniaxialMaterial', ['HystereticSM', t, ...hystereticSmArgs(pos, negative, pinch).map(roundNum)], c.line, c.name)
        return t
      }, `${type} ${no}`)
      notes.add('info', 'SM1A and CM1A fibers are HystereticSM materials on all of Perform\'s backbone points, with pinching fitted to the energy factor; cyclic response is approximate.')
    } else notes.add('error', `Fiber material ${type} is not supported.`)
    fiberMaterials.set(key, tag!)
    return tag
  }

  /**
   * A wall compound's fiber section for a panel of the given length (a FiberWall's `secTag`). Fibers lie across the panel, y from its centre
   * (Perform's own origin); a proportional fiber (negative area) or an auto-sized section depends on the length, so its section is per length.
   * Fiber materials: `fiberMaterial` (inelastic unless `opts.elasticFibers`).
   */
  const wallSectionTag = (wc: WallCompound, panelLength: number) => {
    const c = comp(wc.bending.type, wc.bending.no)
    const ws = c && safe(() => wallSection(c), `${wc.bending.type} ${wc.bending.no}`)
    if (!ws) return undefined
    let fibers: { y: number; area: number; mat: number }[]
    if (ws.autoSize) {
      const mat = fiberMaterial(ws.autoSize.matType, ws.autoSize.matNo)
      if (mat === undefined) return undefined
      const n = AUTO_FIBERS, w = panelLength / n
      fibers = Array.from({ length: n }, (_, k) => ({ y: -panelLength / 2 + (k + 0.5) * w, area: ws.autoSize!.thickness * w, mat }))
    } else {
      fibers = []
      for (const f of ws.fibers!) {
        const mat = fiberMaterial(f.matType, f.matNo)
        if (mat === undefined) return undefined
        fibers.push({ ...fiberAt(f, panelLength), mat })
      }
    }
    const perLength = ws.autoSize || ws.fibers!.some((f) => f.area < 0)
    const key = `SW${c!.type}${c!.no}${perLength ? `:${round(panelLength)}` : ''}`
    let tag = sectionTags.get(key)
    if (tag === undefined) {
      tag = nextSection++; sectionTags.set(key, tag)
      // OpenSees needs a 3D fiber section's torsion (-GJ); a wall section's is never read (its panel has its own out-of-plane plate).
      call('section', ['Fiber', tag, '-GJ', 1], 0, c!.name)
      for (const f of fibers) call('fiber', [round(f.y), 0, round(f.area), f.mat])
    }
    const oop = ws.outOfPlane
    const vm = comp('VM1E', wc.shear.no)
    const g = vm && safe(() => shearMaterial(vm), `VM1E ${wc.shear.no}`)
    if (g === undefined) return notes.add('error', `Wall compound ${wc.no}: shear material VM1E ${wc.shear.no} not found.`), undefined
    return [tag, round(g * wc.shear.thickness), round(wc.transverse.modulus * wc.transverse.thickness), oop.bendingThickness, oop.e, oop.torsionThickness, oop.nu]
  }

  // ---- elements ---------------------------------------------------------------------------------------------------------------------------
  const removed = new Set(m.removed.map((r) => `${r.group}:${r.elem}`))
  for (const g of m.groups) {
    for (const s of g.slabs) {
      if (s.sectType !== 'ESLB') { notes.add('warning', `Slab section type ${s.sectType} is not imported.`, s.line); continue }
      const tag = slabTag(s.sectNo)
      if (tag !== undefined) element(g.no, s.no, ['ShellMITC4', s.nodes[0], s.nodes[1], s.nodes[3], s.nodes[2], tag], s.line)
    }
    for (const w of g.walls) {
      const wc = m.wallCompounds.get(w.compound)
      if (!wc) { notes.add('error', `Wall compound ${w.compound} not found.`, w.line); continue }
      if (w.axis !== '2=IK') { notes.add('error', `Wall elements with axis ${w.axis} are not supported (only 2=IK).`, w.line); continue }
      const [i, j] = [coords.get(w.nodes[0])!, coords.get(w.nodes[1])!]
      const args = wallSectionTag(wc, len(sub(j, i)))
      if (args === undefined) continue
      element(g.no, w.no, ['FiberWall', w.nodes[0], w.nodes[1], w.nodes[3], w.nodes[2], ...args, ...(g.pDelta ? ['-pDelta'] : [])], w.line)
    }
    for (const f of g.frames) frame(g.no, g.pDelta, f)
  }
  // *BUILD: elements Perform leaves out of the gravity analysis are staged, installed unstressed after it.
  const stagedTags = [...removed].flatMap((key) => elementTags.get(key) ?? [])
  if (removed.size) {
    const groups = [...new Set(m.removed.map((r) => r.group))]
    notes.add('info', `${removed.size} elements (groups ${groups.join(', ')}) are left out of the gravity analysis, as in Perform (BUILD): they are staged (${stagedTags.length} PySees elements) and installed unstressed after it.`)
  }

  function frame(group: number, pDelta: number, f: FrameElement) {
    const [ni, nj] = f.nodes
    const ci = coords.get(ni), cj = coords.get(nj)
    if (!ci || !cj) return notes.add('error', `Frame element ${group}:${f.no}: node ${ci ? nj : ni} not found.`, f.line)
    const parts = f.compType === 'FRAM' ? m.framCompounds.get(f.compNo)?.parts : [{ type: f.compType, no: f.compNo, lengthType: 2, length: 1, name: '' }]
    if (!parts) return notes.add('error', `Frame compound ${f.compNo} not found.`, f.line)
    const total = len(sub(cj, ci))
    const clear = total - f.endZone[0] - f.endZone[1]
    const axes = frameAxes(ci, cj, f.beta)
    const fixedLength = parts.filter((p) => p.lengthType === 1).reduce((s, p) => s + p.length, 0)
    const pieceLength = (p: { lengthType: number; length: number }) => (p.lengthType === 2 ? p.length * clear : p.lengthType === 1 ? p.length : NaN)
    const proportions = parts.filter((p) => p.lengthType === 2).reduce((s, p) => s + p.length, 0)
    if (parts.some((p) => p.lengthType !== 1 && p.lengthType !== 2)) return notes.add('error', `Frame compound ${f.compNo}: length type other than 1 (fixed) or 2 (proportion) is not supported.`, f.line)
    if (Math.abs(proportions * clear + fixedLength - clear) > 1e-3 * total) notes.add('warning', `Frame compound lengths do not add up to the clear length; the last segment takes the difference.`, f.line)

    // The compound from I to J as a list of items: elastic segments with a length, zero-length parts at a point; end zones first and last.
    type Item = { kind: 'seg'; l: number; seg: ElasticSegment } | { kind: 'joint'; type: string; no: number; name: string }
    const items: Item[] = []
    let s = f.endZone[0]
    parts.forEach((p, k) => {
      const l = k === parts.length - 1 && p.lengthType === 2 ? total - f.endZone[1] - s : pieceLength(p)
      if (p.type === 'BEAM' || p.type === 'COLM') {
        const c = comp(p.type, p.no)
        const seg = c && safe(() => elasticSegment(c), `${p.type} ${p.no}`)
        if (seg) items.push({ kind: 'seg', l, seg })
      } else if (l > 1e-9) notes.add('error', `${p.type} with a length is not supported in a frame compound.`, f.line)
      else items.push({ kind: 'joint', type: p.type, no: p.no, name: p.name })
      s += l
    })
    const segs = items.filter((x): x is Extract<Item, { kind: 'seg' }> => x.kind === 'seg')
    if (!segs.length) return notes.add('error', `Frame element ${group}:${f.no} has no elastic segment; skipped.`, f.line)
    const zf = comp('ZF3D', 1)
    const [mb, ma] = zf ? zoneMultiples(zf) : [10, 10]
    const zone = (l: number, seg: ElasticSegment): Item => ({ kind: 'seg', l, seg: { ...seg, i2: seg.i2 * mb, i3: seg.i3 * mb, j: seg.j * mb, a: seg.a * ma } })
    if (f.endZone[0] > 1e-9) items.unshift(zone(f.endZone[0], segs[0].seg))
    if (f.endZone[1] > 1e-9) items.push(zone(f.endZone[1], segs.at(-1)!.seg))
    if (f.endZone[0] > 1e-9 || f.endZone[1] > 1e-9) notes.add('info', 'Frame end zones are imported as segments with the ZF3D stiffness multiples.')

    const vecxz = transf(axes.z)
    let cur = ni, pos = 0
    items.forEach((it, k) => {
      const last = k === items.length - 1
      if (it.kind === 'seg') {
        pos += it.l
        const end = last ? nj : newNode(add(ci!, axes.x, pos))
        member(group, f, cur, end, it.seg, vecxz, pDelta)
        cur = end
      } else {
        const next = last ? nj : newNode(add(ci!, axes.x, pos))
        const adjacent = [items[k - 1], items[k + 1]].filter((x): x is Extract<Item, { kind: 'seg' }> => x?.kind === 'seg')
        if (it.type === 'VH1A' || it.type === 'MH1A') hinge(group, f, it, cur, next, axes, adjacent.length ? adjacent : segs, segs[0].seg, total)
        else joint(group, f, it, cur, next, axes, segs[0].seg, total)
        cur = next
      }
    })
  }

  /** One elastic segment: a Timoshenko beam when it has shear areas, else an Euler–Bernoulli beam. P-delta groups add geometric stiffness.
   * Perform names inertias by the axis they are about (I22 about axis 2, I33 about axis 3) and axis 2 is OpenSees' local y, so I22 is
   * `Iy` and I33 (bending in the 1–2 plane, a beam's vertical bending) is `Iz`; shear areas go along their axis (As2 is `Avy`). */
  function member(group: number, f: FrameElement, a: number, b: number, s: ElasticSegment, vecxz: number, pDelta: number) {
    if (s.as2 > 0 && s.as3 > 0) {
      element(group, f.no, ['ElasticTimoshenkoBeam', a, b, s.e, s.g, s.a, s.j, s.i2, s.i3, s.as2, s.as3, vecxz, ...(pDelta ? ['-geomNonlinear'] : [])], f.line)
    } else {
      if (pDelta) notes.add('info', 'P-delta on frame segments without shear areas is not applied (needs a PDelta transformation per member).', f.line)
      element(group, f.no, ['elasticBeamColumn', a, b, s.a, s.e, s.g, s.j, s.i2, s.i3, vecxz], f.line)
    }
  }

  /**
   * A zero-length part between two coincident nodes. EC3D: code 0 rigid, code 1 a spring of the listed stiffness (Perform writes 1.0 for a
   * release). Rigid DOFs of a member along a global axis are tied with equalDOF; springs are zero-length elastic springs. Hinges (VH1A,
   * MH1A) are rigid in phase 1.
   */
  function joint(group: number, f: FrameElement, p: { type: string; no: number; name: string }, a: number, b: number, axes: ReturnType<typeof frameAxes>, ref: ElasticSegment, length: number) {
    if (p.type !== 'EC3D') return notes.add('error', `Zero-length component ${p.type} is not supported.`, f.line)
    const c = comp('EC3D', p.no)
    const k = c && safe(() => connection(c), `EC3D ${p.no}`)
    if (!k) return
    // Local DOFs in Perform order (axial, 2-shear, 3-shear, 2-moment, 3-moment, torsion). 2-moment is bending in the 1–2 plane, a rotation
    // about axis 3 (**verify**); as OpenSees zeroLength directions (local x, y, z, rx, ry, rz) that is 1, 2, 3, 6, 5, 4.
    const local = [1, 2, 3, 6, 5, 4]
    const dirs: Vec3[] = [axes.x, axes.y, axes.z, axes.z, axes.y, axes.x]
    const aligned = (v: Vec3) => v.findIndex((x) => Math.abs(Math.abs(x) - 1) < 1e-6)
    const tied: number[] = [], penalty: number[] = []
    for (const [base, idx] of [[0, [0, 1, 2]], [3, [3, 4, 5]]] as const) {
      const rigid = idx.filter((i) => !k.codes[i])
      if (rigid.length === 3) tied.push(base + 1, base + 2, base + 3) // all three: the same in any axes
      else for (const i of rigid) {
        const g = aligned(dirs[i])
        if (g >= 0) tied.push(g + 1 + base)
        else penalty.push(i)
      }
    }
    if (tied.length) tie(a, b, tied.sort((x, y) => x - y))
    const springs = [0, 1, 2, 3, 4, 5].filter((i) => k.codes[i] && k.stiffness[i] > 0)
    if (penalty.length) notes.add('info', 'An EC3D connection rigid in some but not all translations (or rotations) of a member skewed to the global axes uses penalty springs (10⁴ × the member\'s EA/L or EI/L) for those DOFs.', f.line)
    const kt = round(1e4 * ref.e * ref.a / length), kr = round(1e4 * ref.e * Math.max(ref.i2, ref.i3) / length)
    const all = [...springs.map((i) => ({ i, k: k.stiffness[i] })), ...penalty.map((i) => ({ i, k: i < 3 ? kt : kr }))]
    if (all.length) element(group, f.no, ['zeroLength', a, b, '-mat', ...all.map((x) => elastic(x.k)), '-dir', ...all.map((x) => local[x.i]), '-orient', ...axes.x.map(round), ...axes.y.map(round)], f.line)
  }

  /**
   * A VH1A (shear, along axis 2) or MH1A (moment, bending in the 1–2 plane: about axis 3) hinge: a zero-length element whose hinge
   * direction is HystereticSM on Perform's backbone (`materials.ts`), the other five penalty springs (10⁴ × the
   * member's EA/L or EI/L). A rigid-plastic hinge (initial stiffness 0) is elastic up to Y at 100 × the adjoining segment's stiffness:
   * 12EI/l³ in series with GA/l in shear, 4EI/l in bending. The hinge axes and the sign of an asymmetric MH1A are **to verify**.
   */
  function hinge(group: number, f: FrameElement, p: { type: string; no: number; name: string }, a: number, b: number, axes: ReturnType<typeof frameAxes>, adjacent: { l: number; seg: ElasticSegment }[], ref: ElasticSegment, length: number) {
    const c = comp(p.type, p.no)
    if (!c) return notes.add('error', `${p.type} ${p.no} not found.`, f.line)
    const shear = p.type === 'VH1A'
    const stiff = ({ l, seg: s }: { l: number; seg: ElasticSegment }) => shear ? 1 / (l ** 3 / (12 * s.e * s.i3) + (s.as2 > 0 ? l / (s.g * s.as2) : 0)) : (4 * s.e * s.i3) / l // the 1–2 plane: I33
    const penalty = 100 * Math.min(...adjacent.map(stiff))
    const key = `${p.type}${p.no}:${round(penalty)}`
    let mat = materialTags.get(key)
    if (mat === undefined) {
      mat = safe(() => {
        const bb = backbone(c)
        const pos = sidePoints(bb, 'pos', penalty), negative = sidePoints(bb, 'neg', penalty)
        const target = energyTarget(p.type, bb, pos)
        const pinch = target ? fitPinch(pos, negative, target.amplitude, target.factor) : 1
        const t = nextMaterial++
        call('uniaxialMaterial', ['HystereticSM', t, ...hystereticSmArgs(pos, negative, pinch).map(roundNum)], c.line, c.name)
        return t
      }, `${p.type} ${p.no}`)
      if (mat === undefined) return
      materialTags.set(key, mat)
    }
    notes.add('info', 'VH1A shear and MH1A moment hinges are HystereticSM springs on all of Perform\'s backbone points, pinching fitted to the energy factor (no cyclic degradation); rigid-plastic ones are elastic up to yield at 100 × the adjoining segment\'s stiffness. Hinge axes (VH1A along axis 2, MH1A about axis 3) are assumed: verify one against Perform.', f.line)
    const dir = shear ? 2 : 6
    const kt = round(1e4 * ref.e * ref.a / length), kr = round(1e4 * ref.e * Math.max(ref.i2, ref.i3) / length)
    const others = [1, 2, 3, 4, 5, 6].filter((d) => d !== dir)
    element(group, f.no, ['zeroLength', a, b, '-mat', mat, ...others.map((d) => elastic(d <= 3 ? kt : kr)), '-dir', dir, ...others, '-orient', ...axes.x.map(round), ...axes.y.map(round)], f.line)
  }

  // ---- loads and analysis ----------------------------------------------------------------------------------------------------------------
  const analysisCommands: AnalysisCommand[] = [{ type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: {} }]
  const gravity = m.gravity[0]
  if (m.gravity.length > 1) notes.add('info', `Only the first gravity case (${gravity.name}) becomes an analysis block.`)
  const patternTags: number[] = []
  m.patterns.forEach((p, k) => {
    const tag = k + 1
    const factor = gravity?.factors.find((x) => x.pattern === p.name)?.factor
    call('timeSeries', ['Linear', tag])
    call('pattern', ['Plain', tag, tag, ...(factor !== undefined && factor !== 1 ? ['-fact', factor] : [])], 0, `${p.name} ${p.description}`.trim())
    for (const l of p.loads) call('load', [l.node, ...l.values])
    if (factor !== undefined) patternTags.push(tag)
  })
  if (gravity && patternTags.length) {
    analysisCommands.push({ type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: patternTags, steps: 1, holdLoads: 'Yes' } })
    if (stagedTags.length) analysisCommands.push({ type: 'ANALYSIS_BLOCK', blockId: 'install-staged', params: {} })
    notes.add('info', `Gravity case ${gravity.name}: ${gravity.factors.map((x) => `${x.factor} × ${x.pattern}`).join(' + ')} (pattern -fact).`)
  }
  const massDofs = [...masses.values()].reduce((k, v) => k + v.filter((x) => x > 0).length, 0)
  analysisCommands.push({ type: 'ANALYSIS_BLOCK', blockId: 'run-eigen-analysis', params: { modes: Math.max(1, Math.min(opts.modes ?? 12, massDofs - 2)) } }) // OpenSees' ARPACK fails on as many modes as mass DOFs, or one fewer
  notes.add('info', 'Frame local axes assume axis 2 is +H1 for vertical members and upward otherwise, rotated by beta; check one column and one beam against Perform.')
  if (m.sections.length) notes.add('info', `${m.sections.length} structure sections are not imported yet.`)
  return { calls, diagnostics: notes.list(), units, analysisCommands, elementTags, stagedTags }
}

/** Initial modulus of a fiber material. */
/** Fibers across an auto-sized (SWEL) wall section. */
const AUTO_FIBERS = 8

function initialModulus(c: P3dComponent): number {
  if (c.type === 'EM1A') return elasticFiberMaterial(c).compression
  const v = c.lines.slice(c.lines.findIndex((l) => /RELATIONSHIP/.test(l)) + 1).map((l) => l.trim()).find((l) => /^[-\d.]/.test(l))
  const e = Number(v?.split(/\s+/)[0])
  if (!(e > 0)) throw new Error('no initial modulus')
  return e
}

/** ZF3D bending and axial stiffness multiples. */
function zoneMultiples(c: P3dComponent): [number, number] {
  const at = c.lines.findIndex((l) => /Multiple\s+Multiple/.test(l))
  const v = c.lines.slice(at + 1).map((l) => l.trim().split(/\s+/).map(Number)).find((x) => x.length >= 2 && x.every(Number.isFinite))
  return v ? [v[0], v[1]] : [10, 10]
}
