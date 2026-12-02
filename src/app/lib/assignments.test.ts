import { describe, expect, it } from 'vitest'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { matFoundationTemplate } from './matTemplate'
import { assignmentsOf } from './assignments'
import { executeOp } from './ops/registry'
import { initProject } from './ops/project'
import type { OpContext } from './ops/types'

const t = matFoundationTemplate(), model = modelFromWrites(t.ndm, t.ndf, t.writes)
const kinds = (rows: ReturnType<typeof assignmentsOf>) => rows.map((r) => `${r.kind}:${r.label}`)
const ctx = (): OpContext => ({ project: { ...initProject({ ndm: 3, ndf: 6 }), model }, selection: { scene: { nodes: [], elements: [] }, entity: null, analysis: { index: null, insertAt: null }, previous: null }, view: { kind: '3d' } })

describe('assignments', () => {
  it('lists an area\'s loads and soil springs', () => {
    const rows = assignmentsOf(model, { kind: 'element', id: 1 })
    expect(kinds(rows)).toEqual(['load:Dead', 'soil:Soil springs'])
    expect(rows[1].parts).toContain('· compression only')
    expect(rows[1].remove).toEqual({ id: 'assign.soil', params: { elements: [1], kind: 'area', spring: null } })
  })

  it('lists a member\'s soil springs, auto mesh and local axes', () => {
    const strap = [...model.elements.values()].find((e) => e.args.autoMesh !== undefined)!
    expect(kinds(assignmentsOf(model, { kind: 'element', id: strap.id }))).toEqual(['soil:Soil springs', 'autoMesh:Auto mesh', 'axes:Local axes'])
  })

  it('lists a node\'s spring to ground and nodal loads, and nothing hidden for a plain node', () => {
    const corner = [...model.nodes.values()].find((n) => n.coords.join() === '0,0,0' && !model.fixes.has(n.id))!
    const rows = assignmentsOf(model, { kind: 'node', id: corner.id })
    expect(kinds(rows)).toEqual(['spring:Spring to ground'])
    expect(rows[0].remove?.id).toBe('edit.delete')
    const top = [...model.nodes.values()].find((n) => n.coords.join() === '3,3,4')!
    expect(kinds(assignmentsOf(model, { kind: 'node', id: top.id }))).toEqual(['load:Dead', 'load:Live', 'load:Overturning'])
  })

  it('removes a load from one element of several, or the whole load when it was the only one', () => {
    const dead = model.patterns.get(1)!, index = dead.children.findIndex((c) => Array.isArray(c.args.eleTags) && (c.args.eleTags as number[]).length > 1)
    const r = executeOp(ctx(), 'load.unassign', { pattern: 1, index, element: 1 })
    expect(r.project!.model!.patterns.get(1)!.children[index].args.eleTags).not.toContain(1)
    expect(r.project!.model!.patterns.get(1)!.children).toHaveLength(dead.children.length)
    const single = dead.children.findIndex((c) => c.kind === 'load')
    expect(executeOp(ctx(), 'load.unassign', { pattern: 1, index: single, node: Number(dead.children[single].args.nodeTag) }).project!.model!.patterns.get(1)!.children).toHaveLength(dead.children.length - 1)
  })
})
