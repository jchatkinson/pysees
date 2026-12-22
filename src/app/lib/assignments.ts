import type { ElementEntity, LoadAssignment, Model } from '@/app/types/model'
import { memberEndsOf } from '@/app/lib/memberEnds'
import { localAxesAngle } from '@/app/lib/editor/memberAxes'
import type { Category } from '@/app/lib/units/units'
import type { OpId, ParamsOf } from '@/app/lib/ops/registry'
import { eleLoadKind } from '@/app/lib/shells'
import { isShell } from '@/app/lib/commands/tables'
import { isArea } from '@/app/lib/areas'
import { frameMesh } from '@/app/lib/autoMesh'
import { lineLoadExtent, lineLoadOn } from '@/app/lib/lineLoads'
import { floorDiaphragmOf } from '@/app/lib/floorDiaphragms'
import { soilOf } from '@/app/lib/soilSprings'

/**
 * Everything assigned to one element or node, so the properties pane can show it all (no hidden state): loads in every pattern,
 * supports, masses, constraints, node springs, soil springs, auto mesh and local axes. (What an object becomes when the model runs
 * is not an assignment: an area's card shows its mesh and springs.)
 * Each row says what it is in parts (text, or a value in a unit category) and, where it can be undone or changed, how: an operation to
 * run (`remove`) or an Edit dialog to open on this object (`edit`).
 */
export type Part = string | { value: number; cat: Category | null }
export type OpCall = { [K in OpId]: { id: K; params: ParamsOf<K> } }[OpId]
export interface AssignmentRow {
  /** Groups rows in the pane and in a multi-selection summary. */
  kind: 'load' | 'support' | 'mass' | 'constraint' | 'spring' | 'soil' | 'autoMesh' | 'axes' | 'releases' | 'offsets'
  label: string
  parts: Part[]
  remove?: OpCall
  edit?: 'soil' | 'frameMesh' | 'nodeSpring' | 'releases' | 'offsets' | 'localAxes'
}
export type Target = { kind: 'node' | 'element'; id: number }

const DOF_NAMES = { 2: ['Ux', 'Uy', 'Rz'], 3: ['Ux', 'Uy', 'Uz', 'Rx', 'Ry', 'Rz'] } as const
const FORCE_NAMES = { 2: ['Fx', 'Fy', 'Mz'], 3: ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz'] } as const
const patternName = (model: Model, id: number) => model.patterns.get(id)?.name ?? `Pattern ${id}`
const isMember = (e: ElementEntity) => e.nodes.length === 2 && (/BeamColumn$/i.test(e.eleType) || /^truss$/i.test(e.eleType))

/** A story load on a rigid diaphragm: its forces and where they act. */
function storyLoadParts(c: LoadAssignment): Part[] {
  const comps = (['fx', 'fy', 'mz'] as const).flatMap((k): Part[] => (Number(c.args[k]) ? [`${k[0].toUpperCase()}${k[1]}`, { value: Number(c.args[k]), cat: k === 'mz' ? 'moment' : 'force' }] : []))
  return ['story load', ...comps, Array.isArray(c.args.at) ? 'at a point' : 'at the centre of mass']
}

/** A load on an element, in words and values. */
function elementLoadParts(c: LoadAssignment): Part[] {
  const a = c.args as Record<string, number>
  if (c.kind === 'floorLoad') return ['area load', { value: (c.args.loads as { w: number }[]).reduce((s, l) => s + l.w, 0), cat: 'stress' }]
  if (c.kind === 'diaphragmLoad') return storyLoadParts(c)
  if (c.kind === 'lineLoad') {
    const l = lineLoadExtent(c.args)
    return l ? ['line load', { value: l.min, cat: 'forcePerLength' }, ...(l.max - l.min > 1e-6 * Math.abs(l.max) ? ['to', { value: l.max, cat: 'forcePerLength' as Category }] : []), '· total', { value: l.total, cat: 'force' }] : ['line load']
  }
  switch (eleLoadKind(c.args)) {
    case 'pressure': return ['pressure', { value: a.pressure, cat: 'stress' }]
    case 'selfWeight': return ['self-weight', ...(['bx', 'by', 'bz'] as const).flatMap((k): Part[] => (a[k] ? [k, { value: a[k], cat: 'acceleration' }] : []))]
    case 'wall': return [String(c.args.loadType)]
    default: return ['uniform', 'wy', { value: a.wy ?? 0, cat: 'forcePerLength' }, ...(a.wz !== undefined ? ['wz', { value: a.wz, cat: 'forcePerLength' as Category }] : []), 'wx', { value: a.wx ?? 0, cat: 'forcePerLength' }]
  }
}

export function assignmentsOf(model: Model, target: Target): AssignmentRow[] {
  const ndm = model.config?.ndm === 2 ? 2 : 3
  const rows: AssignmentRow[] = []
  const id = target.id
  const loadRows = (match: (c: LoadAssignment) => boolean, parts: (c: LoadAssignment) => Part[]) => {
    for (const p of [...model.patterns.values()].sort((a, b) => a.id - b.id)) p.children.forEach((c, index) => {
      if (match(c)) rows.push({ kind: 'load', label: patternName(model, p.id), parts: parts(c), remove: { id: 'load.unassign', params: { pattern: p.id, index, ...(target.kind === 'element' ? { element: id } : { node: id }) } } })
    })
  }

  if (target.kind === 'node') {
    if (!model.nodes.has(id)) return rows
    const fix = model.fixes.get(id)
    if (fix) rows.push({ kind: 'support', label: 'Support', parts: [fix.dofs.length === (model.config?.ndf ?? 6) ? 'fixed' : `restrained ${fix.dofs.map((d) => DOF_NAMES[ndm][d - 1] ?? d).join(' ')}`], remove: { id: 'support.remove', params: { nodes: [id] } } })
    const mass = model.masses.get(id)
    if (mass) rows.push({ kind: 'mass', label: 'Mass', parts: mass.values.flatMap((v, k) => (v ? [DOF_NAMES[ndm][k] ?? `dof ${k + 1}`, { value: v, cat: k < ndm ? 'mass' as Category : 'massInertia' as Category }] : [])) })
    loadRows((c) => c.kind === 'diaphragmLoad' && Number(c.args.nodeTag) === id, storyLoadParts)
    loadRows((c) => (c.kind === 'load' || c.kind === 'sp') && Number(c.args.nodeTag) === id, (c) => c.kind === 'sp'
      ? ['imposed', DOF_NAMES[ndm][Number(c.args.dof) - 1] ?? `dof ${c.args.dof}`, { value: Number(c.args.value), cat: Number(c.args.dof) <= ndm ? 'length' : null }]
      : (c.args.values as number[]).flatMap((v, k) => (v ? [FORCE_NAMES[ndm][k] ?? `dof ${k + 1}`, { value: v, cat: k < ndm ? 'force' as Category : 'moment' as Category }] : [])))
    for (const mp of [...model.mpConstraints.values()].sort((a, b) => a.id - b.id)) {
      const a = mp.args, r = Number(a.rNodeTag), cs = [a.cNodeTag, ...((a.cNodeTags as unknown[]) ?? [])].filter((x) => x !== undefined).map(Number)
      if (r !== id && !cs.includes(id)) continue
      const other = r === id ? (cs.length > 1 ? `${cs.length} nodes` : `node ${cs[0]}`) : `node ${r}`
      const dofs = Array.isArray(a.dofs) ? ` (${(a.dofs as number[]).map((d) => DOF_NAMES[ndm][d - 1]).join(' ')})` : ''
      rows.push({ kind: 'constraint', label: mp.kind === 'rigidDiaphragm' ? 'Rigid diaphragm' : mp.kind, parts: [`${r === id ? 'retains' : 'follows'} ${other}${dofs}`], remove: mp.kind === 'rigidDiaphragm' ? { id: 'diaphragm.remove', params: { nodes: [id] } } : { id: 'entity.delete', params: { kind: 'mpConstraint', id: mp.id } } })
    }
    // Node springs: a zero-length from this node to a node fixed in every DOF that nothing else uses.
    const users = new Map<number, number>()
    for (const e of model.elements.values()) for (const n of e.nodes) users.set(n, (users.get(n) ?? 0) + 1)
    for (const e of model.elements.values()) {
      if (e.eleType !== 'zeroLength' || !e.nodes.includes(id)) continue
      const ground = e.nodes.find((n) => n !== id)
      const anchored = ground !== undefined && (model.fixes.get(ground)?.dofs.length ?? 0) === (model.config?.ndf ?? 6) && users.get(ground) === 1
      const mats = ((e.args.mat as number[]) ?? []).map((m) => model.materials.get(m))
      const dirs = (e.args.dir as number[]) ?? []
      rows.push({
        kind: 'spring', label: anchored ? 'Spring to ground' : `Zero-length ${e.id}`,
        parts: dirs.flatMap((d, k) => [DOF_NAMES[ndm][d - 1] ?? `dir ${d}`, mats[k]?.matType === 'ENT' ? 'compression only' : '', { value: Number(mats[k]?.args.e ?? NaN), cat: d <= ndm ? 'forcePerLength' as Category : 'moment' as Category }]).filter((p) => p !== ''),
        ...(anchored ? { remove: { id: 'edit.delete', params: { nodes: [ground!], elements: [e.id] } } } : {}),
      })
    }
    return rows
  }

  const e = model.elements.get(id)
  if (!e) return rows
  loadRows((c) => (c.kind === 'eleLoad' && Array.isArray(c.args.eleTags) && (c.args.eleTags as number[]).includes(id)) || (c.kind === 'floorLoad' && c.args.floor === id)
    || (c.kind === 'lineLoad' && lineLoadOn(c.args, e, model.nodes)) || (c.kind === 'diaphragmLoad' && !!floorDiaphragmOf(e.args) && e.nodes.includes(Number(c.args.nodeTag))), elementLoadParts)
  const diaphragm = floorDiaphragmOf(e.args)
  if (diaphragm) {
    const args = Object.fromEntries(Object.entries(e.args).filter(([k]) => !['diaphragm', 'diaphragmNodes', 'diaphragmOnly', 'twoWay', 'spanAngle'].includes(k)))
    rows.push({ kind: 'constraint', label: 'Rigid diaphragm', parts: [diaphragm, ...(e.args.diaphragmOnly === true ? ['· no shells'] : [])], remove: { id: 'entity.write', params: { writes: [{ kind: 'element', entity: { ...e, args } }], label: 'Remove floor diaphragm' } } })
  }
  const soil = soilOf(e)
  if (soil) {
    const surface = isArea(e.eleType) || isShell(e.eleType)
    rows.push({
      kind: 'soil', label: 'Soil springs',
      parts: [surface ? 'ks' : 'k', { value: soil.k, cat: surface ? 'subgradeModulus' : 'lineStiffness' }, soil.behavior === 'compression' ? '· compression only' : '· both ways', `· along ${!soil.dir || soil.dir === 'normal' ? (surface ? 'the normal' : ndm === 3 ? 'Z' : 'Y') : soil.dir.toUpperCase()}`, ...(soil.front ? ['· soil in front'] : [])],
      remove: { id: 'assign.soil', params: { elements: [id], kind: surface ? 'area' : 'line', spring: null } }, edit: 'soil',
    })
  }
  const mesh = frameMesh(e)
  if (mesh) rows.push({ kind: 'autoMesh', label: 'Auto mesh', parts: [...(mesh.atIntersections ? ['at intersections'] : []), ...(Number(mesh.maxLength) > 0 ? ['max length', { value: Number(mesh.maxLength), cat: 'length' as Category }] : [])], remove: { id: 'assign.frameMesh', params: { elements: [id], atIntersections: false, off: true } }, edit: 'frameMesh' })
  if (isMember(e) && e.args.transfTag !== undefined) {
    const t = model.geomTransfs.get(Number(e.args.transfTag))
    const angle = ndm === 3 && /BeamColumn$/i.test(e.eleType) ? localAxesAngle(model, e) : null
    if (t) rows.push({
      kind: 'axes', label: 'Local axes', parts: [...(angle ? [`turned ${angle}° ·`] : []), `${t.transfType} transformation ${t.id}`, ...(Array.isArray(t.args.vecxz) ? [`vecxz (${(t.args.vecxz as number[]).join(', ')})`] : [])],
      ...(angle !== null ? { edit: 'localAxes' as const } : {}), ...(angle ? { remove: { id: 'assign.localAxes' as const, params: { elements: [id], angle: 0 } } } : {}),
    })
  }
  const ends = memberEndsOf(e, model.geomTransfs, ndm)
  if (ends && (ends.releaseZ || ends.releaseY)) {
    const words = ['', 'end i', 'end j', 'both ends']
    rows.push({ kind: 'releases', label: 'End releases', parts: ndm === 2 ? [words[ends.releaseZ]] : [...(ends.releaseZ ? [`${words[ends.releaseZ]} about z`] : []), ...(ends.releaseY ? [`${words[ends.releaseY]} about y`] : [])], remove: { id: 'assign.releases', params: { elements: [id], z: 0, ...(ndm === 3 ? { y: 0 } : {}) } }, edit: 'releases' })
  }
  if (ends && [...ends.dI, ...ends.dJ].some((v) => v !== 0)) {
    rows.push({ kind: 'offsets', label: 'End offsets', parts: ['i', { value: Math.hypot(...ends.dI), cat: 'length' }, '· j', { value: Math.hypot(...ends.dJ), cat: 'length' }], remove: { id: 'assign.offsets', params: { elements: [id], mode: 'none' } }, edit: 'offsets' })
  }
  if (Number(e.args.mass) > 0) rows.push({ kind: 'mass', label: 'Mass', parts: ['per length', { value: Number(e.args.mass), cat: 'massPerLength' }] })
  if (Number(e.args.rho) > 0) rows.push({ kind: 'mass', label: 'Mass', parts: ['rho', { value: Number(e.args.rho), cat: 'massPerLength' }] })
  return rows
}
