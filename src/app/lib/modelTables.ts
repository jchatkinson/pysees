import { applyModelWrite, deleteEntity, removeModelChild } from '@/app/lib/modelWrite'
import { getAvailableSchemas } from '@/app/lib/commandSchemas'
import { resolveQty } from '@/app/lib/units/quantities'
import { eleLoadKind } from '@/app/lib/shells'
import type { Category } from '@/app/lib/units/units'
import type { ArgDef } from '@/app/types/schema'
import type { ElementEntity, LoadAssignment, MaterialEntity, Model, SectionEntity } from '@/app/types/model'

/** The model tables (Model › Tables): one row per node, member, nodal load, member load, material or section. */
export type TableId = 'nodes' | 'members' | 'nodalLoads' | 'memberLoads' | 'materials' | 'sections'
export const TABLES: { id: TableId; label: string }[] = [
  { id: 'nodes', label: 'Nodes' }, { id: 'members', label: 'Members' }, { id: 'nodalLoads', label: 'Nodal loads' },
  { id: 'memberLoads', label: 'Member loads' }, { id: 'materials', label: 'Materials' }, { id: 'sections', label: 'Sections' },
]

/** `number` cells hold a base-unit value of `qty`; `ids` a list of tags; `text` a string. */
export interface TableColumn { id: string; header: string; type: 'int' | 'number' | 'ids' | 'text'; qty?: Category | null; readOnly?: boolean; tip?: string }
export type Cell = number | string | number[] | null
/** `key` names the row (`n:3`, `l:<pattern>:<child index>`); `nodes` / `elements` are the scene objects it stands for (selection). `fixed` columns can't be edited on this row. */
export interface TableRow { key: string; cells: Record<string, Cell>; nodes: number[]; elements: number[]; fixed?: string[] }
export interface TableView { columns: TableColumn[]; rows: TableRow[]; idColumn: string | null }

/** One row's change: `key` null creates a row (from `template`'s row when given). Values are parsed, in base units; null clears a cell. */
export interface TableEdit { key: string | null; values: Record<string, Cell>; template?: string }

const MEMBER = /^(elasticBeamColumn|dispBeamColumn|forceBeamColumn|truss|corotTruss|elasticTimoshenkoBeam)$/i
export const isMember = (e: ElementEntity) => e.nodes.length === 2 && MEMBER.test(e.eleType)
const isElastic = (t: string) => /^elasticBeamColumn$/i.test(t)
const isFiber = (t: string) => /^(disp|force)BeamColumn$/i.test(t)
const isTruss = (t: string) => /truss$/i.test(t)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const AXES = ['x', 'y', 'z']
/** DOF labels: translations then rotations (2D: Fx Fy Mz). */
export function dofLabels(ndm: number, ndf: number, f = 'F', m = 'M'): string[] {
  const rot = ndm === 2 ? ['z'] : AXES
  return Array.from({ length: ndf }, (_, i) => (i < ndm ? `${f}${AXES[i]}` : `${m}${rot[i - ndm] ?? i + 1}`))
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------------------

/** The table's columns and rows for `model`. */
export function tableView(model: Model, id: TableId): TableView {
  const cfg = model.config
  if (!cfg) return { columns: [], rows: [], idColumn: null }
  const { ndm, ndf } = cfg
  switch (id) {
    case 'nodes': {
      const columns: TableColumn[] = [
        { id: 'id', header: 'Node', type: 'int' },
        ...AXES.slice(0, ndm).map((a): TableColumn => ({ id: a, header: a.toUpperCase(), type: 'number', qty: 'length' })),
        { id: 'support', header: 'Restraint', type: 'text', tip: `1 for each restrained DOF, in order (${dofLabels(ndm, ndf, 'U', 'R').join(' ')}); blank for free` },
        ...AXES.slice(0, ndm).map((a): TableColumn => ({ id: `m${a}`, header: `Mass ${a.toUpperCase()}`, type: 'number', qty: 'mass' })),
      ]
      const rows = [...model.nodes.values()].map((n): TableRow => {
        const fix = model.fixes.get(n.id), mass = model.masses.get(n.id)
        const cells: Record<string, Cell> = { id: n.id, support: fix ? Array.from({ length: ndf }, (_, i) => (fix.dofs.includes(i + 1) ? '1' : '0')).join('') : '' }
        AXES.slice(0, ndm).forEach((a, i) => { cells[a] = n.coords[i] ?? 0; cells[`m${a}`] = mass ? mass.values[i] ?? 0 : null })
        return { key: `n:${n.id}`, cells, nodes: [n.id], elements: [] }
      })
      return { columns, rows, idColumn: 'id' }
    }
    case 'members': {
      const elastic: TableColumn[] = (ndm === 2 ? ['A', 'E', 'Iz'] : ['A', 'E', 'G', 'J', 'Iy', 'Iz']).map((k) => ({ id: k, header: k, type: 'number', qty: k === 'A' ? 'area' : k === 'E' || k === 'G' ? 'stress' : 'inertia' }))
      const columns: TableColumn[] = [
        { id: 'id', header: 'Member', type: 'int' }, { id: 'type', header: 'Type', type: 'text', readOnly: true },
        { id: 'i', header: 'Node i', type: 'int' }, { id: 'j', header: 'Node j', type: 'int' },
        { id: 'length', header: 'Length', type: 'number', qty: 'length', readOnly: true },
        { id: 'transfTag', header: 'Transf', type: 'int', tip: 'Geometric transformation tag' },
        { id: 'integrationTag', header: 'Integration', type: 'int', tip: 'Beam integration tag (fiber members)' },
        { id: 'matTag', header: 'Material', type: 'int', tip: 'Material tag (trusses)' },
        ...elastic,
        ...(ndm === 2 ? [{ id: 'release', header: 'Release', type: 'int', tip: '0 none, 1 end i, 2 end j, 3 both' } as TableColumn]
          : [{ id: 'releasez', header: 'Release z', type: 'int', tip: 'Moment about local z released: 0 none, 1 end i, 2 end j, 3 both' } as TableColumn, { id: 'releasey', header: 'Release y', type: 'int', tip: 'Moment about local y released: 0 none, 1 end i, 2 end j, 3 both' } as TableColumn]),
      ]
      const rows = [...model.elements.values()].filter(isMember).map((e): TableRow => {
        const [a, b] = e.nodes.map((n) => model.nodes.get(n)?.coords)
        const t = e.eleType, cells: Record<string, Cell> = { id: e.id, type: t, i: e.nodes[0], j: e.nodes[1], length: a && b ? Math.hypot(...a.map((v, k) => v - (b[k] ?? 0))) : null }
        const own = (k: string) => (isTruss(t) ? k === 'A' || k === 'matTag' : isFiber(t) ? k === 'transfTag' || k === 'integrationTag' || k.startsWith('release') : isElastic(t) ? k !== 'integrationTag' && k !== 'matTag' : false)
        const fixed = columns.filter((c) => !c.readOnly && !['id', 'i', 'j'].includes(c.id) && !own(c.id)).map((c) => c.id)
        for (const c of columns.slice(5)) cells[c.id] = own(c.id) ? num(e.args[c.id]) ?? (c.id.startsWith('release') ? 0 : null) : null
        return { key: `e:${e.id}`, cells, nodes: [], elements: [e.id], fixed }
      })
      return { columns, rows, idColumn: 'id' }
    }
    case 'nodalLoads': {
      const labels = dofLabels(ndm, ndf)
      const columns: TableColumn[] = [{ id: 'pattern', header: 'Pattern', type: 'int' }, { id: 'node', header: 'Node', type: 'int' }, ...labels.map((l, i): TableColumn => ({ id: `v${i}`, header: l, type: 'number', qty: i < ndm ? 'force' : 'moment' }))]
      const rows: TableRow[] = []
      for (const p of model.patterns.values()) p.children.forEach((c, index) => {
        if (c.kind !== 'load') return
        const node = Number(c.args.nodeTag), values = Array.isArray(c.args.values) ? c.args.values.map(Number) : []
        rows.push({ key: `l:${p.id}:${index}`, cells: { pattern: p.id, node, ...Object.fromEntries(labels.map((_, i) => [`v${i}`, values[i] ?? 0])) }, nodes: [node], elements: [], fixed: ['pattern'] })
      })
      return { columns, rows, idColumn: null }
    }
    case 'memberLoads': {
      const comps = ndm === 2 ? ['wy', 'wx'] : ['wy', 'wz', 'wx']
      const columns: TableColumn[] = [{ id: 'pattern', header: 'Pattern', type: 'int' }, { id: 'elements', header: 'Members', type: 'ids' }, ...comps.map((k): TableColumn => ({ id: k, header: k, type: 'number', qty: 'forcePerLength', tip: `Uniform load along local ${k.slice(1)}` }))]
      const rows: TableRow[] = []
      for (const p of model.patterns.values()) p.children.forEach((c, index) => {
        if (!isBeamLoad(c)) return
        const tags = (c.args.eleTags as unknown[]).map(Number)
        rows.push({ key: `l:${p.id}:${index}`, cells: { pattern: p.id, elements: tags, ...Object.fromEntries(comps.map((k) => [k, num(c.args[k]) ?? 0])) }, nodes: [], elements: tags, fixed: ['pattern'] })
      })
      return { columns, rows, idColumn: null }
    }
    case 'materials': case 'sections': {
      const list: (MaterialEntity | SectionEntity)[] = id === 'materials' ? [...model.materials.values()] : [...model.sections.values()]
      const typeOf = (x: MaterialEntity | SectionEntity) => ('matType' in x ? x.matType : x.secType)
      const argCols = new Map<string, TableColumn>()
      const owned = new Map<number, Set<string>>()
      for (const x of list) {
        const defs = argDefs(model, id, x), own = new Set<string>()
        for (const d of defs) {
          if (!(d.kind === 'float' || d.kind === 'int') || SKIP_ARGS.has(d.name)) continue
          own.add(d.name)
          const qty = resolveQty(d.qty, { ndm, usage: 'usage' in x ? x.usage : undefined })
          const prev = argCols.get(d.name)
          // The same arg name may mean different units in two types (a spring's force vs a law's stress): such a column shows base units.
          argCols.set(d.name, { id: d.name, header: d.name, type: d.kind === 'int' ? 'int' : 'number', qty: prev && prev.qty !== qty ? null : qty })
        }
        owned.set(x.id, own)
      }
      const columns: TableColumn[] = [{ id: 'id', header: id === 'materials' ? 'Material' : 'Section', type: 'int' }, { id: 'type', header: 'Type', type: 'text', readOnly: true },
        ...(id === 'materials' ? [] : [{ id: 'fibers', header: 'Fibers', type: 'int', readOnly: true, tip: 'Fiber, patch and layer items (edit them in the section editor)' } as TableColumn]), ...argCols.values()]
      const rows = list.map((x): TableRow => {
        const own = owned.get(x.id)!
        const cells: Record<string, Cell> = { id: x.id, type: typeOf(x), ...(id === 'sections' ? { fibers: (x as SectionEntity).children.length || null } : {}) }
        for (const k of argCols.keys()) cells[k] = own.has(k) ? num(x.args[k]) : null
        return { key: `${id === 'materials' ? 'm' : 's'}:${x.id}`, cells, nodes: [], elements: [], fixed: [...argCols.keys()].filter((k) => !own.has(k)) }
      })
      return { columns, rows, idColumn: 'id' }
    }
  }
}

const SKIP_ARGS = new Set(['matTag', 'secTag', 'tag', 'type', 'matType'])
const isBeamLoad = (c: LoadAssignment) => c.kind === 'eleLoad' && Array.isArray(c.args.eleTags) && eleLoadKind(c.args) === 'beam'

/** A material's or section's numeric schema args for its type (the type choice's yielded args, flags' args included), resolved for the model's ndm. */
function argDefs(model: Model, id: 'materials' | 'sections', x: MaterialEntity | SectionEntity): ArgDef[] {
  const fn = id === 'materials' ? ('kind' in x && x.kind === 'nD' ? 'nDMaterial' : 'uniaxialMaterial') : 'section'
  const type = 'matType' in x ? x.matType : x.secType
  const flat = (defs: ArgDef[]): ArgDef[] => defs.flatMap((d) => (d.kind === 'flag' ? flat(d.args) : [d]))
  for (const s of getAvailableSchemas(model.config!.ndm).filter((c) => c.fn === fn)) {
    for (const a of [...s.args, ...(s.optional ?? [])]) if (a.kind === 'choice' && a.yields[type]) return flat(a.yields[type])
  }
  return Object.keys(x.args).filter((k) => num(x.args[k]) !== null).map((name) => ({ kind: 'float', name }) as ArgDef)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------------------------------------------------------------

export interface EditResult { model: Model; errors: string[]; created: number; changed: number }

/** Applies row edits to `model` (all or nothing per row: a row with an error is skipped and reported). */
export function applyTableEdits(model: Model, table: TableId, edits: TableEdit[]): EditResult {
  const errors: string[] = []
  let m = model, created = 0, changed = 0
  for (const [k, e] of edits.entries()) {
    try {
      const before = m
      m = applyRow(m, table, e)
      if (m !== before) { if (e.key === null) created++; else changed++ }
    } catch (err) { errors.push(`${edits.length > 1 ? `Row ${k + 1}: ` : ''}${(err as Error).message}`) }
  }
  return { model: m, errors, created, changed }
}

/** Removes the rows (`key`s); a node or member goes with what references it, as Delete does. */
export function deleteTableRows(model: Model, keys: string[]): Model {
  let m = model
  const loads = keys.filter((k) => k.startsWith('l:')).map((k) => k.split(':').map(Number)).sort((a, b) => b[2] - a[2])
  for (const [, p, i] of loads) if (m.patterns.get(p)?.children[i]) m = removeModelChild(m, 'pattern', p, i)
  const kinds = { n: 'node', e: 'element', m: 'material', s: 'section' } as const
  for (const k of keys) {
    const [t, id] = k.split(':'), kind = kinds[t as keyof typeof kinds]
    if (kind) m = deleteEntity(m, kind, Number(id))
  }
  return m
}

const need = (v: Cell | undefined, what: string): number => { const n = typeof v === 'number' ? v : null; if (n === null) throw new Error(`${what} is required.`); return n }
const has = (values: Record<string, Cell>, k: string) => Object.prototype.hasOwnProperty.call(values, k)
function newId(model: Model, kind: 'node' | 'element' | 'material' | 'section', given: Cell | undefined, map: Map<number, unknown>): number {
  if (given === null || given === undefined) return Math.max(model.nextIds[kind], ...[...map.keys()].map((k) => k + 1))
  if (typeof given !== 'number' || !Number.isInteger(given) || given < 1) throw new Error('Ids are positive whole numbers.')
  return given
}
const rowId = (key: string) => Number(key.split(':')[1])

function applyRow(m: Model, table: TableId, e: TableEdit): Model {
  const { ndm, ndf } = m.config!, v = e.values
  if (e.key !== null && has(v, 'id') && v.id !== rowId(e.key)) throw new Error('Ids can\'t be changed here; renumbering is not supported.')
  switch (table) {
    case 'nodes': {
      const id = e.key ? rowId(e.key) : newId(m, 'node', v.id, m.nodes)
      if (!e.key && m.nodes.has(id)) return applyRow(m, table, { ...e, key: `n:${id}` })
      const node = m.nodes.get(id), coords = AXES.slice(0, ndm).map((a, i) => (has(v, a) ? need(v[a], a.toUpperCase()) : node?.coords[i] ?? 0))
      let out = node && coords.every((c, i) => c === node.coords[i]) ? m : applyModelWrite(m, { kind: 'node', entity: { id, coords } })
      if (has(v, 'support')) {
        const text = String(v.support ?? '').replace(/[\s,]/g, '').toLowerCase()
        const dofs = text === 'fixed' ? Array.from({ length: ndf }, (_, i) => i + 1) : text === 'pinned' ? Array.from({ length: ndm }, (_, i) => i + 1) : [...text].flatMap((c, i) => (c === '1' ? [i + 1] : []))
        if (!/^(fixed|pinned|[01]*)$/.test(text) || text.length > ndf && /^[01]+$/.test(text)) throw new Error(`Restraint is up to ${ndf} digits of 0 or 1 (or "fixed" / "pinned").`)
        const cur = out.fixes.get(id)?.dofs ?? []
        if (dofs.join() !== cur.join()) out = dofs.length ? applyModelWrite(out, { kind: 'fix', entity: { nodeId: id, dofs } }) : deleteEntity(out, 'fix', id)
      }
      const massKeys = AXES.slice(0, ndm).map((a) => `m${a}`)
      if (massKeys.some((k) => has(v, k))) {
        const cur = out.masses.get(id)?.values ?? Array(ndf).fill(0)
        const values = cur.map((x, i) => (i < ndm && has(v, massKeys[i]) ? (typeof v[massKeys[i]] === 'number' ? v[massKeys[i]] as number : 0) : x))
        if (values.join() !== cur.join() || !out.masses.has(id)) out = values.every((x) => x === 0) ? (out.masses.has(id) ? deleteEntity(out, 'mass', id) : out) : applyModelWrite(out, { kind: 'mass', entity: { nodeId: id, values } })
      }
      return out
    }
    case 'members': {
      let cur = e.key ? m.elements.get(rowId(e.key)) : undefined
      if (!e.key) {
        const id = newId(m, 'element', v.id, m.elements)
        cur = m.elements.get(id)
        if (cur && !isMember(cur)) throw new Error(`Element ${id} is not a member.`)
        if (!cur) {
          const tpl = e.template ? m.elements.get(rowId(e.template)) : [...m.elements.values()].reverse().find(isMember)
          if (!tpl || !isMember(tpl)) throw new Error('A new member copies the type and properties of an existing one: add a member in the viewport first.')
          cur = { id, eleType: tpl.eleType, nodes: [], args: { ...tpl.args } }
        }
      }
      if (!cur) throw new Error('This member no longer exists.')
      const nodes = [has(v, 'i') ? need(v.i, 'Node i') : cur.nodes[0], has(v, 'j') ? need(v.j, 'Node j') : cur.nodes[1]]
      for (const n of nodes) if (n === undefined || !m.nodes.has(n)) throw new Error(n === undefined ? 'Nodes i and j are required.' : `Node ${n} does not exist.`)
      if (nodes[0] === nodes[1]) throw new Error('A member needs two different nodes.')
      const args = { ...cur.args }
      const fixed = new Set(tableView(m, 'members').rows.find((r) => r.key === `e:${cur!.id}`)?.fixed ?? (e.template ? tableView(m, 'members').rows.find((r) => r.key === e.template)?.fixed : []) ?? [])
      for (const [k, x] of Object.entries(v)) {
        if (['id', 'type', 'i', 'j', 'length'].includes(k)) continue
        if (fixed.has(k)) { if (x !== null) throw new Error(`${cur.eleType} has no ${k}.`); continue }
        if (k.startsWith('release')) { const r = x ?? 0; if (![0, 1, 2, 3].includes(r as number)) throw new Error('A release is 0, 1, 2 or 3.'); if (r) args[k] = r; else delete args[k]; continue }
        args[k] = need(x, k)
        if (k === 'transfTag' && !m.geomTransfs.has(args[k] as number)) throw new Error(`Transformation ${args[k]} does not exist.`)
        if (k === 'integrationTag' && !m.beamIntegrations.has(args[k] as number)) throw new Error(`Beam integration ${args[k]} does not exist.`)
        if (k === 'matTag' && !m.materials.has(args[k] as number)) throw new Error(`Material ${args[k]} does not exist.`)
      }
      const next = { ...cur, nodes, args }
      return JSON.stringify(next) === JSON.stringify(m.elements.get(cur.id)) ? m : applyModelWrite(m, { kind: 'element', entity: next })
    }
    case 'nodalLoads': case 'memberLoads': {
      const [, ps, is] = e.key ? e.key.split(':') : []
      const tpl = !e.key && e.template ? e.template.split(':').map(Number) : null
      const patternId = e.key ? Number(ps) : has(v, 'pattern') ? need(v.pattern, 'Pattern') : tpl ? tpl[1] : [...m.patterns.values()].find((p) => p.patternType === 'Plain')?.id
      const pattern = patternId === undefined ? undefined : m.patterns.get(patternId)
      if (!pattern) throw new Error(patternId === undefined ? 'Add a Plain load pattern first.' : `Pattern ${patternId} does not exist.`)
      const index = e.key ? Number(is) : undefined, child = index !== undefined ? pattern.children[index] : undefined
      if (e.key && !child) throw new Error('This load no longer exists.')
      let args: Record<string, unknown>
      if (table === 'nodalLoads') {
        const node = has(v, 'node') ? need(v.node, 'Node') : num(child?.args.nodeTag)
        if (node === null || !m.nodes.has(node)) throw new Error(node === null ? 'Node is required.' : `Node ${node} does not exist.`)
        const values = Array.from({ length: ndf }, (_, i) => (has(v, `v${i}`) ? (typeof v[`v${i}`] === 'number' ? v[`v${i}`] as number : 0) : Number((child?.args.values as unknown[] | undefined)?.[i]) || 0))
        args = { ...child?.args, nodeTag: node, values }
      } else {
        const tags = has(v, 'elements') ? v.elements : child?.args.eleTags
        if (!Array.isArray(tags) || !tags.length) throw new Error('List the members the load is on.')
        for (const t of tags) if (!m.elements.has(Number(t)) || !isMember(m.elements.get(Number(t))!)) throw new Error(`Member ${t} does not exist.`)
        args = { ...child?.args, eleTags: tags.map(Number) }
        for (const k of ndm === 2 ? ['wy', 'wx'] : ['wy', 'wz', 'wx']) args[k] = has(v, k) ? (typeof v[k] === 'number' ? v[k] : 0) : num(child?.args[k]) ?? 0
      }
      const next: LoadAssignment = { kind: table === 'nodalLoads' ? 'load' : 'eleLoad', args }
      if (child && JSON.stringify(child) === JSON.stringify(next)) return m
      return applyModelWrite(m, { kind: 'patternChild', patternId: pattern.id, child: next, ...(index !== undefined ? { childIndex: index } : {}) })
    }
    case 'materials': case 'sections': {
      const mats = table === 'materials', map: Map<number, MaterialEntity | SectionEntity> = mats ? m.materials : m.sections
      let cur = e.key ? map.get(rowId(e.key)) : undefined
      if (!e.key) {
        const id = newId(m, mats ? 'material' : 'section', v.id, map)
        cur = map.get(id)
        if (!cur) {
          const typeOf = (x: MaterialEntity | SectionEntity) => ('matType' in x ? x.matType : x.secType)
          const tpl = typeof v.type === 'string' ? [...map.values()].find((x) => typeOf(x).toLowerCase() === String(v.type).toLowerCase()) : e.template ? map.get(rowId(e.template)) : undefined
          if (!tpl) throw new Error(`A new ${mats ? 'material' : 'section'} copies an existing one of its type: give the type of one in the model.`)
          cur = { ...structuredClone(tpl), id, args: { ...tpl.args, [mats ? 'matTag' : 'secTag']: id } }
        }
      }
      if (!cur) throw new Error('This row no longer exists.')
      const view = tableView(m, table), row = view.rows.find((r) => r.key === `${mats ? 'm' : 's'}:${cur!.id}`) ?? (e.template ? view.rows.find((r) => r.key === e.template) : undefined)
      const fixed = new Set(row?.fixed ?? []), args = { ...cur.args }
      for (const [k, x] of Object.entries(v)) {
        if (['id', 'type', 'fibers'].includes(k)) continue
        if (fixed.has(k) || !view.columns.some((c) => c.id === k)) { if (x !== null) throw new Error(`${'matType' in cur ? cur.matType : cur.secType} has no ${k}.`); continue }
        if (x === null) delete args[k]; else args[k] = need(x, k)
      }
      const next = { ...cur, args }
      if (JSON.stringify(next) === JSON.stringify(map.get(cur.id))) return m
      return mats ? applyModelWrite(m, { kind: 'material', entity: next as MaterialEntity }) : applyModelWrite(m, { kind: 'section', entity: next as SectionEntity })
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Paste
// ---------------------------------------------------------------------------------------------------------------------------------

/** Tab-separated clipboard text (Excel, Sheets) as a grid; a trailing newline adds no row. */
export function parseClipboard(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
  return lines.map((l) => l.split('\t'))
}

/** Reads a cell's text for a column: base units through `parseNumber` (units, `4 ft`), tags from `1 2 3` / `1,2,3`. Undefined when it doesn't parse. */
export function parseCell(col: TableColumn, text: string, parseNumber: (qty: Category | null | undefined, text: string) => number | null): Cell | undefined {
  const t = text.trim()
  if (t === '') return null
  if (col.type === 'text') return t
  if (col.type === 'ids') { const ids = t.split(/[\s,;]+/).map(Number); return ids.every((n) => Number.isInteger(n) && n > 0) ? ids : undefined }
  const n = parseNumber(col.qty, t)
  if (n === null) return undefined
  return col.type === 'int' && !Number.isInteger(n) ? undefined : n
}

/**
 * The edits a pasted block makes, from the cell at (`row`, `col`) of the table as shown (`rows`, `columns`: sorted and filtered). A first
 * line that repeats the headers is skipped. Pasted from the id column, each line's id picks its row: an existing id updates that row, a new
 * or blank id adds one. Pasted elsewhere, lines fill the shown rows from `row` down and add rows past the end. New rows copy the row
 * pasted on (or the last shown). Read-only columns are skipped; cells that don't parse are errors and leave their line out.
 */
export function pasteEdits(view: Pick<TableView, 'idColumn'>, columns: TableColumn[], rows: TableRow[], grid: string[][], row: number, col: number,
  parseNumber: (qty: Category | null | undefined, text: string) => number | null): { edits: TableEdit[]; errors: string[] } {
  const cols = columns.slice(col)
  const headerLine = grid[0]?.every((t, k) => !t.trim() || t.trim().toLowerCase() === cols[k]?.header.toLowerCase())
  const lines = headerLine && grid.length > 1 ? grid.slice(1) : grid
  const byId = view.idColumn !== null && cols[0]?.id === view.idColumn
  const template = rows[Math.min(row, rows.length - 1)]?.key
  const edits: TableEdit[] = [], errors: string[] = []
  lines.forEach((line, k) => {
    const values: Record<string, Cell> = {}
    let bad = false
    line.forEach((text, c) => {
      const column = cols[c]
      if (!column || column.readOnly && column.id !== 'type') return
      const v = parseCell(column, text, parseNumber)
      if (v === undefined) { errors.push(`Line ${k + 1}, ${column.header}: "${text.trim()}" is not a valid value.`); bad = true } else values[column.id] = v
    })
    if (bad) return
    let key: string | null
    if (byId) {
      const id = values[view.idColumn!]
      key = typeof id === 'number' ? rows.find((r) => r.cells[view.idColumn!] === id)?.key ?? null : null
      if (key) delete values[view.idColumn!]
    } else key = rows[row + k]?.key ?? null
    if (key === null) { if (values.type === undefined) delete values.type; edits.push({ key, values, template }) }
    else { delete values.type; edits.push({ key, values }) }
  })
  return { edits, errors }
}
