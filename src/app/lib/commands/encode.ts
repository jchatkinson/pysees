import { resolvedNodal } from '@/app/lib/lineLoads'
import type { ElementEntity, LoadAssignment, Model, PatternEntity } from '@/app/types/model'
import type { SchemaContext } from '@/app/types/schema'
import { getSchemaForFn } from '@/app/lib/commandSchemas'
import { encodeArgs } from '@/app/lib/commands/grammar'
import { CHILD_SHAPES, beamUniformOrder, childShapeKey, elementArgs, elementByType, elementFlags } from '@/app/lib/commands/tables'
import type { Call, Tok } from '@/app/lib/commands/tokens'
import { eleLoadKind, selfWeightOnNodes, shellNodalAreas } from '@/app/lib/shells'
import type { Vec3 } from '@/app/lib/memberFrame'
import { directive } from '@/app/lib/project/annotations'
import { readShellModifiers, sectionNeedsShear, shellModifiersExport, type ShellModifiers } from '@/app/lib/shellModifiers'
import { isStudWall } from '@/app/lib/studWalls'
import { studWallExport, wallLoadNodal } from '@/app/lib/studWallExport'
import { floorJoistLoads } from '@/app/lib/joistElements'
import { isDiaphragm } from '@/app/lib/diaphragms'
import { isFiberWall, mvlemCalls } from '@/app/lib/fiberWalls'
import { isJoistFloor } from '@/app/lib/floors'
import { isArea } from '@/app/lib/areas'
import { isMeshPiece, meshOwner } from '@/app/lib/autoMesh'

/** `E' = E f` and `Ep_modifier = m / f` for modifiers OpenSees can represent; otherwise the reason it cannot. */
function foldShellModifiers(args: Record<string, unknown>, modifiers: ShellModifiers, needsShear: boolean): { args: Record<string, unknown>; reason?: undefined } | { args?: undefined; reason: string } {
  const ep = args.epModifier === undefined || args.epModifier === '' ? 1 : Number(args.epModifier)
  if (ep !== 1) return { reason: 'it also sets a plate modifier' }
  const result = shellModifiersExport(modifiers, needsShear)
  if (!result.exact) return { reason: result.reason }
  const { modifiers: _drop, ...rest } = args
  void _drop
  return { args: { ...rest, eMod: Number(args.eMod) * result.factor, ...(result.epModifier !== 1 ? { epModifier: result.epModifier } : {}) } }
}

/** With `annotate`, the encoder also writes `# @pysees` directives (see `lib/project`). `authored` is the model as the user built it, when `model` was transformed for execution. */
export interface EncodeAnnotation { authored: Model }

/** A generated block: `header` is the authoritative authored definition; the enclosed calls are only the executable equivalent, skipped when opening. */
const generated = (header: Record<string, unknown>, enclosed: Call[]): Call[] => [directive('generated', header, 'begin'), ...enclosed, directive('generated', undefined, 'end')]

/** Element args only PySees reads (not part of any OpenSees command): saved in the element's entity annotation. */
const APP_ARGS = ['autoMesh', 'soil', 'staged'] as const

const byId = <T extends { id: number }>(m: Map<number, T>) => [...m.values()].sort((a, b) => a.id - b.id)

/** A schema-described command from a stored entity. `type` restores the schema's discriminator for entities that predate it in `args`. */
function schemaCall(fn: string, type: string | undefined, args: Record<string, unknown>, ctx: SchemaContext): Call {
  const schema = getSchemaForFn(fn, ctx.ndm)
  if (!schema) return { fn, args: Object.values(args).filter((v): v is Tok => typeof v === 'number' || typeof v === 'string') }
  const choice = schema.args.find((a) => a.kind === 'choice')
  const values = choice && type !== undefined ? { [choice.name]: type, ...args } : args
  return { fn, args: encodeArgs(schema.args, values, ctx, Number(args.matTag) || 1) }
}

/** An analysis-domain command from its values bag; `__args` (set by analysis blocks) is an exact positional list. */
export function encodeOps(fn: string, values: Record<string, unknown>, ctx: SchemaContext): Call {
  if (Array.isArray(values.__args)) {
    return { fn, args: (values.__args as (Tok | boolean | null)[]).flatMap((v): Tok[] => (v === null ? [] : typeof v === 'boolean' ? [v ? 1 : 0] : [v])) }
  }
  return schemaCall(fn, undefined, values, ctx)
}

function encodeChild(child: PatternEntity['children'][number], ctx: SchemaContext): Call {
  if (child.kind === 'load') {
    const a = child.args as { nodeTag: number; values: number[] }
    return { fn: 'load', args: [a.nodeTag, ...a.values] }
  }
  if (child.kind === 'sp') {
    const a = child.args as { nodeTag: number; dof: number; value: number }
    return { fn: 'sp', args: [a.nodeTag, a.dof, a.value] }
  }
  const a = child.args as { eleTags: number[]; wx?: number; wy?: number; wz?: number }
  const comps = beamUniformOrder(ctx.ndm).map((k) => a[k] ?? 0)
  return { fn: 'eleLoad', args: ['-ele', ...a.eleTags, '-type', '-beamUniform', ...comps] }
}

/**
 * OpenSees' shells take no pressure, so a pattern's shell pressures become nodal loads: each node gets the sum, over every pressured
 * shell touching it, of `p · (tributary area) · normal` (the same consistent integral Carapace applies), one `load` per node. The
 * same goes for the self-weight of a `ShellDKGT`, whose `-selfWeight` is applied at twice the weight (`ShellMITC4`'s is correct, only
 * its sign differs, see `encodePattern`): each node gets `ρ h · b · (tributary area)`. The comments name the shells. A user's own
 * nodal load on the same node stays a separate line.
 */
function shellNodalLoads(pattern: PatternEntity, model: Model | undefined, ndf: number): Call[] {
  if (!model) return []
  const calls: Call[] = []
  for (const source of ['pressure', 'selfWeight'] as const) {
    const forces = new Map<number, { f: Vec3; elements: Set<number> }>()
    for (const child of pattern.children) {
      if (child.kind !== 'eleLoad' || eleLoadKind(child.args) !== source) continue
      const a = child.args as { eleTags: number[]; pressure?: number; bx?: number; by?: number; bz?: number }
      for (const tag of a.eleTags) {
        const ele = model.elements.get(tag)
        const xyz = ele?.nodes.map((n) => model.nodes.get(n)?.coords as Vec3 | undefined)
        if (!ele || !xyz || xyz.some((c) => !c) || (source === 'selfWeight' && !selfWeightOnNodes(ele, model.sections))) continue
        const geometry = shellNodalAreas(xyz as Vec3[])
        if (!geometry) continue
        const section = model.sections.get(Number(ele.args.secTag))
        const rhoH = (Number(section?.args.rho) || 0) * (Number(section?.args.h) || 0)
        const perArea: Vec3 = source === 'pressure' ? geometry.normal.map((n) => n * (Number(a.pressure) || 0)) as Vec3 : [(Number(a.bx) || 0) * rhoH, (Number(a.by) || 0) * rhoH, (Number(a.bz) || 0) * rhoH]
        ele.nodes.forEach((node, i) => {
          const entry = forces.get(node) ?? { f: [0, 0, 0] as Vec3, elements: new Set<number>() }
          for (let k = 0; k < 3; k++) entry.f[k] += perArea[k] * geometry.areas[i]
          entry.elements.add(tag)
          forces.set(node, entry)
        })
      }
    }
    for (const [node, { f, elements }] of [...forces].sort((x, y) => x[0] - y[0])) {
      calls.push({
        fn: 'load', args: [node, ...f, ...Array(Math.max(ndf - 3, 0)).fill(0)] as Tok[],
        comment: `shell ${source === 'pressure' ? 'pressure' : 'self-weight'} from element${elements.size > 1 ? 's' : ''} ${[...elements].sort((x, y) => x - y).join(', ')}`,
      })
    }
  }
  return calls
}

/** Whether a load is not representable in OpenSees as authored: shell pressure, and the self-weight of a `ShellDKGT`. Saved projects keep these in a generated block. */
const isShellExpanded = (child: PatternEntity['children'][number], model?: Model) => {
  if (child.kind !== 'eleLoad') return false
  const kind = eleLoadKind(child.args)
  return kind === 'pressure' || (kind === 'selfWeight' && (child.args as { eleTags: number[] }).eleTags.some((t) => selfWeightOnNodes(model?.elements.get(t), model?.sections)))
}

/** `authored` is the pattern as the user built it when `pattern` is the analysis model's (element loads moved to the shells and member
 * pieces meshed from area objects): a project keeps an authored load that changed in the generated block, with the executable one. */
export function encodePattern(pattern: PatternEntity, ctx: SchemaContext, model?: Model, annotate = false, authored?: PatternEntity): Call {
  const call = schemaCall('pattern', pattern.patternType, pattern.args, ctx)
  const expanded = shellNodalLoads(pattern, model, ctx.ndf)
  const authoredShell: { index: number; child: PatternEntity['children'][number] }[] = []
  const enclosed: Call[] = []
  // The executable calls of a load (pressure and DKGT self-weight are in `expanded`).
  const plain = (child: PatternEntity['children'][number]): Call[] => {
    if (child.kind === 'lineLoad' || child.kind === 'diaphragmLoad') return resolvedLoadCalls(child, ctx.ndf)
    if (child.kind === 'floorLoad' || (child.kind === 'eleLoad' && eleLoadKind(child.args) === 'wall')) return model ? (child.kind === 'floorLoad' ? floorLoadCalls(model, child, ctx) : wallLoadNodal(model, child)) : []
    if (child.kind === 'eleLoad' && eleLoadKind(child.args) === 'pressure') return resolvedLoadCalls(child, ctx.ndf)
    if (child.kind === 'eleLoad' && eleLoadKind(child.args) === 'selfWeight') {
      const a = child.args as { eleTags: number[]; bx: number; by: number; bz: number }
      const quads = a.eleTags.filter((tag) => !selfWeightOnNodes(model?.elements.get(tag), model?.sections))
      return [...(quads.length ? [{ fn: 'eleLoad', args: ['-ele', ...quads, '-type', '-selfWeight', ...[a.bx, a.by, a.bz].map((v) => 0 - v)] as Tok[] }] : []), ...resolvedLoadCalls(child, ctx.ndf)]
    }
    return [encodeChild(child, ctx)]
  }
  call.body = pattern.children.flatMap((child, index): Call[] => {
    const auth = authored?.children[index]
    if (annotate && auth && JSON.stringify(auth) !== JSON.stringify(child)) { authoredShell.push({ index, child: auth }); enclosed.push(...plain(child)); return [] }
    // A floor load (Carapace-only) is written as uniform loads on the floor's joists, a wall load as its nodal equivalent on the wall's top
    // nodes; a project keeps the authored load in the generated block.
    if (child.kind === 'floorLoad' || (child.kind === 'eleLoad' && eleLoadKind(child.args) === 'wall')) {
      const nodal = model ? (child.kind === 'floorLoad' ? floorLoadCalls(model, child, ctx) : wallLoadNodal(model, child)) : []
      if (annotate) { authoredShell.push({ index, child }); enclosed.push(...nodal); return [] }
      return nodal
    }
    // A line load or story load (PySees-only) is written as its nodal loads on the analysis model; a project keeps the authored load.
    if (child.kind === 'lineLoad' || child.kind === 'diaphragmLoad') {
      const nodal = resolvedLoadCalls(child, ctx.ndf)
      if (annotate) { authoredShell.push({ index, child }); enclosed.push(...nodal); return [] }
      return nodal
    }
    if (child.kind === 'eleLoad') {
      const kind = eleLoadKind(child.args)
      if (annotate && isShellExpanded(child, model)) {
        authoredShell.push({ index, child })
        if (kind === 'selfWeight') {
          const a = child.args as { eleTags: number[]; bx: number; by: number; bz: number }
          const quads = a.eleTags.filter((tag) => !selfWeightOnNodes(model?.elements.get(tag), model?.sections))
          if (quads.length) enclosed.push({ fn: 'eleLoad', args: ['-ele', ...quads, '-type', '-selfWeight', ...[a.bx, a.by, a.bz].map((v) => 0 - v)] })
        }
        return []
      }
      // Pressure is expanded to nodal loads below. OpenSees' ShellMITC4 applies -selfWeight with the opposite sign of a gravity vector;
      // a ShellDKGT's is expanded to nodal loads too (OpenSees doubles it).
      if (kind === 'pressure') return resolvedLoadCalls(child, ctx.ndf)
      if (kind === 'selfWeight') {
        const a = child.args as { eleTags: number[]; bx: number; by: number; bz: number }
        const quads = a.eleTags.filter((tag) => !selfWeightOnNodes(model?.elements.get(tag), model?.sections))
        return [...(quads.length ? [{ fn: 'eleLoad', args: ['-ele', ...quads, '-type', '-selfWeight', ...[a.bx, a.by, a.bz].map((v) => 0 - v)] as Tok[] }] : []), ...resolvedLoadCalls(child, ctx.ndf)]
      }
    }
    return [encodeChild(child, ctx)]
  }).concat(annotate ? (authoredShell.length ? generated({ kind: 'shellLoads', patternId: pattern.id, children: authoredShell }, [...enclosed, ...expanded]) : []) : expanded)
  if (pattern.name) {
    if (annotate) call.before = [directive('entity', { kind: 'pattern', id: pattern.id, name: pattern.name })]
    else call.comment = pattern.name.replace(/[\r\n]+/g, ' ')
  }
  return call
}

/** A resolved `lineLoad` / `diaphragmLoad` (`args.nodal`) as `load` commands; unresolved (the authored model) it has none. */
function resolvedLoadCalls(child: LoadAssignment, ndf: number): Call[] {
  return resolvedNodal(child).filter((r) => r.slice(1, ndf + 1).some(Boolean)).map(([n, ...v]) => ({ fn: 'load', args: [n, ...v.slice(0, ndf)] }))
}

/** A joist floor's area load as `beamUniform` loads on its joists (`withJoistElements`: each group's load per unit pressure × the pressure). */
function floorLoadCalls(model: Model, child: LoadAssignment, ctx: SchemaContext): Call[] {
  const floor = Number(child.args.floor), groups = floorJoistLoads(model.elements.get(floor))
  const w = (child.args.loads as { w: number }[] | undefined ?? []).reduce((sum, l) => sum + l.w, 0)
  if (!groups) return [{ fn: '#', args: [`WARNING: floor load on joist floor ${floor} left out: the floor has no joists to carry it (see the errors at the top)`] }]
  return groups.map((g) => encodeChild({ kind: 'eleLoad', args: { eleTags: g.eleTags, wy: 0, wz: -g.q * w, wx: 0 } }, ctx))
}

/** The model as commands in a dependency-safe order, with the patterns in `deferredPatterns` left out (declared later, at the stage that claims them). */
export function encodeModel(model: Model, deferredPatterns: ReadonlySet<number> = new Set(), annotate?: EncodeAnnotation): Call[] {
  const ctx: SchemaContext = { ndm: model.config?.ndm ?? 3, ndf: model.config?.ndf ?? 6 }
  const calls: Call[] = [{ fn: 'model', args: ['basic', '-ndm', ctx.ndm, '-ndf', ctx.ndf] }]
  // Nodes the analysis model adds (area meshes): a project skips them on opening, they are made again at compile.
  const derivedNodes: Call[] = []
  for (const n of byId(model.nodes)) (annotate && !annotate.authored.nodes.has(n.id) ? derivedNodes : calls).push({ fn: 'node', args: [n.id, ...n.coords] })
  if (derivedNodes.length) calls.push(...generated({ kind: 'autoMesh', writes: [] }, derivedNodes))
  for (const m of [...model.masses.values()].sort((a, b) => a.nodeId - b.nodeId)) {
    const call: Call = { fn: 'mass', args: [m.nodeId, ...m.values] }
    const authored = annotate?.authored.masses.get(m.nodeId)
    // A mass the earthquake conversion changed (or added): the authored mass, if any, is what opening restores.
    if (annotate && JSON.stringify(authored) !== JSON.stringify(m)) calls.push(...generated({ kind: 'beamMass', nodeId: m.nodeId, writes: authored ? [{ kind: 'mass', entity: authored }] : [] }, [call]))
    else calls.push(call)
  }
  for (const m of byId(model.materials)) {
    // Carapace's stud-wall hold-down: OpenSees gets an Elastic with the tension stiffness and the initial bearing stiffness in compression.
    if (m.matType === 'Anchorage') {
      const a = m.args, eneg = a.bearing === 'linear' ? Number(a.k) || 0 : 0.73 / 0.5 * (Number(a.qr) || 0)
      const call: Call = { fn: 'uniaxialMaterial', args: ['Elastic', m.id, Number(a.tension) || 0, 0, eneg], comment: `WARNING: Anchorage material ${m.id} is Carapace-only; exported as Elastic (tension ${Number(a.tension) || 0}, compression ${eneg}) without slack or bearing crush.` }
      calls.push(...(annotate ? generated({ kind: 'carapaceOnly', writes: [{ kind: 'material', entity: m }] }, [call]) : [call]))
      continue
    }
    const call = schemaCall(m.kind === 'nD' ? 'nDMaterial' : 'uniaxialMaterial', m.matType, m.args, ctx)
    // A soil spring's material (made at compile): skipped on opening.
    if (annotate && !annotate.authored.materials.has(m.id)) { calls.push(...generated({ kind: 'autoMesh', writes: [] }, [call])); continue }
    if (annotate && m.usage) call.before = [directive('entity', { kind: 'material', id: m.id, usage: m.usage })]
    calls.push(call)
  }
  for (const authoredSec of byId(model.sections)) {
    // A section the mass source gave a mass density of its own: OpenSees gets that as rho (its shells' self-weight goes on the nodes).
    const massRho = authoredSec.args.massRho
    const sec = massRho === undefined ? authoredSec : { ...authoredSec, args: Object.fromEntries(Object.entries({ ...authoredSec.args, rho: massRho }).filter(([k]) => k !== 'massRho')) }
    const modifiers = sec.secType === 'ElasticMembranePlateSection' ? readShellModifiers(sec.args) : undefined
    const folded = modifiers ? foldShellModifiers(sec.args, modifiers, sectionNeedsShear(model, sec.id)) : null
    // A project file keeps the authored section and the modifiers in its directive; a plain script folds them into E and Ep_modifier when OpenSees can represent them.
    const call = schemaCall('section', sec.secType, annotate || !folded?.args ? sec.args : folded.args, ctx)
    if (modifiers) {
      if (annotate) call.comment = 'Stiffness modifiers are kept in the project annotation; OpenSees would read this section unmodified.'
      else call.comment = folded?.args ? 'Stiffness modifiers written as E and Ep_modifier.' : `WARNING: this section has stiffness modifiers that OpenSees cannot represent (${folded?.reason}); it is written unmodified.`
    }
    const authored = annotate?.authored.sections.get(sec.id)
    // In a generated block (the mass source changed it) the block's header holds the authored section, modifiers and template included: a
    // directive may not stand inside the block.
    const inGenerated = !!(annotate && authored && massRho !== undefined)
    if (annotate && !inGenerated && (sec.template || modifiers)) call.before = [directive('entity', { kind: 'section', id: sec.id, ...(sec.template ? { template: sec.template } : {}), ...(modifiers ? { modifiers } : {}) })]
    if (sec.children.length) {
      call.body = sec.children.map((c) => {
        const keys = CHILD_SHAPES[childShapeKey(c.kind, c.subType)] ?? Object.keys(c.args)
        const vals = keys.map((k) => c.args[k]).filter((v): v is number => typeof v === 'number')
        return { fn: c.kind, args: c.kind === 'fiber' ? vals : [c.subType, ...vals] }
      })
    }
    if (massRho !== undefined) call.comment = [call.comment, `rho ${massRho} for the mass (mass source); its shells' self-weight is written as nodal loads.`].filter(Boolean).join(' ')
    if (inGenerated) calls.push(...generated({ kind: 'beamMass', sectionId: sec.id, writes: [{ kind: 'section', entity: authored }] }, [call]))
    else calls.push(call)
  }
  for (const gt of byId(model.geomTransfs)) {
    const call = schemaCall('geomTransf', gt.transfType, gt.args, ctx)
    // A transformation the analysis model adds (the end pieces of a split member with offsets): made again at compile.
    calls.push(...(annotate && !annotate.authored.geomTransfs.has(gt.id) ? generated({ kind: 'autoMesh', writes: [] }, [call]) : [call]))
  }
  for (const bi of byId(model.beamIntegrations)) calls.push(schemaCall('beamIntegration', bi.intType, bi.args, ctx))
  const studWalls = studWallExport(model)
  // Materials the export adds (a fiber wall's MVLEM_3D shear spring), numbered after the model's own.
  let nextExtraMaterial = Math.max(model.nextIds.material, ...[...model.materials.keys()].map((k) => k + 1))
  const derivedOwners = new Set([...model.elements.values()].filter(isMeshPiece).map(meshOwner))
  for (const e of byId(model.elements)) {
    if (isFiberWall(e.eleType)) {
      // OpenSees has no FiberWall: written as MVLEM_3D (approximate, with its own shear material); a project keeps the panel as authored.
      const { calls: mv, warnings } = mvlemCalls(model, e, () => nextExtraMaterial++)
      const out: Call[] = mv
      if (out[1]) out[1].comment = `WARNING: fiber wall ${e.id} is Carapace-only; written as MVLEM_3D, an approximation.${warnings.length ? ' ' + warnings.join(' ') : ''}`
      calls.push(...(annotate ? generated({ kind: 'carapaceOnly', writes: [{ kind: 'element', entity: annotate.authored.elements.get(e.id) ?? e }] }, out) : out))
      continue
    }
    if (isStudWall(e.eleType) || isDiaphragm(e.eleType) || isJoistFloor(e.eleType)) {
      // A joist floor has no OpenSees counterpart (it is written as its joists); a project keeps it, as authored, in a generated block.
      const shells = studWalls?.walls.get(e.id) ?? []
      calls.push(...(annotate ? generated({ kind: 'carapaceOnly', writes: [{ kind: 'element', entity: annotate.authored.elements.get(e.id) ?? e }] }, shells) : shells))
      continue
    }
    // An element the export adds (a joist floor's joists): made again at export.
    if (annotate && !annotate.authored.elements.has(e.id) && !isMeshPiece(e)) { calls.push(...generated({ kind: 'autoMesh', writes: [] }, elementCalls(e, ctx).calls)); continue }
    // An area object, or a member split where it meets one or with soil springs: its pieces in one block, headed by the object as authored.
    const owner = meshOwner(e), object = annotate?.authored.elements.get(owner)
    if (annotate && object && (isArea(object.eleType) || derivedOwners.has(owner))) {
      if (e.id === owner || !model.elements.has(owner)) calls.push(...generated({ kind: 'autoMesh', writes: [{ kind: 'element', entity: object }] }, byId(model.elements).filter((x) => meshOwner(x) === owner).flatMap((x) => elementCalls(x, ctx).calls)))
      continue
    }
    const { calls: own, call } = elementCalls(e, ctx)
    if (!call) { calls.push(...own); continue }
    // PySees-only args (auto mesh, soil springs) ride in the element's annotation.
    const app = Object.fromEntries(APP_ARGS.filter((k) => e.args[k] !== undefined).map((k) => [k, e.args[k]]))
    if (annotate && Object.keys(app).length) call.before = [directive('entity', { kind: 'element', id: e.id, args: app })]
    if (e.args.staged === true) call.comment = [call.comment, 'WARNING: staged in PySees (installed unstressed by an Install Staged Elements block); OpenSees has it from the start.'].filter(Boolean).join(' ')
    // Coulomb friction is a Carapace feature (shear that slides against the normal force on the same element); OpenSees' zeroLength has none.
    if (e.eleType === 'zeroLength' && e.args.friction !== undefined && e.args.friction !== null) {
      if (annotate) {
        call.comment = 'Friction is kept in the project annotation; OpenSees would read this element without it.'
        call.before = [directive('entity', { kind: 'element', id: e.id, friction: e.args.friction, ...(Object.keys(app).length ? { args: app } : {}) })]
      } else call.comment = 'WARNING: this element has Coulomb friction, which OpenSees cannot represent here; it is written without it.'
    }
    const authored = annotate?.authored.elements.get(e.id)
    if (annotate && authored && JSON.stringify(authored) !== JSON.stringify(e)) calls.push(...generated({ kind: 'beamMass', elementId: e.id, writes: [{ kind: 'element', entity: authored }] }, [call]))
    else calls.push(call)
  }
  // An area with nothing in the analysis model ("diaphragm and mass only", or one that could not be meshed): a project keeps it as authored.
  if (annotate) {
    const written = new Set([...model.elements.values()].map(meshOwner))
    for (const e of byId(annotate.authored.elements)) if (isArea(e.eleType) && !written.has(e.id)) calls.push(...generated({ kind: 'autoMesh', writes: [{ kind: 'element', entity: e }] }, []))
  }
  return encodeRest(model, calls, ctx, deferredPatterns, annotate, studWalls)
}

/** An element's command (none for one without a known layout: a bare `element` line instead). */
function elementCalls(e: ElementEntity, ctx: SchemaContext): { calls: Call[]; call?: Call } {
  {
    const spec = elementByType(e.eleType)
    if (!spec) return { calls: [{ fn: 'element', args: [e.eleType, e.id, ...e.nodes] }] }
    const args: Tok[] = [spec.opsName, e.id, ...e.nodes, ...elementArgs(spec, ctx.ndm).map((k) => (e.args[k] as Tok | undefined) ?? 0)]
    for (const [flag, { key, vec, bool }] of elementFlags(spec, ctx.ndm)) {
      const v = e.args[key]
      if (bool) { if (v === true) args.push(flag); continue }
      if (vec ? Array.isArray(v) && v.length : typeof v === 'number') args.push(flag, ...(vec ? (v as number[]) : [v as number]))
    }
    const call: Call = { fn: 'element', args }
    return { calls: [call], call }
  }
}

function encodeRest(model: Model, calls: Call[], ctx: SchemaContext, deferredPatterns: ReadonlySet<number>, annotate: EncodeAnnotation | undefined, studWalls: ReturnType<typeof studWallExport>): Call[] {
  for (const r of byId(model.regions)) calls.push(schemaCall('region', undefined, r.args, ctx))
  for (const m of byId(model.misc)) {
    const call = schemaCall(m.fn, undefined, m.args, ctx)
    if (annotate) calls.push(...generated({ kind: 'misc', writes: [{ kind: 'misc', entity: m }] }, [call]))
    else calls.push(call)
  }
  for (const mp of byId(model.mpConstraints)) {
    const call = schemaCall(mp.kind, undefined, mp.args, ctx)
    // One the export adds (a joist's tie, joist nodes in a rigid diaphragm): made again at export.
    if (annotate && !annotate.authored.mpConstraints.has(mp.id)) { calls.push(...generated({ kind: 'autoMesh', writes: [] }, [call])); continue }
    if (annotate) call.before = [directive('entity', { kind: 'mpConstraint', id: mp.id })]
    calls.push(call)
  }
  const fixNodes = [...new Set([...model.fixes.keys(), ...(studWalls?.fixes.keys() ?? [])])].sort((a, b) => a - b)
  for (const id of fixNodes) {
    const authored = model.fixes.get(id), extra = studWalls?.fixes.get(id) ?? []
    const dofs = [...(authored?.dofs ?? []), ...extra]
    const call: Call = { fn: 'fix', args: [id, ...Array.from({ length: ctx.ndf }, (_, i) => (dofs.includes(i + 1) ? 1 : 0))] }
    // DOFs nothing stiffens once stud walls are shells (OpenSees would be singular); a project restores only the authored fix.
    if (annotate && !annotate.authored.fixes.has(id) && !extra.length) calls.push(...generated({ kind: 'autoMesh', writes: [] }, [call])) // a soil spring's ground, an area edge support
    else if (annotate && !extra.length && JSON.stringify(annotate.authored.fixes.get(id)) !== JSON.stringify(authored)) calls.push(...generated({ kind: 'autoMesh', writes: [{ kind: 'fix', entity: annotate.authored.fixes.get(id)! }] }, [call])) // an authored fix an area edge support adds to
    else if (!extra.length) calls.push(call)
    else {
      call.comment = `Also fixes DOF ${extra.join(', ')}, which no element stiffens in the OpenSees stand-in for the stud walls.`
      calls.push(...(annotate ? generated({ kind: 'carapaceOnly', writes: authored ? [{ kind: 'fix', entity: authored }] : [] }, [call]) : [call]))
    }
  }
  for (const ts of byId(model.timeSeries)) calls.push(schemaCall('timeSeries', ts.tsType, ts.args, ctx))
  for (const p of byId(model.patterns)) if (!deferredPatterns.has(p.id)) calls.push(encodePattern(p, ctx, model, !!annotate, annotate?.authored.patterns.get(p.id)))
  return calls
}
