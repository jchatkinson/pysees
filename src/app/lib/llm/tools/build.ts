import type { ModelWrite } from '@/app/lib/modelWrite'
import type { BaseUnits } from '@/app/lib/units/units'
import { CATEGORY_IDS, makeUnitContext, parseBaseUnits } from '@/app/lib/units/units'
import { parsePython } from '@/app/lib/scriptImport/python'
import { parseTcl } from '@/app/lib/scriptImport/tcl'
import { Builder } from '@/app/lib/scriptImport/build'
import { MODEL_FNS } from '@/app/lib/commands/decode'
import { importScript } from '@/app/lib/scriptImport'
import { initParamsOf } from '@/app/lib/project/open'
import { deriveProperties, type DrawTemplate } from '@/app/lib/editor/properties'
import { gridTemplate } from '@/app/lib/gridTemplate'
import { memberFrame } from '@/app/lib/memberFrame'
import { supportDofs } from '@/app/lib/editor/draw'
import { areaArgs, areaLoops } from '@/app/lib/areas'
import type { Model } from '@/app/types/model'
import { QTY_RULES } from '@/app/lib/units/quantities'
import type { Category } from '@/app/lib/units/units'
import { levelIndex, POINT_SCHEMA, S, TARGET_SCHEMA, fail, point, qty, resolveTarget, targetNodes, unitsOf } from '../args'
import type { OpResult, EntityRef } from '@/app/lib/ops/types'
import type { Host, ToolOut, AnyTool, Args } from '../types'
import { BEAM_DEFAULTS } from '@/app/lib/beamTemplate'
import { CBF_DEFAULTS } from '@/app/lib/bracedFrame'
import { TOWER_DEFAULTS } from '@/app/lib/templates'
import { WALL_FOOTING_DEFAULTS } from '@/app/lib/footingTemplate'
import { PRECAST_WALL_DEFAULTS } from '@/app/lib/precastWall'

/** An op's result as a tool's: an error when it applied nothing, else its message, refs and warnings. */
export function opOut(r: OpResult<unknown>, extra: Record<string, unknown> = {}): ToolOut {
  const errors = (r.diagnostics ?? []).filter((d) => d.severity === 'error')
  // The ops speak to someone selecting in the viewport; a tool's target is its selection.
  if (errors.length) return { error: errors.map((d) => d.message.replace(/^Select (.+?) first/, 'The target has no $1')).join(' ') }
  const warnings = (r.diagnostics ?? []).filter((d) => d.severity === 'warning').map((d) => d.message)
  const created = groupRefs(r.refs?.created ?? [])
  return { data: { ...(r.message ? { message: r.message } : {}), ...(Object.keys(created).length ? { created } : {}), ...(warnings.length ? { warnings } : {}), ...extra } }
}
const groupRefs = (refs: EntityRef[]) => {
  const out: Record<string, number[]> = {}
  for (const r of refs) if ('id' in r) (out[pluralKey(r.kind)] ??= []).push(r.id)
  return out
}

const r9 = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(9)))

/** Asks before replacing a project that has content. */
async function replaceOk(h: Host, what: string): Promise<void> {
  const m = h.project().model
  if (m.nodes.size || m.elements.size) if (!(await h.confirm(`The agent wants to ${what}, replacing the open model. Allow?`))) fail('The user declined replacing the open model.')
}

const UNITS_SCHEMA = S.obj({ length: S.str(undefined, ['mm', 'cm', 'm', 'in', 'ft']), force: S.str(undefined, ['N', 'kN', 'MN', 'lbf', 'kip']), time: S.str(undefined, ['s']) }, ['length', 'force'])
const unitsArg = (v: unknown): BaseUnits | undefined => (v ? parseBaseUnits({ time: 's', ...(v as object) }) ?? fail('units: length one of mm, cm, m, in, ft; force one of N, kN, MN, lbf, kip.') : undefined)

const TEMPLATES: Record<string, { about: string; units?: string; params?: Record<string, unknown> }> = {
  frame: { about: '2D moment frame', units: 'storyH, bayW in m', params: { stories: 3, storyH: 3, bays: 2, bayW: 5, eleType: 'elasticBeamColumn', base: 'fixed' } },
  frame3d: { about: '3D frame on a story-bay grid', units: 'storyH, bayX, bayY in m', params: { stories: 3, storyH: 3, baysX: 2, bayX: 5, baysY: 2, bayY: 5 } },
  cantilever: { about: '2D column of n elements', units: 'h in m', params: { n: 10, h: 5, eleType: 'elasticBeamColumn' } },
  beam: { about: 'continuous beam with spans and overhangs', units: 'spans, overhangs, pointAt in m; E in GPa; I in 10⁶ mm⁴; A in mm²; dead, live in kN/m; point in kN', params: BEAM_DEFAULTS as unknown as Record<string, unknown> },
  bracedFrame: { about: 'concentrically (kind cbf) or eccentrically (ebf) braced frame', units: 'storyH, bayW, linkLength in m; braceArea in mm²; drift in % of the height', params: CBF_DEFAULTS as unknown as Record<string, unknown> },
  plate: { about: 'cantilever shell plate', units: 'lx, ly, h in m', params: { nx: 8, ny: 4, lx: 4, ly: 2, h: 0.2 } },
  tower: { about: 'flat-slab tower with frame and meshed slabs', units: 'storyH, bayX, bayY in m; mesh: shells per bay side', params: TOWER_DEFAULTS as unknown as Record<string, unknown> },
  wallFooting: { about: 'shear wall on a footing on soil springs', units: 'lengths in m; ks in MN/m³; dead, live in kN/m; lateral in kN', params: WALL_FOOTING_DEFAULTS as unknown as Record<string, unknown> },
  precastWall: { about: 'precast concrete wall panels with connectors', units: 'N and m throughout (Kv, Ka in N/m; Fy in N; weights in N)', params: PRECAST_WALL_DEFAULTS as unknown as Record<string, unknown> },
  flatPlate: { about: 'one-storey flat plate, 3 × 3 bays of 7 m (N, m)' }, irregularSlab: { about: 'irregular slab on columns (kip, ft)' }, matFoundation: { about: 'mat foundation on soil springs (N, m)' },
  spreadFootings: { about: 'spread footings (N, m)' }, coreFooting: { about: 'core wall footing (N, m)' }, strapFooting: { about: 'strap footing (N, m)' }, precastFrame: { about: 'precast frame (N, m)' },
  momentCurvature: { about: 'fiber section moment-curvature (N, m)' }, studBuilding: { about: 'light-frame stud wall building (mm, N)' }, studTests: { about: 'stud wall load path tests (mm, N)' },
  rowhouse: { about: 'BC rowhouse: a three-storey light-frame stud wall building with joist floors (mm, N); its drawing set is not loaded from here' },
}

/** OpenSeesPy text with `ops.` added where a model command is written bare. */
const withOps = (text: string) => text.replace(new RegExp(`^(\\s*)(${MODEL_FNS.join('|')})\\s*\\(`, 'gm'), '$1ops.$2(')

/** The frame property a member is drawn with: an existing one by name or key, or an element type and its args. */
function templateFor(h: Host, a: { property?: string; type?: string; args?: Record<string, unknown> }): DrawTemplate {
  const m = h.project().model
  if (a.property) {
    const props = deriveProperties(m), want = a.property.toLowerCase()
    const p = props.find((x) => x.key === a.property) ?? props.find((x) => x.name.toLowerCase() === want) ?? fail(`No frame property "${a.property}". Properties: ${props.slice(0, 15).map((x) => x.name).join(', ') || 'none yet (give type and args)'}.`)
    return { eleType: p.eleType, args: p.args }
  }
  if (!a.type) fail('Give property (an existing frame property) or type and args.')
  const type = { elasticbeamcolumn: 'ElasticBeamColumn', elastictimoshenkobeam: 'ElasticTimoshenkoBeamColumn', elastictimoshenkobeamcolumn: 'ElasticTimoshenkoBeamColumn', dispbeamcolumn: 'DispBeamColumn', truss: 'Truss', forcebeamcolumn: 'ForceBeamColumn' }[a.type!.toLowerCase()] ?? a.type!
  return { eleType: type, args: elementArgs(m, type, a.args ?? {}) }
}

/** Element args from a tool: numbers in model units, or strings with a unit (by the element's quantity rules); each a finite number. */
function elementArgs(m: Model, eleType: string, raw: Record<string, unknown>): Record<string, number> {
  const rules = QTY_RULES[`element/${eleType}`] ?? {}
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => {
    const cat = rules[k] as Category | undefined
    if (typeof v === 'string' && cat) return [k, qty(m, v, cat, `args.${k}`)]
    const n = typeof v === 'number' ? v : NaN
    return Number.isFinite(n) ? [k, n] : fail(`args.${k}: expected a number${cat ? ` or a ${cat} with a unit` : ''}, got ${JSON.stringify(v)}.`)
  }))
}

/** A member's local axes (x along it, y and z across) in global coordinates, rounded. */
function frameOf(m: Model, id: number) {
  const e = m.elements.get(id), ndm = (m.config?.ndm ?? 3) as 2 | 3
  if (!e || e.nodes.length !== 2) return null
  const [a, b] = e.nodes.map((n) => m.nodes.get(n)?.coords)
  return a && b ? memberFrame(a, b, ndm, m.geomTransfs.get(Number(e.args.transfTag))?.args.vecxz) : null
}
const round3 = (v: number[]) => v.map((x) => (Math.abs(x) < 5e-4 ? 0 : Number(x.toFixed(3))))

/** An area object's unit normal by its outline's winding (Newell). */
function areaNormal(m: Model, id: number): number[] {
  const pts = (m.elements.get(id)?.nodes ?? []).map((n) => m.nodes.get(n)?.coords ?? [0, 0, 0])
  const n = [0, 0, 0]
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]) })
  const l = Math.hypot(...n) || 1
  return n.map((x) => x / l)
}

/** The local axes of members, grouped where they agree, with what each axis means for bending (a reply to drawing). */
export function localAxes(m: Model, ids: number[]) {
  const groups = new Map<string, { members: number[]; x: number[]; y: number[]; z: number[] }>()
  for (const id of ids) {
    const f = frameOf(m, id)
    if (!f) continue
    const k = JSON.stringify([round3(f.x), round3(f.y), round3(f.z)])
    const g = groups.get(k) ?? { members: [], x: round3(f.x), y: round3(f.y), z: round3(f.z) }
    g.members.push(id); groups.set(k, g)
  }
  return [...groups.values()]
}

export const BUILD_TOOLS: AnyTool[] = [
  {
    name: 'new_model', destructive: true,
    description: 'Start an empty model (replaces the open one; the user is asked first if it has content). 3D models are Z-up with 6 DOF per node; 2D have 3.',
    input: S.obj({ ndm: S.int('2 or 3'), units: UNITS_SCHEMA }, ['ndm', 'units']),
    run: async (a: { ndm: 2 | 3; units: unknown }, h) => {
      if (a.ndm !== 2 && a.ndm !== 3) fail('ndm must be 2 or 3.')
      await replaceOk(h, 'start a new model')
      return opOut(h.op('project.init', { ndm: a.ndm, ndf: a.ndm === 3 ? 6 : 3, units: unitsArg(a.units) }), { ndm: a.ndm, units: unitsOf(h.project().model) })
    },
  },
  {
    name: 'apply_template', destructive: true,
    description: `Replace the open model with a starter model. Without name, lists templates, their parameters and the units those are in (each template sets the model's units). Names: ${Object.keys(TEMPLATES).join(', ')}.`,
    input: S.obj({ name: S.str('Template name'), params: { type: 'object', description: 'Parameters (missing ones take the defaults templates() lists)' } }),
    run: async (a: { name?: string; params?: Record<string, unknown> }, h) => {
      if (!a.name) return { data: { templates: TEMPLATES } }
      const t = TEMPLATES[a.name] ?? fail(`No template ${a.name}; one of ${Object.keys(TEMPLATES).join(', ')}.`)
      await replaceOk(h, `apply the ${a.name} template`)
      const spec = (t.params ? { name: a.name, params: { ...t.params, ...a.params } } : { name: a.name }) as never
      return opOut(h.op('template.apply', spec), { template: a.name, units: unitsOf(h.project().model) })
    },
  },
  {
    name: 'import_script', destructive: true,
    description: 'Replace the open model with one built from a whole OpenSeesPy (or Tcl) script: model commands are read statically (constants and arithmetic evaluated; loops and functions reported and skipped; analysis commands ignored). For adding to the open model use define.',
    input: S.obj({ script: S.str('The script'), language: S.str('py (default) or tcl', ['py', 'tcl']), units: UNITS_SCHEMA }, ['script']),
    run: async (a: { script: string; language?: 'py' | 'tcl'; units?: unknown }, h) => {
      const r = importScript(a.language === 'tcl' ? a.script : withOps(a.script), a.language === 'tcl' ? 'model.tcl' : 'model.py')
      const errors = r.diagnostics.filter((d) => d.severity === 'error')
      const list = (ds: typeof errors) => ds.slice(0, 20).map((d) => `line ${d.line}: ${d.message}`).join(' ')
      if (!r.writes.length) return { error: `Nothing to import. ${list(errors)}` }
      // A script whose model mostly failed to read must not replace the open model.
      if (!r.writes.some((w) => w.kind === 'node') || !r.writes.some((w) => w.kind === 'element')) return { error: `The script gave no ${r.writes.some((w) => w.kind === 'node') ? 'elements' : 'nodes'}, so nothing was replaced. ${list(errors)}` }
      if (errors.length && !(await h.confirm(`The agent wants to import a script with ${errors.length} line(s) that could not be read (they would be left out), replacing the open model. Allow?`))) fail(`The user declined. Lines that could not be read: ${list(errors)}`)
      await replaceOk(h, 'import a script')
      const out = opOut(h.op('project.init', { ...initParamsOf(r), ...(a.units ? { units: unitsArg(a.units) } : {}) }), { counts: r.counts })
      return { ...out, data: { ...(out.data as object), diagnostics: r.diagnostics.slice(0, 40).map((d) => `${d.severity}${d.line ? ` line ${d.line}` : ''}: ${d.message}`) } }
    },
  },
  {
    name: 'define',
    description: 'Add OpenSeesPy model commands to the open model, one per line: uniaxialMaterial, nDMaterial, section (then fiber / patch / layer lines), geomTransf, beamIntegration, timeSeries, pattern (then load / eleLoad / sp lines), node, fix, mass, element, equalDOF, rigidDiaphragm, rigidLink. Numbers are in model units; a quoted quantity with a unit (\'200 GPa\', "12 ft") is converted. A # comment line directly above a pattern names it (# Dead): results then list the case by that name. The whole call is refused if any line has an error.',
    input: S.obj({ script: S.str('OpenSeesPy lines, e.g. ops.uniaxialMaterial(\'Steel02\', 1, 350e3, 200e6, 0.01, 18, 0.925, 0.15)'), pattern: S.int('Add load lines to this existing pattern'), language: S.str('py (default) or tcl', ['py', 'tcl']) }, ['script']),
    run: (a: { script: string; pattern?: number; language?: 'py' | 'tcl' }, h) => {
      const model = h.project().model
      if (!model.config) fail('No model yet: new_model or apply_template first.')
      const parsed = a.language === 'tcl' ? parseTcl(a.script) : parsePython(withOps(a.script))
      // Quantities written as strings with a unit ('200 GPa', "12 ft"): converted to model units by the unit's dimension.
      const converted: string[] = [], u = makeUnitContext(model.config!.units)
      for (const call of parsed.calls) call.args = call.args.map((v) => {
        if (typeof v !== 'string' || !/^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*[A-Za-zµ°'"]/i.test(v)) return v
        if (!model.config!.units) { parsed.diagnostics.push({ severity: 'error', message: `"${v}": this model has no units, give plain numbers.`, line: call.line }); return v }
        for (const cat of CATEGORY_IDS) { const n = u.parse(cat, v); if (n !== null) { converted.push(`${v} → ${Number(n.toPrecision(12))} (${cat})`); return n } }
        parsed.diagnostics.push({ severity: 'error', message: `"${v}" is not a quantity with a known unit.`, line: call.line })
        return v
      })
      const b = new Builder(model.config!.ndm as 2 | 3, model.config!.ndf)
      b.model = model
      if (a.pattern !== undefined) { if (!model.patterns.has(a.pattern)) fail(`No pattern ${a.pattern}.`); b.pattern = a.pattern }
      for (const call of parsed.calls) { if (call.fn.toLowerCase() === 'model') { b.note('error', 'model() cannot change the open model\'s dimensions; use new_model.', call.line); continue } b.run(call) }
      b.finish()
      const notes = [...parsed.diagnostics, ...b.diagnostics]
      // Loads, masses and supports must name nodes that exist (as elements must).
      const nodes = new Set([...model.nodes.keys(), ...b.writes.flatMap((w) => (w.kind === 'node' ? [w.entity.id] : []))])
      const missing = new Set<number>()
      for (const w of b.writes) {
        if ((w.kind === 'mass' || w.kind === 'fix') && !nodes.has(w.entity.nodeId)) missing.add(w.entity.nodeId)
        const kids = w.kind === 'pattern' ? w.entity.children : w.kind === 'patternChild' ? [w.child] : []
        for (const c of kids) if ((c.kind === 'load' || c.kind === 'sp') && !nodes.has(Number(c.args.nodeTag))) missing.add(Number(c.args.nodeTag))
      }
      if (missing.size) notes.push({ severity: 'error', message: `no node ${[...missing].slice(0, 10).join(', ')} (loads, masses and supports need existing nodes)`, line: 0 })
      const errors = notes.filter((d) => d.severity === 'error')
      if (errors.length) return { error: errors.map((d) => `${d.line ? `line ${d.line}: ` : ''}${d.message}`).join(' ') + ' Nothing was applied.' }
      if (!b.writes.length) return { error: 'No model commands found (write ops.<command>(...), one per line).' }
      const r = h.op('entity.write', { writes: b.writes, label: 'Define' })
      return opOut(r, { written: summarize(b.writes), ...(converted.length ? { converted: converted.slice(0, 30) } : {}), ...(notes.length ? { notes: notes.slice(0, 30).map((d) => `${d.severity} line ${d.line}: ${d.message}`) } : {}) })
    },
  },
  {
    name: 'set_layout',
    description: 'Grid lines and levels. Either spacings (x: bay widths along X, y: bay widths along Y (3D), stories: story heights; grids are numbered 1, 2... along X and lettered A, B... along Y, levels L1, L2...), or explicit grids [{ label, start, end }] (plan coordinates) and levels [{ label, height }] (story heights from the base, bottom up). Replaces the layout.',
    input: S.obj({ x: S.arr(S.qty('bay width')), y: S.arr(S.qty('bay width')), stories: S.arr(S.qty('story height')), grids: S.arr(S.obj({ label: S.str(), start: S.arr(S.qty('plan coordinate')), end: S.arr(S.qty('plan coordinate')) }, ['label', 'start', 'end'])), levels: S.arr(S.obj({ label: S.str(), height: S.qty('story height') }, ['label', 'height'])) }),
    run: (a: { x?: unknown[]; y?: unknown[]; stories?: unknown[]; grids?: { label: string; start: unknown[]; end: unknown[] }[]; levels?: { label: string; height: unknown }[] }, h) => {
      const m = h.project().model, ndm = (m.config?.ndm ?? 3) as 2 | 3
      const L = (v: unknown, n: string) => qty(m, v, 'length', n)
      let gridlines = a.grids?.map((g, i) => ({ id: i + 1, label: g.label, start: g.start.map((v, k) => L(v, `grids[${i}].start[${k}]`)), end: g.end.map((v, k) => L(v, `grids[${i}].end[${k}]`)) }))
      let levels = a.levels?.map((l, i) => ({ id: i + 1, label: l.label, height: L(l.height, `levels[${i}].height`) }))
      if (a.x || a.stories) {
        const t = gridTemplate({ ndm, x: (a.x ?? []).map((v, i) => L(v, `x[${i}]`)), y: (a.y ?? []).map((v, i) => L(v, `y[${i}]`)), stories: (a.stories ?? []).map((v, i) => L(v, `stories[${i}]`)) })
        if (a.x) gridlines ??= t.gridlines
        if (a.stories) levels ??= t.levels
      }
      if (!gridlines && !levels) fail('Give x/y/stories spacings, or grids and levels.')
      if (gridlines) { const r = h.op('grid.set', { gridlines }); if (r.diagnostics?.some((d) => d.severity === 'error')) return opOut(r) }
      if (levels) { const r = h.op('level.set', { levels }); if (r.diagnostics?.some((d) => d.severity === 'error')) return opOut(r) }
      const p = h.project().layout
      return { data: { grids: p.gridlines.map((g) => g.label), levels: p.levels.map((l) => l.label), units: unitsOf(m) } }
    },
  },
  {
    name: 'draw_members',
    description: 'Frame members (beams, columns, braces, trusses) between points; nodes at the same point are shared, transforms chosen for you. Give an existing frame property (describe_model lists them) or type and args: ElasticBeamColumn { A, E, G, J, Iy, Iz } (2D: A, E, Iz), ElasticTimoshenkoBeam { E, G, A, J, Iy, Iz, Avy, Avz }, DispBeamColumn { integrationTag } (define a beamIntegration first), Truss { A, matTag }. copyTo repeats members drawn on one level onto other levels.',
    input: S.obj({ property: S.str('Existing frame property name or key'), type: S.str('Element type for a new property'), args: { type: 'object', description: 'Element args by name, numbers in model units' }, members: S.arr(S.obj({ from: POINT_SCHEMA, to: POINT_SCHEMA }, ['from', 'to'])), copyTo: S.arr(S.str(), 'Level labels to repeat on (members drawn relative to fromLevel)'), fromLevel: S.str('The level the points are on, for copyTo') }, ['members']),
    run: (a: { property?: string; type?: string; args?: Record<string, unknown>; members: { from: unknown; to: unknown }[]; copyTo?: string[]; fromLevel?: string }, h) => {
      const template = templateFor(h, a), p = h.project()
      // The op draws on every level of `to`: the level drawn on is one of them.
      const from = a.copyTo?.length ? levelIndex(p.layout.levels, a.fromLevel ?? fail('copyTo needs fromLevel.')) : -1
      const story = from >= 0 ? { from, to: [...new Set([from, ...a.copyTo!.map((l) => levelIndex(p.layout.levels, l))])] } : undefined
      const created: number[] = [], warnings: string[] = []
      for (const [i, mem] of a.members.entries()) {
        const r = h.op('draw.member', { template, a: point(h.project(), mem.from, `members[${i}].from`), b: point(h.project(), mem.to, `members[${i}].to`), ...(story ? { story } : {}) })
        const errs = r.diagnostics?.filter((d) => d.severity === 'error') ?? []
        if (errs.length) return { error: `members[${i}]: ${errs.map((d) => d.message).join(' ')}${created.length ? ` (${created.length} members before it were drawn: ${created.join(', ')})` : ''}` }
        created.push(...(r.output ?? []))
        if (!r.output?.length && r.message) warnings.push(`members[${i}]: ${r.message}`)
      }
      const ndm = h.project().model.config?.ndm ?? 3
      return { data: { elements: created, localAxes: localAxes(h.project().model, created), axesNote: ndm === 3
        ? 'Iy resists bending about local y (deflection along local z); Iz about local z. Beams get local z vertical (up), so their gravity bending uses Iy: give the strong-axis I as Iy. Columns get local z along global X; turn members with assign localAxes (angle about local x). Member loads wy, wz act along local y, z; or give loads global: [0, 0, -w] for gravity.'
        : 'Local y is x turned 90° counter-clockwise: up for a beam drawn left to right, down for one drawn right to left. Member loads wy act along local y; or give loads global: [0, -w] for gravity.', ...(warnings.length ? { warnings } : {}) } }
    },
  },
  {
    name: 'draw_areas',
    description: 'Area objects (3D: slabs, walls, plates) through outlines, meshed into shells when the model runs. section: an ElasticMembranePlateSection id (define one first); meshSize in model length units. Openings: an outline inside an area. diaphragmOnly: a level floor with no shells, a rigid diaphragm over the walls and members it rests on, its mass and self-weight from the section and its loads carried to those walls and members one way along spanAngle, or with twoWay each bit of floor to the nearest one (meshSize is then the length the members are divided to); use it instead of meshing a floor that only ties the building together.',
    input: S.obj({ areas: S.arr(S.obj({ points: S.arr(POINT_SCHEMA), section: S.int('Section id'), meshSize: S.qty('mesh size'), shell: S.str('quad (default) or tri', ['quad', 'tri']), openings: S.arr(S.arr(POINT_SCHEMA)), diaphragmOnly: S.bool('no shells: rigid diaphragm, mass and loads to its supports only (level areas)'), twoWay: S.bool('diaphragmOnly: two-way load distribution (default one way along spanAngle)'), spanAngle: S.num('diaphragmOnly: span direction, degrees from global X (default 0)'), diaphragm: S.str('diaphragmOnly: diaphragm name; floors of one name at one level share it (default D1)') }, ['points', 'section', 'meshSize'])) }, ['areas']),
    run: (a: { areas: { points: unknown[]; section: number; meshSize: unknown; shell?: 'quad' | 'tri'; openings?: unknown[][]; diaphragmOnly?: boolean; twoWay?: boolean; spanAngle?: number; diaphragm?: string }[] }, h) => {
      const created: number[] = []
      for (const [i, ar] of a.areas.entries()) {
        const pts = ar.points.map((q, k) => point(h.project(), q, `areas[${i}].points[${k}]`))
        const r = h.op('draw.area', { template: { secTag: ar.section, meshSize: qty(h.project().model, ar.meshSize, 'length', `areas[${i}].meshSize`), shellType: ar.shell ?? 'quad' }, points: pts })
        const errs = r.diagnostics?.filter((d) => d.severity === 'error') ?? []
        if (errs.length) return { error: `areas[${i}]: ${errs.map((d) => d.message).join(' ')}${created.length ? ` (areas ${created.join(', ')} were drawn)` : ''}` }
        const id = r.output?.[0]
        if (id === undefined) continue
        created.push(id)
        if (ar.diaphragmOnly) {
          const rd = h.op('area.update', { id, args: { diaphragmOnly: true, twoWay: ar.twoWay || undefined, spanAngle: (!ar.twoWay && ar.spanAngle) || undefined, diaphragm: ar.diaphragm || undefined } })
          if (rd.diagnostics?.some((d) => d.severity === 'error')) return { error: `areas[${i}]: ${rd.diagnostics!.map((d) => d.message).join(' ')}` }
        }
        for (const [k, o] of (ar.openings ?? []).entries()) {
          const ro = h.op('area.opening', { id, points: o.map((q, j) => point(h.project(), q, `areas[${i}].openings[${k}][${j}]`)) })
          if (ro.diagnostics?.some((d) => d.severity === 'error')) return { error: `areas[${i}].openings[${k}]: ${ro.diagnostics!.map((d) => d.message).join(' ')}` }
        }
      }
      return { data: { areas: created } }
    },
  },
  {
    name: 'assign',
    description: 'Assign to a target: support (preset fixed | pinned | roller, or dofs [1..ndf] fixed), edgeSupport (area objects: fix every mesh node along their outline edges on the line from–to, e.g. a wall\'s base; the corners alone are model nodes, so support on an area fixes only them), unsupport (with from–to on areas: remove edge supports), property (a frame property to members), propertyArgs (change element args of the target members, e.g. { property: "..." } as target and args { Iy: 1.2e-4, E: "200 GPa" }), releases (end moment releases on elastic members: z and y codes 0 none, 1 end i, 2 end j, 3 both), offsets (rigid end zones: auto from the joints, or lengthI/lengthJ), localAxes (3D members: angle in degrees turning local y and z about local x from the default, 0 restores it, or a vecxz; their member loads keep their global direction), rigidDiaphragm / flexibleDiaphragm / noDiaphragm (nodes of a floor), frameMesh (split members at intersections or a max length), nodeSpring (a spring to ground: k, dir x|y|z, linear|compression).',
    input: S.obj({ what: S.str('What to assign', ['support', 'edgeSupport', 'unsupport', 'property', 'propertyArgs', 'releases', 'offsets', 'localAxes', 'rigidDiaphragm', 'flexibleDiaphragm', 'noDiaphragm', 'frameMesh', 'nodeSpring']), target: TARGET_SCHEMA, preset: S.str('support preset', ['fixed', 'pinned', 'roller']), dofs: S.arr(S.int()), property: S.str('frame property name or key'), z: S.int('release code about local z'), y: S.int('release code about local y'), mode: S.str('offsets: auto | length | none', ['auto', 'length', 'none']), factor: S.num('offsets: rigid fraction (auto)'), lengthI: S.qty('offset at end i'), lengthJ: S.qty('offset at end j'), angle: S.num('localAxes: degrees about local x from the default'), vecxz: S.arr(S.num(), 'localAxes: the transformation vecxz [x, y, z] instead of angle'), ga: S.qty('flexible diaphragm shear stiffness G·t'), chordEa: S.qty('chord EA'), interiorEa: S.qty('interior EA'), maxLength: S.qty('frameMesh max length'), atIntersections: S.bool(), k: S.qty('spring stiffness'), dir: S.str(undefined, ['x', 'y', 'z']), behavior: S.str(undefined, ['linear', 'compression']), from: { ...POINT_SCHEMA, description: 'edgeSupport / unsupport: one end of the line the supported area edges lie on (e.g. a wall\'s base)' }, to: { ...POINT_SCHEMA, description: 'edgeSupport / unsupport: the other end of that line' }, args: { type: 'object', description: 'propertyArgs: element args to change, numbers in model units or strings with units' } }, ['what', 'target']),
    run: (a: Args, h) => {
      const p = h.project(), m = p.model, sel = resolveTarget(p, h.selection().scene, a.target)
      const nodes = targetNodes(m, sel), elements = sel.elements, ndf = m.config?.ndf ?? 6
      const need = (ok: boolean, msg: string) => { if (!ok) fail(msg) }
      switch (a.what) {
        case 'support':
          need(nodes.length > 0, 'The target has no nodes.')
          if (a.dofs) {
            const dofs = (a.dofs as number[]).filter((d) => d >= 1 && d <= ndf)
            const writes: ModelWrite[] = nodes.map((n) => ({ kind: 'fix', entity: { nodeId: n, dofs: [...new Set(dofs)].sort() } }))
            return opOut(h.op('entity.write', { writes, label: 'Supports' }), { nodes: nodes.length })
          }
          return opOut(h.op('assign.support', { nodes, preset: a.preset ?? 'fixed' }), { nodes: nodes.length })
        case 'edgeSupport': case 'unsupport': {
          if (a.what === 'unsupport' && a.from === undefined) return opOut(h.op('support.remove', { nodes }))
          const areas = elements.filter((id) => m.elements.get(id)?.eleType === 'area')
          if (!areas.length) fail('edgeSupport: the target has no area objects.')
          const A = point(p, a.from ?? fail('Give from and to: the line the supported edges lie on.'), 'from'), B = point(p, a.to ?? fail('Give to.'), 'to')
          const dofs = a.what === 'unsupport' ? [] : a.dofs ? (a.dofs as number[]).filter((d) => d >= 1 && d <= ndf) : supportDofs(a.preset ?? 'fixed', (m.config?.ndm ?? 3) as 2 | 3, ndf)
          const tol = 1e-6 * Math.max(1, Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]))
          const on = (c: number[]) => { const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], ap = [c[0] - A[0], c[1] - A[1], (c[2] ?? 0) - A[2]], l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2, t = (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2; return t > -1e-9 && t < 1 + 1e-9 && Math.hypot(ap[0] - t * ab[0], ap[1] - t * ab[1], ap[2] - t * ab[2]) <= tol }
          const rows: { area: number; edges: number[] }[] = []
          for (const id of areas) {
            const e = m.elements.get(id)!, outline = areaLoops(e)[0], cs = outline.map((n) => m.nodes.get(n)!.coords)
            const edges = outline.map((_, k) => k).filter((k) => on(cs[k]) && on(cs[(k + 1) % outline.length]))
            if (!edges.length) continue
            const kept = (areaArgs(e.args).edgeSupports ?? []).filter((x) => !edges.includes(x.edge))
            const r = h.op('area.update', { id, args: { edgeSupports: [...kept, ...(dofs.length ? edges.map((edge) => ({ edge, dofs })) : [])] } })
            if (r.diagnostics?.some((d) => d.severity === 'error')) return opOut(r)
            rows.push({ area: id, edges })
          }
          if (!rows.length) fail('No outline edge of the target areas lies on that line.')
          return { data: { message: `${a.what === 'unsupport' ? 'Removed edge supports' : `Edge support (dofs ${dofs.join(', ')})`} on ${rows.reduce((n, x) => n + x.edges.length, 0)} edge(s); applied to every mesh node along them when the model runs.`, areas: rows } }
        }
        case 'property': {
          const props = deriveProperties(m), want = String(a.property ?? '').toLowerCase()
          const prop = props.find((x) => x.key === a.property) ?? props.find((x) => x.name.toLowerCase() === want) ?? fail(`No frame property "${a.property}".`)
          return opOut(h.op('assign.property', { elements, property: prop.key }))
        }
        case 'propertyArgs': {
          const els = elements.map((id) => m.elements.get(id)!).filter((e) => e.nodes.length === 2 && !e.eleType.startsWith('zeroLength'))
          if (!els.length) fail('The target has no members.')
          const keys = Object.keys(a.args ?? fail('Give args.'))
          const writes: ModelWrite[] = els.map((e) => {
            const bad = keys.filter((k) => !(k in e.args))
            if (bad.length) fail(`Member ${e.id} (${e.eleType}) has no ${bad.join(', ')}; its args: ${Object.keys(e.args).filter((k) => typeof e.args[k] === 'number').join(', ')}.`)
            return { kind: 'element', entity: { ...e, args: { ...e.args, ...elementArgs(m, e.eleType, a.args) } } }
          })
          return opOut(h.op('entity.write', { writes, label: 'Member properties' }), { members: els.length })
        }
        case 'releases': return opOut(h.op('assign.releases', { elements, z: a.z ?? 0, ...(a.y !== undefined ? { y: a.y } : {}) }))
        case 'offsets': return opOut(h.op('assign.offsets', { elements, mode: a.mode ?? 'auto', ...(a.factor !== undefined ? { factor: a.factor } : {}), ...(a.lengthI !== undefined ? { lengthI: qty(m, a.lengthI, 'length', 'lengthI') } : {}), ...(a.lengthJ !== undefined ? { lengthJ: qty(m, a.lengthJ, 'length', 'lengthJ') } : {}) }))
        case 'localAxes': return opOut(h.op('assign.localAxes', { elements, ...(a.vecxz !== undefined ? { vecxz: a.vecxz as [number, number, number] } : { angle: a.angle ?? 0 }) }))
        case 'rigidDiaphragm': return opOut(h.op('diaphragm.rigid', { nodes }))
        case 'flexibleDiaphragm': {
          const miss = (['ga', 'chordEa'] as const).filter((k) => a[k] === undefined)
          if (miss.length) fail(`flexibleDiaphragm needs ${miss.join(' and ')}: ga, the sheathing's shear stiffness per length (G·t, force/length); chordEa, the axial stiffness EA of the boundary chords (force); interiorEa (optional, default chordEa) for interior grid lines.`)
          return opOut(h.op('diaphragm.flexible', { nodes, ga: qty(m, a.ga, 'forcePerLength', 'ga'), chordEa: qty(m, a.chordEa, 'force', 'chordEa'), interiorEa: qty(m, a.interiorEa ?? a.chordEa, 'force', 'interiorEa') }))
        }
        case 'noDiaphragm': return opOut(h.op('diaphragm.remove', { nodes }))
        case 'frameMesh': return opOut(h.op('assign.frameMesh', { elements, atIntersections: a.atIntersections ?? true, ...(a.maxLength !== undefined ? { maxLength: qty(m, a.maxLength, 'length', 'maxLength') } : {}) }))
        case 'nodeSpring': return opOut(h.op('assign.nodeSpring', { nodes, k: qty(m, a.k, 'forcePerLength', 'k'), dir: a.dir ?? 'z', behavior: a.behavior ?? 'linear' }))
      }
      return fail(`Unknown what: ${a.what}.`)
    },
  },
  {
    name: 'loads',
    description: 'Loads in a pattern: nodal (values per DOF: forces then moments) on target nodes; member (uniform force per length: global [wx, wy, wz] in global axes, e.g. [0, 0, -10] for gravity in 3D or [0, -10] in 2D, turned into each member\'s local components; or wy, wz, wx along local axes) on target members; pressure on area objects (force per area, positive pushes down on a horizontal area and along +normal otherwise, see guide areas; replaces its pressure in that pattern); remove (by index from list loads). Patterns are made with define (ops.timeSeries + ops.pattern).',
    input: S.obj({ action: S.str(undefined, ['nodal', 'member', 'pressure', 'remove']), pattern: S.int('Pattern id'), target: TARGET_SCHEMA, values: S.arr(S.qty('force or moment'), 'nodal: one per DOF'), wy: S.qty('member load along local y'), wz: S.qty('member load along local z'), wx: S.qty('member load along the axis'), global: S.arr(S.qty('member load per length along a global axis'), 'member: the load in global axes [wx, wy, wz] (2D: [wx, wy]) instead of local wy, wz, wx'), pressure: S.qty('area pressure'), index: S.int('remove: the load index') }, ['action', 'pattern']),
    run: (a: Args, h) => {
      const p = h.project(), m = p.model, ndm = m.config?.ndm ?? 3, ndf = m.config?.ndf ?? 6
      if (!m.patterns.has(a.pattern)) fail(`No pattern ${a.pattern}; define one: ops.timeSeries('Linear', 1) then ops.pattern('Plain', 1, 1).`)
      const sel = () => resolveTarget(p, h.selection().scene, a.target ?? fail('Give a target.'))
      switch (a.action) {
        case 'nodal': {
          const vals = (a.values as unknown[] ?? fail('values: one per DOF.')).map((v, i) => qty(m, v, i < ndm ? 'force' : 'moment', `values[${i}]`))
          if (vals.length !== ndf) fail(`values: ${ndf} numbers (one per DOF).`)
          // Nodes at one point (a wall's top station and the floor's node there) take the load once: the lowest id.
          const all = targetNodes(m, sel()), seen = new Map<string, number>(), tol = 1e-6
          for (const id of all) { const c = m.nodes.get(id)?.coords ?? []; const k = c.map((v) => Math.round(v / tol)).join(','); if (!seen.has(k) || id < seen.get(k)!) seen.set(k, id) }
          const nodes = [...seen.values()].sort((x, y) => x - y), skipped = all.filter((id) => !nodes.includes(id))
          return opOut(h.op('assign.nodalLoad', { pattern: a.pattern, nodes, values: vals }), skipped.length ? { coincident: `Node${skipped.length > 1 ? 's' : ''} ${skipped.slice(0, 10).join(', ')} share a point with a loaded node and got no load (one load per point).` } : {})
        }
        case 'member': {
          const els = sel().elements.filter((id) => m.elements.get(id)?.nodes.length === 2)
          if (!els.length) fail('The target has no members.')
          if (!a.global) return opOut(h.op('assign.memberLoad', { pattern: a.pattern, elements: els, w: { wy: a.wy === undefined ? 0 : qty(m, a.wy, 'forcePerLength', 'wy'), wz: a.wz === undefined ? 0 : qty(m, a.wz, 'forcePerLength', 'wz'), wx: a.wx === undefined ? 0 : qty(m, a.wx, 'forcePerLength', 'wx') } }))
          const g = (a.global as unknown[]).map((v, i) => qty(m, v, 'forcePerLength', `global[${i}]`))
          if (g.length !== ndm) fail(`global: ${ndm} components.`)
          const dot = (u: number[]) => u.reduce((s2, x, i) => s2 + x * (g[i] ?? 0), 0)
          // Members whose axes give the same local load share one eleLoad.
          const byW = new Map<string, number[]>()
          for (const id of els) { const f = frameOf(m, id) ?? fail(`Member ${id} has no length.`); const w = { wx: r9(dot(f.x)), wy: r9(dot(f.y)), wz: ndm === 3 ? r9(dot(f.z)) : 0 }; const k = JSON.stringify(w); byW.set(k, [...(byW.get(k) ?? []), id]) }
          for (const [k, ids] of byW) { const r = h.op('assign.memberLoad', { pattern: a.pattern, elements: ids, w: JSON.parse(k) }); if (r.diagnostics?.some((d) => d.severity === 'error')) return opOut(r) }
          return { data: { message: `Loaded ${els.length} member${els.length > 1 ? 's' : ''}.`, local: [...byW].map(([k, ids]) => ({ members: ids.length, ...JSON.parse(k) })) } }
        }
        case 'pressure': {
          const areas = sel().elements.filter((id) => m.elements.get(id)?.eleType === 'area')
          if (!areas.length) fail('The target has no area objects.')
          const pr = qty(m, a.pressure, 'stress', 'pressure'), rows: { area: number; normal: number[]; acts: string }[] = []
          for (const id of areas) {
            // A stored pressure acts along the outline's normal (right-hand rule). Positive pushes down on a horizontal area, whichever way it was drawn.
            const n = areaNormal(m, id), flat = Math.abs(n[2]) > 0.7, stored = flat ? -Math.sign(n[2]) * pr : pr
            const r = h.op('area.update', { id, args: {}, pressures: { [a.pattern]: stored } })
            if (r.diagnostics?.some((d) => d.severity === 'error')) return opOut(r)
            const dir = n.map((x) => x * Math.sign(stored))
            rows.push({ area: id, normal: round3(n), acts: pr ? `along ${round3(dir).join(', ')}${flat ? (pr > 0 ? ' (down)' : ' (up)') : ''}` : 'removed' })
          }
          return { data: { pressure: pr, areas: rows } }
        }
        case 'remove': return opOut(h.op('load.unassign', { pattern: a.pattern, index: a.index ?? fail('remove: give index.') }))
      }
      return fail(`Unknown action ${a.action}.`)
    },
  },
  {
    name: 'edit',
    description: 'Geometry edits on a target: move (offset), copy (offset and count, or onto levels), mirror (axis x|y|z through coordinate at), divide (members into n), merge (coincident nodes), explode (areas into shells), toArea (shells into an area), delete.',
    input: S.obj({ action: S.str(undefined, ['move', 'copy', 'mirror', 'divide', 'merge', 'explode', 'toArea', 'delete']), target: TARGET_SCHEMA, offset: S.arr(S.qty('offset')), count: S.int(), levels: S.arr(S.str(), 'copy onto these levels'), axis: S.str(undefined, ['x', 'y', 'z']), at: S.qty('mirror plane coordinate'), n: S.int('divide into n') }, ['action']),
    run: (a: Args, h) => {
      const p = h.project(), m = p.model
      const sel = a.target ? resolveTarget(p, h.selection().scene, a.target) : { nodes: [], elements: [] }
      const off = () => { const o = (a.offset as unknown[] ?? fail('Give offset.')).map((v, i) => qty(m, v, 'length', `offset[${i}]`)); return [o[0] ?? 0, o[1] ?? 0, o[2] ?? 0] as [number, number, number] }
      switch (a.action) {
        case 'move': return opOut(h.op('edit.move', { ...sel, offset: off() }))
        case 'copy': return opOut(a.levels ? h.op('edit.copy', { ...sel, stories: (a.levels as string[]).map((l) => levelIndex(p.layout.levels, l)) }) : h.op('edit.copy', { ...sel, offset: off(), count: a.count ?? 1 }))
        case 'mirror': return opOut(h.op('edit.mirror', { ...sel, axis: ({ x: 0, y: 1, z: 2 } as const)[a.axis as 'x'] ?? fail('axis: x, y or z.'), at: qty(m, a.at ?? 0, 'length', 'at') }))
        case 'divide': return opOut(h.op('edit.divide', { elements: sel.elements, n: a.n ?? fail('Give n.') }))
        case 'merge': return opOut(h.op('edit.merge', a.target ? { nodes: targetNodes(m, sel) } : {}))
        case 'explode': return opOut(h.op('edit.explode', { elements: sel.elements }))
        case 'toArea': return opOut(h.op('edit.toArea', { elements: sel.elements }))
        case 'delete': return opOut(h.op('edit.delete', sel))
      }
      return fail(`Unknown action ${a.action}.`)
    },
  },
  {
    name: 'delete', destructive: true,
    description: 'Delete definitions by kind and id (material, section, geomTransf, beamIntegration, timeSeries, pattern, mpConstraint, node, element, fix, mass) and what references them. For geometry by selector use edit delete.',
    input: S.obj({ items: S.arr(S.obj({ kind: S.str(undefined, ['material', 'section', 'geomTransf', 'beamIntegration', 'timeSeries', 'pattern', 'mpConstraint', 'node', 'element', 'fix', 'mass', 'region']), id: S.int() }, ['kind', 'id'])) }, ['items']),
    run: (a: { items: { kind: string; id: number }[] }, h) => {
      const done: string[] = []
      const maps: Record<string, Map<number, unknown>> = (({ materials, sections, geomTransfs, beamIntegrations, timeSeries, patterns, mpConstraints, nodes, elements, fixes, masses, regions }) => ({ material: materials, section: sections, geomTransf: geomTransfs, beamIntegration: beamIntegrations, timeSeries, pattern: patterns, mpConstraint: mpConstraints, node: nodes, element: elements, fix: fixes, mass: masses, region: regions }))(h.project().model)
      const absent = a.items.filter((it) => !maps[it.kind]?.has(it.id)).map((it) => `${it.kind} ${it.id}`)
      if (absent.length) fail(`No ${absent.join(', ')} in the model; nothing was deleted.`)
      for (const it of a.items) {
        const r = h.op('entity.delete', { kind: it.kind as never, id: it.id })
        if (r.diagnostics?.some((d) => d.severity === 'error')) return { error: `${it.kind} ${it.id}: ${r.diagnostics.map((d) => d.message).join(' ')}${done.length ? ` (deleted before it: ${done.join(', ')})` : ''}` }
        done.push(`${it.kind} ${it.id}`)
      }
      return { data: { deleted: done } }
    },
  },
  {
    name: 'mass_source',
    description: 'Mass from loads: each listed pattern\'s gravity loads × factor ÷ g, added at the nodes when the model runs (lateralOnly: horizontal directions only). null clears it.',
    input: S.obj({ patterns: S.arr(S.obj({ id: S.int(), factor: S.num() }, ['id', 'factor'])), g: S.qty('gravity acceleration (default 9.80665 m/s² in the model\'s units)'), lateralOnly: S.bool(), clear: S.bool() }),
    run: (a: { patterns?: { id: number; factor: number }[]; g?: unknown; lateralOnly?: boolean; clear?: boolean }, h) => {
      const m = h.project().model
      if (a.clear) return opOut(h.op('massSource.set', { massSource: null }))
      return opOut(h.op('massSource.set', { massSource: { patterns: a.patterns ?? fail('Give patterns.'), g: a.g !== undefined ? qty(m, a.g, 'acceleration', 'g') : m.config?.units ? qty(m, '9.80665 m/s^2', 'acceleration', 'g') : fail('This model has no units: give g in its units.'), lateralOnly: a.lateralOnly ?? false } }))
    },
  },
  {
    name: 'show', readOnly: true,
    description: 'Select and frame objects in the user\'s viewport ("here are the overstressed beams"). Changes nothing in the model.',
    input: S.obj({ target: TARGET_SCHEMA }, ['target']),
    run: (a: { target: unknown }, h) => { const s = resolveTarget(h.project(), h.selection().scene, a.target); h.show(s); return { data: { shown: { nodes: s.nodes.length, elements: s.elements.length } } } },
  },
]

/** The plural of an entity kind as a reply key: nodes, masses, fixes, timeSeries. */
const pluralKey = (k: string) => (k.endsWith('Series') ? k : /(s|x|ch|sh)$/.test(k) ? `${k}es` : `${k}s`)

function summarize(writes: ModelWrite[]): Record<string, number[] | number> {
  const out: Record<string, number[]> = {}, children: Record<string, number> = {}
  for (const w of writes) {
    if (w.kind === 'sectionChild' || w.kind === 'patternChild') { children[w.kind === 'sectionChild' ? 'fibersPatchesLayers' : 'loads'] = (children[w.kind === 'sectionChild' ? 'fibersPatchesLayers' : 'loads'] ?? 0) + 1; continue }
    const e = w.entity as { id?: number; nodeId?: number }
    const id = e.id ?? e.nodeId
    if (id !== undefined) (out[pluralKey(w.kind)] ??= []).push(id)
  }
  return { ...out, ...children }
}
