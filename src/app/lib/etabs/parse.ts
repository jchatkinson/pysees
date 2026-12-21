/**
 * Reads an ETABS text model (`.e2k`) into typed tables. Static and forgiving: an unknown section or record is noted, never fatal.
 * Format and the meaning assumed for each field: `docs/etabs-import-plan.md`.
 */
import type { ImportDiagnostic } from '@/app/lib/scriptImport/types'

/** One record: its tokens (quotes removed, `""` → `"`), whether each was quoted, and its line. */
export interface Rec { toks: string[]; quoted: boolean[]; line: number }

export interface E2kStory { name: string; height?: number; elev?: number; tower?: string; line: number }
export interface E2kGrid { system: string; label: string; dir: 'X' | 'Y'; coord: number }
export interface E2kMaterial { name: string; type: string; e?: number; u?: number; w: number; line: number }
export interface Mods { [key: string]: number }
export interface E2kFrameSection { name: string; material?: string; shape: string; dims: Record<string, number>; file?: string; mods: Mods; line: number }
export interface E2kShellProp { name: string; propType: string; material?: string; modeling?: string; thickness?: number; oneWay: boolean; mods: Mods; deck?: { slabDepth: number; ribDepth: number }; line: number }
export interface E2kPoint { x: number; y: number; dz: number }
export interface E2kLine { kind: 'BEAM' | 'COLUMN' | 'BRACE' | string; i: string; j: string; below: number; line: number }
export interface E2kArea { kind: 'PANEL' | 'FLOOR' | 'AREA' | string; points: string[]; below: number[]; line: number }
/** An object's assign at one story: the record's key/value fields after the object and story names. */
export interface E2kAssign { obj: string; story: string; f: Fields; line: number }
export interface E2kPattern { name: string; type: string; selfWeight: number; line: number }
export interface E2kUserLoad { pattern: string; kind: 'SEISMIC' | 'WIND'; story: string; diaphragm: string; fx: number; fy: number; mz: number; at?: [number, number]; line: number }
export interface E2kObjLoad { obj: string; story: string; type: string; dir?: string; pattern?: string; value?: number; set?: string; f: Fields; line: number }
export interface E2kFunction { name: string; type: string; specType?: string; values: [number, number][]; file?: string; line: number }
export interface E2kMassSource { name: string; elements: boolean; added: boolean; loads: boolean; lateral: boolean; vertical: boolean; lumpAtStories: boolean; isDefault: boolean; patterns: [string, number][]; line: number }
export interface E2kCase {
  name: string; type: string; loads: [string, number][]; maxModes?: number
  accel: { dir: string; func: string; sf: number }[]; damping?: number; eccentricity?: number; modalCase?: string; line: number
}
export interface E2kCombo { name: string; type: string; items: { name: string; isCombo: boolean; sf: number }[]; line: number }

export interface E2kModel {
  program: string; version: string
  units: { force: string; length: string }
  mergeTol: number
  stories: E2kStory[]
  gridSystems: Map<string, string>
  grids: E2kGrid[]
  diaphragms: Map<string, string>
  materials: Map<string, E2kMaterial>
  frameSections: Map<string, E2kFrameSection>
  /** Auto-select lists: name → the start section. */
  autoSections: Map<string, string>
  shellProps: Map<string, E2kShellProp>
  points: Map<string, E2kPoint>
  lines: Map<string, E2kLine>
  areas: Map<string, E2kArea>
  pointAssigns: E2kAssign[]
  lineAssigns: E2kAssign[]
  areaAssigns: E2kAssign[]
  patterns: E2kPattern[]
  userLoads: E2kUserLoad[]
  /** Patterns with code-generated (auto) seismic or wind loads. */
  autoLateral: Map<string, number>
  loadSets: Map<string, [string, number][]>
  pointLoads: E2kObjLoad[]
  lineLoads: E2kObjLoad[]
  areaLoads: E2kObjLoad[]
  functions: Map<string, E2kFunction>
  massSources: E2kMassSource[]
  pDelta: boolean
  mesh: { floor?: number; wall?: number }
  cases: Map<string, E2kCase>
  combos: E2kCombo[]
  edgeReleases: number
  curvedEdges: number
  diagnostics: ImportDiagnostic[]
}

/** A record's `KEY value` fields: the first value after each bare key. */
export class Fields {
  readonly rec: Rec
  private from: number
  constructor(rec: Rec, from = 0) { this.rec = rec; this.from = from }
  /** The token after the first bare `key` at or after the start, or undefined. */
  raw(key: string): string | undefined {
    const { toks, quoted } = this.rec
    for (let i = this.from; i < toks.length - 1; i++) if (!quoted[i] && toks[i] === key) return toks[i + 1]
    return undefined
  }
  num(key: string): number | undefined { const v = this.raw(key); const n = v === undefined ? NaN : Number(v); return Number.isFinite(n) ? n : undefined }
  str(key: string): string | undefined { return this.raw(key) }
  has(key: string): boolean { const { toks, quoted } = this.rec; for (let i = this.from; i < toks.length; i++) if (!quoted[i] && toks[i] === key) return true; return false }
  yes(key: string): boolean { return /^yes$/i.test(this.raw(key) ?? '') }
  /** Every `PREFIX…` key with a numeric value, e.g. `PROPMOD` → `{ F11: 0.5 }`. */
  prefixed(prefix: string): Mods {
    const out: Mods = {}, { toks, quoted } = this.rec
    for (let i = this.from; i < toks.length - 1; i++) {
      if (quoted[i] || !toks[i].startsWith(prefix) || toks[i] === prefix) continue
      const n = Number(toks[i + 1]); if (Number.isFinite(n)) out[toks[i].slice(prefix.length)] = n
    }
    return out
  }
}

/** Splits a line into tokens: `"quoted ""text"""` or bare runs; a quote ends a token even without a space after it (`"PINNED"CARDINALPT`). */
export function tokenize(s: string): { toks: string[]; quoted: boolean[] } {
  const toks: string[] = [], quoted: boolean[] = []
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue }
    if (c === '"') {
      let out = ''; i++
      while (i < s.length) {
        if (s[i] === '"') { if (s[i + 1] === '"') { out += '"'; i += 2; continue } i++; break }
        out += s[i++]
      }
      toks.push(out); quoted.push(true)
    } else {
      let j = i
      while (j < s.length && s[j] !== ' ' && s[j] !== '\t' && s[j] !== '"' && s[j] !== '\r') j++
      toks.push(s.slice(i, j)); quoted.push(false); i = j
    }
  }
  return { toks, quoted }
}

const num = (s: string | undefined) => { const n = Number(s); return Number.isFinite(n) ? n : NaN }

/** Sections with nothing for the analysis model (design settings, drawing aids, reinforcement): skipped silently. */
const SILENT = /DESIGN PREFERENCES|^LOG$|PROJECT INFORMATION|TABLE SETS|DIMENSION LINES|DEVELOPED ELEVATION|REBAR|CONCRETE SECTIONS|PIER\/SPANDREL|GROUPS|NAMED SETS|^END OF MODEL|^File |^TOWERS$|DESIGN STRIPS|^STRIP/
/** Sections that carry structure PySees does not import: listed once each. */
const IGNORED = /TENDON|PANEL ZONE|LINK PROPERTIES|SECTION CUTS|SOIL PROFILES|FOOTINGS|GENERALIZED DISPLACEMENTS|AUTO CONSTRUCTION|SPRING PROPERTIES|NONLINEAR|HINGE|LINK ASSIGNS|LINK CONNECTIVITIES|TENDON/

export function parseE2k(text: string): E2kModel {
  const m: E2kModel = {
    program: '', version: '', units: { force: '', length: '' }, mergeTol: 0, stories: [], gridSystems: new Map(), grids: [], diaphragms: new Map(),
    materials: new Map(), frameSections: new Map(), autoSections: new Map(), shellProps: new Map(), points: new Map(), lines: new Map(), areas: new Map(),
    pointAssigns: [], lineAssigns: [], areaAssigns: [], patterns: [], userLoads: [], autoLateral: new Map(), loadSets: new Map(), pointLoads: [], lineLoads: [],
    areaLoads: [], functions: new Map(), massSources: [], pDelta: false, mesh: {}, cases: new Map(), combos: [], edgeReleases: 0, curvedEdges: 0, diagnostics: [],
  }
  const ignored = new Map<string, number>()
  const unknown = new Map<string, number>()
  let section = '', tower: string | undefined
  const lines = text.split('\n')
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n]
    if (raw.startsWith('$')) { section = raw.slice(1).trim().replace(/\s+/g, ' '); if (section.startsWith('STORIES')) section = 'STORIES'; continue }
    if (!raw.trim()) continue
    const { toks, quoted } = tokenize(raw)
    const rec: Rec = { toks, quoted, line: n + 1 }
    if (SILENT.test(section)) continue
    if (IGNORED.test(section)) { if (!ignored.has(section)) ignored.set(section, n + 1); continue }
    const head = toks[0]
    const f = (from: number) => new Fields(rec, from)
    switch (head) {
      case 'PROGRAM': m.program = toks[1] ?? ''; m.version = f(1).str('VERSION') ?? ''; break
      case 'UNITS': m.units = { force: toks[1] ?? '', length: toks[2] ?? '' }; break
      case 'PREFERENCE': m.mergeTol = f(1).num('MERGETOL') ?? 0; break
      case 'TITLE1': case 'TITLE2': case 'RLLF': case 'ACTIVEDOF': case 'MODELHINGESINLINKS': case 'PIERNAME': case 'SPANDRELNAME': case 'TOWER': break
      // In a multi-tower file `TOWER` names the first story of each tower's list; the rest follow it.
      case 'STORY': { tower = f(2).str('TOWER') ?? tower; m.stories.push({ name: toks[1], height: f(2).num('HEIGHT'), elev: f(2).num('ELEV'), tower, line: rec.line }); break }
      case 'GRIDSYSTEM': m.gridSystems.set(toks[1], f(2).str('TYPE') ?? 'CARTESIAN'); break
      case 'GRID': {
        const dir = f(2).str('DIR'), coord = f(2).num('COORD')
        if ((dir === 'X' || dir === 'Y') && coord !== undefined) m.grids.push({ system: toks[1], label: f(2).str('LABEL') ?? '', dir, coord })
        else note(m, 'warning', 'A grid line that is not a straight X or Y line (general or cylindrical grid) is skipped.', rec.line)
        break
      }
      case 'DIAPHRAGM': m.diaphragms.set(toks[1], (f(2).str('TYPE') ?? 'RIGID').toUpperCase()); break
      case 'MATERIAL': {
        const name = toks[1], g = f(2)
        const mat = m.materials.get(name) ?? { name, type: '', w: 0, line: rec.line }
        mat.type = g.str('TYPE') ?? mat.type
        const w = g.num('WEIGHTPERVOLUME'); if (w !== undefined) mat.w = w
        const e = g.num('E') ?? g.num('E1'); if (e !== undefined) mat.e = e
        const u = g.num('U') ?? g.num('U12'); if (u !== undefined) mat.u = u
        m.materials.set(name, mat)
        break
      }
      case 'FRAMESECTION': {
        const name = toks[1], g = f(2)
        const s = m.frameSections.get(name) ?? { name, shape: '', dims: {}, mods: {}, line: rec.line }
        s.material = g.str('MATERIAL') ?? s.material
        s.shape = g.str('SHAPE') ?? s.shape
        s.file = g.str('FILE') ?? s.file
        for (const k of ['D', 'B', 'TF', 'TW', 'T2', 'TF2', 'DIS', 'A', 'AS2', 'AS3', 'I33', 'I22', 'I23', 'J', 'S33', 'S22', 'Z33', 'Z22', 'R33', 'R22']) { const v = g.num(k); if (v !== undefined) s.dims[k] = v }
        for (const k of ['AMOD', 'A2MOD', 'A3MOD', 'JMOD', 'I2MOD', 'I3MOD', 'MMOD', 'WMOD']) { const v = g.num(k); if (v !== undefined) s.mods[k] = v }
        m.frameSections.set(name, s)
        break
      }
      case 'AUTOSECTION': { const start = f(2).str('STARTSECTION'); if (start) m.autoSections.set(toks[1], start); break }
      case 'SHELLPROP': {
        const name = toks[1], g = f(2)
        const s = m.shellProps.get(name) ?? { name, propType: '', oneWay: false, mods: {}, line: rec.line }
        s.propType = g.str('PROPTYPE') ?? s.propType
        s.material = g.str('MATERIAL') ?? g.str('CONCMATERIAL') ?? s.material
        s.modeling = g.str('MODELINGTYPE') ?? s.modeling
        s.thickness = g.num('SLABTHICKNESS') ?? g.num('WALLTHICKNESS') ?? s.thickness
        if (g.has('ONEWAYLOADDIST')) s.oneWay = g.yes('ONEWAYLOADDIST')
        const slab = g.num('DECKSLABDEPTH'), rib = g.num('DECKRIBDEPTH')
        if (slab !== undefined) s.deck = { slabDepth: slab, ribDepth: rib ?? 0 }
        for (const k of ['MMOD', 'WMOD']) { const v = g.num(k); if (v !== undefined) s.mods[k] = v }
        m.shellProps.set(name, s)
        break
      }
      case 'POINT': {
        const x = num(toks[2]), y = num(toks[3]), dz = toks[4] !== undefined && !quoted[4] ? num(toks[4]) : 0
        if (Number.isFinite(x) && Number.isFinite(y)) m.points.set(toks[1], { x, y, dz: Number.isFinite(dz) ? dz : 0 })
        else note(m, 'error', `Point "${toks[1]}" has no readable coordinates.`, rec.line)
        break
      }
      case 'LINE': m.lines.set(toks[1], { kind: toks[2], i: toks[3], j: toks[4], below: num(toks[5]) || 0, line: rec.line }); break
      case 'AREA': {
        const k = num(toks[3])
        if (!Number.isInteger(k) || k < 3) { note(m, 'error', `Area "${toks[1]}" has an unreadable point count.`, rec.line); break }
        m.areas.set(toks[1], { kind: toks[2], points: toks.slice(4, 4 + k), below: toks.slice(4 + k, 4 + 2 * k).map((t) => num(t) || 0), line: rec.line })
        break
      }
      case 'POINTASSIGN': m.pointAssigns.push({ obj: toks[1], story: toks[2], f: f(3), line: rec.line }); break
      case 'LINEASSIGN': m.lineAssigns.push({ obj: toks[1], story: toks[2], f: f(3), line: rec.line }); break
      case 'AREAASSIGN': m.areaAssigns.push({ obj: toks[1], story: toks[2], f: f(3), line: rec.line }); break
      case 'AREAEDGERELEASE': m.edgeReleases++; break
      case 'AREACURVEDATA': if (f(3).has('CURVETYPE')) m.curvedEdges++; break
      case 'LOADPATTERN': m.patterns.push({ name: toks[1], type: f(2).str('TYPE') ?? '', selfWeight: f(2).num('SELFWEIGHT') ?? 0, line: rec.line }); break
      case 'SEISMIC': case 'WIND': readLateral(m, head, rec); break
      case 'WINDEXPOSURE': break
      case 'SHELLUNIFORMLOADSET': {
        const list = m.loadSets.get(toks[1]) ?? []
        const p = f(2).str('LOADPAT'), v = f(2).num('VALUE')
        if (p !== undefined && v !== undefined) list.push([p, v])
        m.loadSets.set(toks[1], list)
        break
      }
      case 'POINTLOAD': case 'LINELOAD': case 'AREALOAD': {
        const g = f(3)
        const type = g.str('TYPE') ?? ''
        const load: E2kObjLoad = { obj: toks[1], story: toks[2], type, dir: g.str('DIR'), pattern: g.str('LC'), value: g.num('FVAL'), f: g, line: rec.line }
        if (type === 'UNIFLOADSET') { const i = toks.indexOf('UNIFLOADSET'); load.set = toks[i + 1] }
        ;(head === 'POINTLOAD' ? m.pointLoads : head === 'LINELOAD' ? m.lineLoads : m.areaLoads).push(load)
        break
      }
      case 'FUNCTION': {
        const name = toks[1], g = f(2)
        const fn = m.functions.get(name) ?? { name, type: '', values: [], line: rec.line }
        fn.type = g.str('FUNCTYPE') ?? fn.type
        fn.specType = g.str('SPECTYPE') ?? fn.specType
        fn.file = g.str('FILE') ?? fn.file
        const tv = g.str('TIMEVAL')
        if (tv !== undefined) { const v = tv.trim().split(/\s+/).map(Number); for (let i = 0; i + 1 < v.length; i += 2) fn.values.push([v[i], v[i + 1]]) }
        m.functions.set(name, fn)
        break
      }
      case 'MASSSOURCE': {
        const g = f(2)
        m.massSources.push({ name: toks[1], elements: g.yes('INCLUDEELEMENTS'), added: g.yes('INCLUDEADDEDMASS'), loads: g.yes('INCLUDELOADS'), lateral: g.yes('INCLUDELATERALMASS'),
          vertical: g.yes('INCLUDEVERTICALMASS'), lumpAtStories: g.yes('LUMPATSTORIES'), isDefault: g.yes('ISDEFAULT'), patterns: [], line: rec.line })
        break
      }
      case 'MASSSOURCELOAD': { const s = m.massSources.find((x) => x.name === toks[1]); if (s) s.patterns.push([toks[2], num(toks[3]) || 0]); break }
      case 'PDELTA': { const method = f(1).str('METHOD'); if (method !== undefined && !/^none$/i.test(method)) m.pDelta = true; break }
      case 'AUTOMESHOPTIONS': case 'AUTORECTMESH': { const g = f(1); m.mesh = { floor: g.num('FLOORMESHMAXSIZE') ?? m.mesh.floor, wall: g.num('WALLMESHMAXSIZE') ?? m.mesh.wall }; break }
      case 'LOADCASE': readCase(m, rec); break
      case 'COMBO': {
        const name = toks[1], g = f(2)
        let c = m.combos.find((x) => x.name === name)
        if (!c) { c = { name, type: '', items: [], line: rec.line }; m.combos.push(c) }
        c.type = g.str('TYPE') ?? c.type
        const cs = g.str('LOADCASE'), cc = g.str('LOADCOMBO'), sf = g.num('SF') ?? 1
        if (cs !== undefined) c.items.push({ name: cs, isCombo: false, sf })
        if (cc !== undefined) c.items.push({ name: cc, isCombo: true, sf })
        break
      }
      default: if (head && !head.startsWith('$')) { if (!unknown.has(`${section}: ${head}`)) unknown.set(`${section}: ${head}`, n + 1) }
    }
  }
  for (const [s, line] of ignored) note(m, 'info', `Section "${s}" is not imported.`, line)
  for (const [s, line] of unknown) note(m, 'info', `Records "${s}" are not imported.`, line)
  return m
}

/** `SEISMIC`/`WIND` lines: a pattern's method, then user loads per story (`USERLOAD SET 1 "Story" "Diaph" FX … [XLOC … YLOC …]`). */
function readLateral(m: E2kModel, kind: 'SEISMIC' | 'WIND', rec: Rec) {
  const { toks } = rec, pattern = toks[1]
  const ui = toks.findIndex((t, i) => i > 1 && /^user ?loads?$/i.test(t) && !rec.quoted[i]) // bare USERLOAD
  const quotedUser = toks.findIndex((t, i) => i > 1 && /^USERLOAD$/i.test(t) && rec.quoted[i]) // WIND "x" "USERLOAD" SET "1" ...
  const at = ui > 0 ? ui : quotedUser
  const set = at > 0 ? toks.indexOf('SET', at) : -1
  if (set > 0) {
    const g = new Fields(rec, set + 4)
    const x = g.num('XLOC'), y = g.num('YLOC')
    m.userLoads.push({ pattern, kind, story: toks[set + 2], diaphragm: toks[set + 3], fx: g.num('FX') ?? 0, fy: g.num('FY') ?? 0, mz: g.num('MZ') ?? 0, ...(x !== undefined && y !== undefined ? { at: [x, y] } : {}), line: rec.line })
    return
  }
  // The pattern's method line: `SEISMIC "p" "User Loads"` (nothing to do) or a code (`"ASCE 7-10" DIR "X" …`), which PySees cannot generate.
  const method = toks[2] ?? ''
  if (!/^user ?loads?$/i.test(method) && !/^none$/i.test(method) && !m.autoLateral.has(pattern)) m.autoLateral.set(pattern, rec.line)
}

function readCase(m: E2kModel, rec: Rec) {
  const { toks } = rec, name = toks[1], g = new Fields(rec, 2)
  let c = m.cases.get(name)
  if (!c) { c = { name, type: '', loads: [], accel: [], line: rec.line }; m.cases.set(name, c) }
  c.type = g.str('TYPE') ?? c.type
  const lp = g.str('LOADPAT'); if (lp !== undefined) c.loads.push([lp, g.num('SF') ?? 1])
  const acc = g.str('ACCEL'); if (acc !== undefined) c.accel.push({ dir: acc, func: g.str('FUNC') ?? '', sf: g.num('SF') ?? 1 })
  c.maxModes = g.num('MAXMODES') ?? c.maxModes
  c.modalCase = g.str('MODALCASE') ?? c.modalCase
  if (g.has('CONSTDAMP')) c.damping = g.num('CONSTDAMP')
  if (g.has('ECCENRATIOTYPICAL')) c.eccentricity = g.num('ECCENRATIOTYPICAL')
}

function note(m: E2kModel, severity: ImportDiagnostic['severity'], message: string, line?: number) { m.diagnostics.push({ severity, message, line }) }

/** Whether a text looks like an `.e2k` (its first non-blank lines name the file or the program section). */
export const isE2k = (text: string) => /^\s*\$ (File |PROGRAM INFORMATION)/m.test(text.slice(0, 2000)) && /\$ (STORIES|POINT COORDINATES)/.test(text)
