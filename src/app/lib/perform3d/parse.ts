/**
 * Reader for Perform-3D's text echo of a structure (`<series>/ECHO.txt`) and of an analysis (`ECHO001.txt`), the files Perform writes
 * when an analysis series runs. Static and pure: it turns the fixed-format tables into a typed `P3dModel` and reports what it could not
 * read; `build.ts` maps that onto PySees. Plan: `docs/perform3d-import-plan.md`.
 */

export type Vec3 = [number, number, number]
export type Codes = [number, number, number, number, number, number]

export interface P3dDiagnostic { severity: 'error' | 'warning' | 'info'; message: string; line?: number }

/** One property set of a basic component, with its raw lines kept for the types `build.ts` reads itself. */
export interface P3dComponent { type: string; no: number; name: string; lines: string[]; line: number }

export interface ElasticSegment { e: number; g: number; j: number; i2: number; i3: number; a: number; as2: number; as3: number }
/** A wall fiber. A negative `area` is an area per unit panel length, and `y` is then a fraction of the panel length (`fiberAt`). */
export interface Fiber { y: number; area: number; matType: string; matNo: number }
export interface OutOfPlane { bendingThickness: number; e: number; torsionThickness: number; nu: number }
/** `SWIN` (fixed fibers) or `SWEL` (auto size: one material over the panel length at `thickness`). */
export interface WallSection { fibers?: Fiber[]; autoSize?: { thickness: number; matType: string; matNo: number }; outOfPlane: OutOfPlane }
export interface SlabSection { membrane: { thickness: number; matNo: number }; bending: { thickness: number; matNo: number } }
export interface Connection { codes: Codes; stiffness: Codes }
/** A YULRX backbone (`F-D Type` 1 = E-P-P, 3 = trilinear). Negative side absent = symmetric. Strength loss: L, R deformations and R/U ratio. */
export interface Backbone {
  initial: number
  pos: { y: number; u?: number; du?: number; dx?: number; dl?: number; dr?: number; ru?: number }
  neg?: { y: number; u?: number; du?: number; dx?: number; dl?: number; dr?: number; ru?: number }
  /** Energy dissipation factors: at Y, then (deformation, factor) pairs, then at X; or Y U L R X for hinges with strength loss. */
  energy?: number[]
  noTension?: boolean
}

export interface FramPart { type: string; no: number; lengthType: number; length: number; name: string }
export interface FramCompound { no: number; name: string; parts: FramPart[]; line: number }
export interface WallCompound { no: number; name: string; bending: { type: string; no: number }; shear: { no: number; thickness: number }; transverse: { thickness: number; modulus: number }; line: number }

export interface WallElement { no: number; nodes: [number, number, number, number]; axis: string; compound: number; height: number; length: number; line: number }
export interface FrameElement { no: number; nodes: [number, number]; compType: string; compNo: number; beta: number; refAxis: number; endZone: [number, number]; line: number }
export interface SlabElement { no: number; nodes: [number, number, number, number]; axis: string; angle: number; sectType: string; sectNo: number; line: number }
export interface P3dGroup {
  no: number; type: 'WALL' | 'FRAM' | 'SLAB' | string; description: string; pDelta: number; betaK: number; line: number
  walls: WallElement[]; frames: FrameElement[]; slabs: SlabElement[]
}

export interface P3dPattern { name: string; description: string; loads: { node: number; values: Codes }[] }
export interface P3dGravity { name: string; factors: { pattern: string; factor: number }[] }
export interface P3dStructureSection { no: number; name: string; description: string; cuts: { group: number; elem: number; end: string }[] }

export interface P3dModel {
  version: string; name: string; description: string
  units: { force: string; length: string; g: number }
  nodes: Map<number, Vec3>
  restraints: { node: number; codes: Codes }[]
  /** One row per slaved DOF: `codes` names the DOF(s) of `node` slaved to `parent`. */
  constraints: { node: number; parent: number; codes: Codes }[]
  components: Map<string, Map<number, P3dComponent>>
  framCompounds: Map<number, FramCompound>
  wallCompounds: Map<number, WallCompound>
  groups: P3dGroup[]
  masses: Map<number, Codes>
  sections: P3dStructureSection[]
  /** From an analysis echo, when given. */
  patterns: P3dPattern[]
  gravity: P3dGravity[]
  removed: { group: number; elem: number }[]
  diagnostics: P3dDiagnostic[]
}

const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eEdD][-+]?\d+)?$/
const isNum = (s: string) => NUM.test(s)
const num = (s: string) => Number(s.replace(/[dD]/, 'e'))
/** The numeric tokens of a line, in order (text tokens are skipped). */
export const numbers = (line: string) => line.trim().split(/\s+/).filter(isNum).map(num)
const tokens = (line: string) => line.trim().split(/\s+/).filter(Boolean)
const codes = (xs: number[]) => xs.slice(0, 6) as Codes

/** Whether the text is a Perform-3D structure echo (`ECHO.txt`). */
export const isPerformEcho = (text: string) => /PERFORM3D/.test(text.slice(0, 2000)) && /PROCESS STRUCTURE DATA/.test(text.slice(0, 4000))
/** Whether the text is a Perform-3D analysis echo (`ECHO001.txt` …). */
export const isPerformAnalysisEcho = (text: string) => /PERFORM3D/.test(text.slice(0, 2000)) && /RUN NEXT ANALYSIS IN LIST/.test(text.slice(0, 4000))

interface Block { kind: string; title: string; start: number; lines: string[] }

/** Splits an echo into its ` *KIND : title` sections (line numbers are 1-based). */
function blocks(lines: string[]): Block[] {
  const out: Block[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^ \*([A-Z]+) : (.*)$/.exec(lines[i])
    if (m) out.push({ kind: m[1], title: m[2].trim(), start: i + 1, lines: [] })
    else if (out.length) out[out.length - 1].lines.push(lines[i])
  }
  return out
}

/** Expands a `First Last Diff` range. */
function range(first: number, last: number, diff: number): number[] {
  const out: number[] = []
  for (let n = first; diff > 0 ? n <= last : n === first; n += diff || 1) { out.push(n); if (!diff) break }
  return out
}

export function emptyP3dModel(): P3dModel {
  return {
    version: '', name: '', description: '', units: { force: '', length: '', g: 0 }, nodes: new Map(), restraints: [], constraints: [], components: new Map(),
    framCompounds: new Map(), wallCompounds: new Map(), groups: [], masses: new Map(), sections: [], patterns: [], gravity: [], removed: [], diagnostics: [],
  }
}

/** Reads a structure echo, and optionally analysis echoes for loads, gravity cases and removed elements. */
export function parsePerformEcho(text: string, analysisTexts: string[] = []): P3dModel {
  const m = emptyP3dModel()
  const lines = text.split(/\r?\n/)
  const head = lines.slice(0, 40).join('\n')
  m.version = /PROGRAM VERS\s+(\S+)/.exec(head)?.[1] ?? ''
  m.name = /STRUCTURE NAME\s+=\s*(.*)/.exec(head)?.[1].trim() ?? ''
  m.description = /STRUCTURE DESCRIPTION\s+=\s*(.*)/.exec(head)?.[1].trim() ?? ''
  for (const b of blocks(lines)) {
    try {
      switch (b.kind) {
        case 'UNITS': units(b, m); break
        case 'NODES': nodes(b, m); break
        case 'RESTRAINTS': restraints(b, m); break
        case 'CONSTRAINTS': constraints(b, m); break
        case 'COMPONENTS': components(b, m); break
        case 'COMPOUND': compounds(b, m); break
        case 'ELEMENTS': group(b, m); break
        case 'MASSES': masses(b, m); break
        case 'SECTION': section(b, m); break
        case 'DRIFTS': break
        default: m.diagnostics.push({ severity: 'info', message: `Echo section "*${b.kind} : ${b.title}" is not imported.`, line: b.start })
      }
    } catch (e) {
      m.diagnostics.push({ severity: 'error', message: `Could not read "*${b.kind} : ${b.title}": ${e instanceof Error ? e.message : String(e)}`, line: b.start })
    }
  }
  for (const t of analysisTexts) analysis(t.split(/\r?\n/), m)
  if (!m.nodes.size) m.diagnostics.push({ severity: 'error', message: 'No nodes found: this does not look like a Perform-3D structure echo (ECHO.txt).' })
  return m
}

function units(b: Block, m: P3dModel) {
  const t = b.lines.join('\n')
  m.units.force = /Force unit\s*=\s*(\S+)/.exec(t)?.[1] ?? ''
  m.units.length = /Length unit\s*=\s*(\S+)/.exec(t)?.[1] ?? ''
  m.units.g = num(/Gravity Accel\s*=\s*(\S+)/.exec(t)?.[1] ?? '0')
}

function nodes(b: Block, m: P3dModel) {
  for (const l of b.lines) {
    const t = tokens(l)
    if (t.length === 4 && /^\d+$/.test(t[0]) && t.slice(1).every(isNum)) m.nodes.set(Number(t[0]), [num(t[1]), num(t[2]), num(t[3])])
  }
}

/** Rows of six 0/1 codes followed by integers (`First Last Diff`, or `Parent First Last Diff`). */
function codeRows(b: Block, ints: number): number[][] {
  const out: number[][] = []
  for (const l of b.lines) {
    const t = tokens(l)
    if (t.length === 6 + ints && t.every((x) => /^-?\d+$/.test(x)) && t.slice(0, 6).every((x) => x === '0' || x === '1')) out.push(t.map(Number))
  }
  return out
}

function restraints(b: Block, m: P3dModel) {
  for (const r of codeRows(b, 3)) for (const node of range(r[6], r[7], r[8])) m.restraints.push({ node, codes: codes(r) })
}

function constraints(b: Block, m: P3dModel) {
  for (const r of codeRows(b, 4)) for (const node of range(r[7], r[8], r[9])) m.constraints.push({ node, parent: r[6], codes: codes(r) })
}

function components(b: Block, m: P3dModel) {
  const type = b.title.split(':')[0].trim()
  const sets = m.components.get(type) ?? new Map<number, P3dComponent>()
  m.components.set(type, sets)
  let cur: P3dComponent | undefined
  b.lines.forEach((l, i) => {
    const h = /^ (\w{4}) PROPERTY SET\s*(\d+) : (.*)$/.exec(l)
    if (h) { cur = { type: h[1], no: Number(h[2]), name: h[3].trim(), lines: [], line: b.start + i + 1 }; sets.set(cur.no, cur) }
    else cur?.lines.push(l)
  })
}

function compounds(b: Block, m: P3dModel) {
  const kind = /COMPONENT TYPE = (\w+)/.exec(b.lines.slice(0, 3).join('\n'))?.[1]
  let fram: FramCompound | undefined
  let wall: Partial<WallCompound> | undefined
  let afterModulus = false
  b.lines.forEach((l, i) => {
    const line = b.start + i + 1
    const f = /FRAM COMPOUND COMPONENT NO\.\s*(\d+) : (.*)$/.exec(l)
    if (f) { fram = { no: Number(f[1]), name: f[2].trim(), parts: [], line }; m.framCompounds.set(fram.no, fram); return }
    const w = /SHEAR WALL COMPOUND COMPONENT NO\.\s*(\d+) : (.*)$/.exec(l)
    if (w) { wall = { no: Number(w[1]), name: w[2].trim(), line }; afterModulus = false; return }
    if (kind === 'FRAM' && fram) {
      const p = /^\s+([A-Z0-9]{4})\s+(\d+)\s+(\d)\s+(\S+)\s+(?:(\S+E\S+)\s+)?(.*)$/.exec(l)
      if (p && isNum(p[4])) fram.parts.push({ type: p[1], no: Number(p[2]), lengthType: Number(p[3]), length: num(p[4]), name: p[6].trim() })
    }
    if (kind === 'WALL' && wall) {
      const bend = /Axis 2 bending\s+([A-Z0-9]{4})\s+(\d+)/.exec(l)
      if (bend) wall.bending = { type: bend[1], no: Number(bend[2]) }
      const shear = /Concrete shear\s+([A-Z0-9]{4})\s+(\d+)\s+(\S+)/.exec(l)
      if (shear) wall.shear = { no: Number(shear[2]), thickness: num(shear[3]) }
      if (/^\s+Thickness\s+Modulus\s*$/.test(l)) { afterModulus = true; return }
      const n = numbers(l)
      if (afterModulus && n.length === 2) {
        wall.transverse = { thickness: n[0], modulus: n[1] }
        afterModulus = false
        if (wall.bending && wall.shear) m.wallCompounds.set(wall.no!, wall as WallCompound)
        else m.diagnostics.push({ severity: 'warning', message: `Wall compound ${wall.no} (${wall.name}) has parts this reader does not know; skipped.`, line: wall.line })
      }
    }
  })
}

function group(b: Block, m: P3dModel) {
  const no = Number(/GROUP NO\.\s*(\d+)/.exec(b.title)?.[1])
  const t = b.lines.join('\n')
  const g: P3dGroup = {
    no, type: /ELEMENT TYPE = (\w+)/.exec(t)?.[1] ?? '', description: /Description\s+=\s*(.*)/.exec(t)?.[1].trim() ?? '',
    pDelta: Number(/P-delta (?:key|code)\s+=\s*(\d+)/.exec(t)?.[1] ?? 0), betaK: num(/Beta-K factor\s+=\s*(\S+)/.exec(t)?.[1] ?? '0'), line: b.start,
    walls: [], frames: [], slabs: [],
  }
  m.groups.push(g)
  const L = b.lines
  for (let i = 0; i < L.length; i++) {
    const line = b.start + i + 1
    if (g.type === 'WALL') {
      const r = /^\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s/.exec(L[i])
      if (!r) continue
      const d = /Axis 2 =\s*(\S+),\s*Dimension along Axis 3 =\s*(\S+)/.exec(L[i + 1] ?? '')
      g.walls.push({ no: Number(r[1]), nodes: [r[2], r[3], r[4], r[5]].map(Number) as WallElement['nodes'], axis: r[6], compound: Number(r[7]), height: d ? num(d[1]) : 0, length: d ? num(d[2]) : 0, line })
    } else if (g.type === 'FRAM') {
      const r = /^\s+(\d+)\s+(\d+)\s+(\d+)\s+([A-Z0-9]{4})\s+(\d+)\s+(\S+)\s+(\d)\s+(.*)$/.exec(L[i])
      if (!r) continue
      const z = r[8].trim().split(/\s+/).filter(isNum).map(num)
      g.frames.push({ no: Number(r[1]), nodes: [Number(r[2]), Number(r[3])], compType: r[4], compNo: Number(r[5]), beta: num(r[6]), refAxis: Number(r[7]), endZone: [z.at(-2) ?? 0, z.at(-1) ?? 0], line })
    } else if (g.type === 'SLAB') {
      const r = /^\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([A-Z0-9]{4})\s+(\d+)\s/.exec(L[i])
      if (!r) continue
      g.slabs.push({ no: Number(r[1]), nodes: [r[2], r[3], r[4], r[5]].map(Number) as SlabElement['nodes'], axis: r[6], angle: num(r[7]), sectType: r[8], sectNo: Number(r[9]), line })
    } else {
      m.diagnostics.push({ severity: 'warning', message: `Element group ${no} (${g.description}) has element type ${g.type}, which is not imported.`, line: b.start })
      return
    }
  }
}

function masses(b: Block, m: P3dModel) {
  for (const l of b.lines) {
    const t = tokens(l)
    if (t.length === 7 && /^\d+$/.test(t[0]) && t.slice(1).every(isNum)) m.masses.set(Number(t[0]), codes(t.slice(1).map(num)))
  }
}

function section(b: Block, m: P3dModel) {
  const t = b.lines.join('\n')
  const s: P3dStructureSection = { no: Number(/SECTION NO\.\s*(\d+)/.exec(b.title)?.[1]), name: /Name\s+=\s*(.*)/.exec(t)?.[1].trim() ?? '', description: /Description\s+=\s*(.*)/.exec(t)?.[1].trim() ?? '', cuts: [] }
  for (const l of b.lines) {
    const r = /^\s+(\d+)\s+(\d+)\s+([IJKL])\s*$/.exec(l)
    if (r) s.cuts.push({ group: Number(r[1]), elem: Number(r[2]), end: r[3] })
  }
  m.sections.push(s)
}

/** Loads, gravity cases and removed elements from an analysis echo. */
function analysis(lines: string[], m: P3dModel) {
  for (const b of blocks(lines)) {
    if (b.kind === 'NODALOAD') {
      const t = b.lines.join('\n')
      const p: P3dPattern = { name: /Pattern Name\s+=\s*(\S+)/.exec(t)?.[1] ?? '', description: /Description\s+=\s*(.*)/.exec(t)?.[1].trim() ?? '', loads: [] }
      for (const l of b.lines) {
        const r = tokens(l)
        if (r.length === 7 && /^\d+$/.test(r[0]) && r.slice(1).every(isNum)) p.loads.push({ node: Number(r[0]), values: codes(r.slice(1).map(num)) })
      }
      if (!m.patterns.some((q) => q.name === p.name)) m.patterns.push(p)
    } else if (b.kind === 'BUILD') {
      for (const l of b.lines) {
        const r = /^\s+(\d+)\s+(\d+)\s+([AD])\b/.exec(l)
        if (r?.[3] === 'D') m.removed.push({ group: Number(r[1]), elem: Number(r[2]) })
        else if (r) m.removed = m.removed.filter((x) => !(x.group === Number(r[1]) && x.elem === Number(r[2])))
      }
    } else if (b.kind === 'SGRAV') {
      const name = /Load Case Name\s+=\s*(.*)/.exec(b.lines.join('\n'))?.[1].trim() ?? ''
      const g: P3dGravity = { name, factors: [] }
      let on = false
      for (const l of b.lines) {
        if (/Name\s+Factor/.test(l)) { on = true; continue }
        const r = /^\s+(\S+)\s+(\S+)\s*$/.exec(l)
        if (on && r && isNum(r[2])) g.factors.push({ pattern: r[1], factor: num(r[2]) })
        else if (on && g.factors.length) on = false
      }
      if (name && !m.gravity.some((x) => x.name === name)) m.gravity.push(g)
    }
  }
}

// ---- typed readers for the property sets build.ts uses -------------------------------------------------------------------------

/** The numbers on the lines after the first line matching `marker`. */
function after(c: P3dComponent, marker: RegExp, count: number): number[] {
  const at = c.lines.findIndex((l) => marker.test(l))
  if (at < 0) throw new Error(`${c.type} ${c.no}: "${marker.source}" not found`)
  const out: number[] = []
  for (const l of c.lines.slice(at + 1)) { out.push(...numbers(l)); if (out.length >= count) break }
  if (out.length < count) throw new Error(`${c.type} ${c.no}: expected ${count} values`)
  return out.slice(0, count)
}

/** The `Sect Type` (and following key) value line under the first header. */
const sectType = (c: P3dComponent) => numbers(c.lines.find((l) => numbers(l).length > 0 && /^\s+\d+(\s+\d+)*\s*$/.test(l)) ?? '')[0]

export function elasticSegment(c: P3dComponent): ElasticSegment {
  if (sectType(c) !== 1) throw new Error(`${c.type} ${c.no} (${c.name}): section type ${sectType(c)} (non-uniform) is not supported`)
  const [e, g, j, i2, i3, a, as2, as3] = after(c, /Shr Area/, 8)
  return { e, g, j, i2, i3, a, as2, as3 }
}

function outOfPlane(c: P3dComponent): OutOfPlane {
  const [bendingThickness, e, torsionThickness, nu] = after(c, /Thickness\s+Modulus\s+Thickness\s+Ratio/, 4)
  return { bendingThickness, e, torsionThickness, nu }
}

/** A fiber's position and area in a panel of the given length, resolving the proportional form (negative area). */
export const fiberAt = (f: Fiber, panelLength: number) => (f.area < 0 ? { y: f.y * panelLength, area: -f.area * panelLength } : { y: f.y, area: f.area })

export function wallSection(c: P3dComponent): WallSection {
  const oop = outOfPlane(c)
  if (c.type === 'SWEL') {
    const at = c.lines.findIndex((l) => /AUTO SIZE/.test(l))
    const row = c.lines.slice(at + 1).map((l) => /^\s+(\S+)\s+([A-Z0-9]{4})\s+(\d+)\s/.exec(l)).find((r) => r && isNum(r[1]))
    if (!row) throw new Error(`SWEL ${c.no}: auto-size row not found`)
    return { autoSize: { thickness: num(row[1]), matType: row[2], matNo: Number(row[3]) }, outOfPlane: oop }
  }
  const fibers: Fiber[] = []
  const at = c.lines.findIndex((l) => /STRUCTURAL FIBERS/.test(l))
  for (const l of c.lines.slice(at + 1)) {
    if (/Concrete Section|Steel Section|OUT-OF-PLANE|MONITORED/.test(l)) break
    const r = /^\s+(\S+)\s+(\S+)\s+([A-Z0-9]{4})\s+(\d+)\s/.exec(l)
    if (r && isNum(r[1]) && isNum(r[2])) fibers.push({ y: num(r[1]), area: num(r[2]), matType: r[3], matNo: Number(r[4]) })
  }
  if (!fibers.length) throw new Error(`SWIN ${c.no}: no fibers`)
  return { fibers, outOfPlane: oop }
}

export function slabSection(c: P3dComponent): SlabSection {
  const row = (name: string) => {
    const r = new RegExp(`^\\s+${name}\\s+(\\S+)\\s+SLME\\s+(\\d+)`).exec(c.lines.find((l) => new RegExp(`^\\s+${name}\\s`).test(l)) ?? '')
    if (!r) throw new Error(`ESLB ${c.no}: ${name} row not found`)
    return { thickness: num(r[1]), matNo: Number(r[2]) }
  }
  return { membrane: row('Membrane'), bending: row('Bending') }
}

export const slabMaterial = (c: P3dComponent) => { const [e, nu] = after(c, /Modulus\s+Ratio/, 2); return { e, nu } }
export const elasticFiberMaterial = (c: P3dComponent) => { const [tension, compression] = after(c, /Modulus\s+Modulus\s+Capacity/, 2); return { tension, compression } }
export const shearMaterial = (c: P3dComponent) => after(c, /^\s+Modulus\s*$/, 1)[0]

export function connection(c: P3dComponent): Connection {
  const v = after(c, /Stiffness\s+Stiffness/, 12)
  return { codes: codes(v), stiffness: codes(v.slice(6)) }
}

/**
 * A YULRX backbone of an inelastic material or hinge (SM1A, CM1A, MH1A, VH1A). Reads the relationship table, the strength-loss table and
 * the energy factors; `SYMMETRIC` / `NO STRENGTH` leave the negative (or tension) side out.
 */
export function backbone(c: P3dComponent): Backbone {
  // Keys: F-D type, shape, strength loss, …
  const loss = numbers(c.lines.find((l) => /^\s+\d+(\s+\d+){5,}\s*$/.test(l)) ?? '')[2]
  const rel = c.lines.findIndex((l) => /RELATIONSHIP/.test(l))
  if (rel < 0) throw new Error(`${c.type} ${c.no}: no action-deformation relationship`)
  const valueLine = c.lines.slice(rel + 1).find((l) => numbers(l).length > 0) ?? ''
  const v = numbers(valueLine)
  const symmetric = /SYMMETRIC/.test(valueLine)
  const none = /NO STRENGTH/.test(valueLine)
  const trilinear = /TRILINEAR/.test(c.lines[rel])
  const side = (xs: number[]) => trilinear ? { y: xs[0], u: xs[1], du: xs[2], dx: xs[3] } : { y: xs[0], dx: xs[1] }
  const per = trilinear ? 4 : 2
  const out: Backbone = { initial: v[0], pos: side(v.slice(1, 1 + per)) }
  if (!symmetric && !none && v.length >= 1 + 2 * per) out.neg = side(v.slice(1 + per, 1 + 2 * per))
  if (none) out.noTension = true
  if (c.type === 'CM1A') {
    // Concrete: the relationship is written compression first, then tension.
    out.pos = { y: v[1], dx: v[2] }
    out.neg = none ? undefined : { y: v[3], dx: v[4] }
  }
  if (loss) {
    const sl = c.lines.findIndex((l) => /STRENGTH LOSS/.test(l))
    const sv = sl >= 0 ? numbers(c.lines.slice(sl + 1).find((l) => numbers(l).length > 0) ?? '') : []
    if (sv.length >= 3) Object.assign(out.pos, { dl: sv[0], dr: sv[1], ru: sv[2] })
    if (sv.length >= 6 && out.neg) Object.assign(out.neg, { dl: sv[3], dr: sv[4], ru: sv[5] })
  }
  const en = c.lines.findIndex((l) => /ENERGY DISSIPATION FACTORS/.test(l))
  if (en >= 0) out.energy = numbers(c.lines.slice(en + 1).find((l) => /^\s+(Tens|Pos|Comp)/.test(l)) ?? '')
  return out
}
