import * as edit from './edit'
import * as draw from './draw'
import * as entity from './entity'
import * as layout from './layout'
import * as analysis from './analysis'
import * as report from './report'
import * as project from './project'
import { error, hasErrors, type Diagnostic, type OpContext, type OpDef, type OpResult } from './types'

/** Every operation, by id. `runOp(id, params)` is typed from this table. */
export const OPS = {
  'edit.move': edit.editMove, 'edit.copy': edit.editCopy, 'edit.mirror': edit.editMirror, 'edit.divide': edit.editDivide, 'edit.mesh': edit.editMesh, 'edit.toArea': edit.editToArea, 'edit.explode': edit.editExplode,
  'edit.merge': edit.editMerge, 'edit.delete': edit.editDelete,
  'assign.nodalLoad': edit.assignNodalLoad, 'assign.memberLoad': edit.assignMemberLoad, 'assign.support': edit.assignSupport, 'support.remove': edit.removeSupport,
  'assign.property': edit.assignProperty, 'assign.frameMesh': edit.assignFrameMesh, 'assign.soil': edit.assignSoil, 'assign.releases': edit.assignReleases, 'assign.offsets': edit.assignOffsets, 'assign.localAxes': edit.assignLocalAxes, 'load.unassign': edit.loadUnassign, 'assign.nodeSpring': edit.assignNodeSpring, 'diaphragm.rigid': edit.diaphragmRigid, 'diaphragm.flexible': edit.diaphragmFlexible, 'diaphragm.remove': edit.diaphragmRemove,
  'draw.member': draw.drawMember, 'draw.shell': draw.drawShell, 'draw.studWall': draw.drawWall, 'draw.floor': draw.drawFloor, 'draw.area': draw.drawArea,
  'area.update': draw.areaUpdate, 'area.opening': draw.areaOpening, 'area.clearOpenings': draw.areaClearOpenings,
  'wall.update': draw.wallUpdate, 'floor.update': draw.floorUpdate,
  'entity.write': entity.entityWrite, 'entity.delete': entity.entityDelete, 'entity.removeChild': entity.entityRemoveChild, 'units.assign': entity.unitsAssign, 'table.edit': entity.tableEdit, 'massSource.set': entity.massSourceSet,
  'grid.set': layout.gridSet, 'grid.add': layout.gridAdd, 'grid.update': layout.gridUpdate, 'grid.remove': layout.gridRemove,
  'level.set': layout.levelSet, 'level.add': layout.levelAdd, 'level.update': layout.levelUpdate, 'level.remove': layout.levelRemove, 'level.move': layout.levelMove,
  'underlay.add': layout.underlayAdd, 'underlay.update': layout.underlayUpdate, 'underlay.remove': layout.underlayRemove,
  'analysis.push': analysis.analysisPush, 'analysis.set': analysis.analysisSet, 'analysis.insert': analysis.analysisInsert, 'analysis.update': analysis.analysisUpdate, 'analysis.toggle': analysis.analysisToggle, 'analysis.toggleAll': analysis.analysisToggleAll,
  'analysis.move': analysis.analysisMove, 'analysis.delete': analysis.analysisDelete, 'analysis.undo': analysis.analysisUndo, 'analysis.redo': analysis.analysisRedo,
  'combos.set': report.combosSet, 'sectionCuts.set': report.sectionCutsSet, 'plots.save': report.plotSave, 'plots.update': report.plotUpdate, 'plots.rename': report.plotRename, 'plots.delete': report.plotDelete,
  'project.new': project.projectNew, 'project.init': project.projectInit, 'project.open': project.projectOpen, 'template.apply': project.templateApply,
  'project.save': project.projectSave, 'project.export': project.projectExport,
} as const

export type OpRegistry = typeof OPS
export type OpId = keyof OpRegistry
export type ParamsOf<K extends OpId> = Parameters<OpRegistry[K]['apply']>[1]
export type OutputOf<K extends OpId> = ReturnType<OpRegistry[K]['apply']> extends OpResult<infer O> ? O : never
export type AnyOp = OpDef<unknown, unknown>

export const opDef = (id: OpId): AnyOp => OPS[id] as unknown as AnyOp
export const isOpId = (id: string): id is OpId => id in OPS

/** Whether an operation can run now: `true`, or why not. */
export function opEnabled(ctx: OpContext, id: OpId): true | string { return opDef(id).enabled?.(ctx) ?? true }

/** The parameters an operation would run with from the context alone (no form), if it can. */
export function opDefaults<K extends OpId>(ctx: OpContext, id: K): ParamsOf<K> | undefined { return opDef(id).defaults?.(ctx) as ParamsOf<K> | undefined }

/**
 * Pure: check, validate and apply an operation. Without `params` it runs on its `defaults` (if `enabled`). A result with an error diagnostic
 * carries no state, so the caller applies nothing.
 */
export function executeOp<K extends OpId>(ctx: OpContext, id: K, params?: ParamsOf<K>): OpResult<OutputOf<K>> {
  const def = opDef(id)
  // `enabled` gates running from the context (a command or hotkey); explicit parameters are checked by `validate`.
  const ok = params === undefined ? def.enabled?.(ctx) ?? true : true
  if (ok !== true) return { diagnostics: [error(ok)] }
  const p = params ?? def.defaults?.(ctx)
  if (p === undefined) return { diagnostics: [error(`${def.label} needs input.`)] }
  const checked: Diagnostic[] = def.validate?.(ctx, p) ?? []
  if (hasErrors(checked)) return { diagnostics: checked }
  const r = def.apply(ctx, p) as OpResult<OutputOf<K>>
  if (hasErrors(r.diagnostics)) return { diagnostics: r.diagnostics }
  return checked.length ? { ...r, diagnostics: [...checked, ...(r.diagnostics ?? [])] } : r
}
