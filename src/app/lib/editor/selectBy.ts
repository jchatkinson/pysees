import type { ElementEntity, Model } from '@/app/types/model'
import type { LevelEntity } from '@/app/types/levels'
import type { GridlineEntity } from '@/app/types/gridlines'
import { isStudWall } from '@/app/lib/studWalls'
import { deriveProperties, templateKey, templateOf } from './properties'
import { viewSlice, type ViewMode } from './viewSlice'
import { filterView, type ViewFilter } from './viewFilter'

/** Elements sharing `id`'s property (element type and args minus the member's transform; for a stud wall, its lumber framing). */
export function similarElements(model: Model, id: number): number[] {
  const e = model.elements.get(id)
  if (!e) return []
  if (isStudWall(e.eleType)) {
    const f = JSON.stringify(e.args.framing ?? null)
    return [...model.elements.values()].filter((o) => isStudWall(o.eleType) && JSON.stringify(o.args.framing ?? null) === f).map((o) => o.id)
  }
  const key = templateKey(templateOf(e))
  return deriveProperties(model).find((p) => p.key === key)?.elementIds ?? [id]
}

export const elementsOfType = (model: Model, eleType: string) => [...model.elements.values()].filter((e) => e.eleType === eleType).map((e) => e.id)

const tags = (args: Record<string, unknown>, re: RegExp) => Object.entries(args).filter(([k, v]) => re.test(k) && typeof v === 'number').map(([, v]) => v as number)

/** Every uniaxial or nD material an element uses: directly (`matTag`), through its section (fiber children too) or its beam integration's section. */
export function elementMaterials(model: Model, e: ElementEntity): Set<number> {
  const out = new Set<number>(tags(e.args, /^mat/i))
  const sections = new Set(tags(e.args, /^sec/i))
  for (const t of tags(e.args, /^(integrationTag|integration)$/i)) for (const s of tags(model.beamIntegrations.get(t)?.args ?? {}, /^sec/i)) sections.add(s)
  for (const s of sections) {
    const sec = model.sections.get(s)
    if (!sec) continue
    for (const m of tags(sec.args, /^mat/i)) out.add(m)
    for (const c of sec.children) for (const m of tags(c.args, /^mat/i)) out.add(m)
  }
  return out
}

export const elementsWithMaterial = (model: Model, matTag: number) => [...model.elements.values()].filter((e) => elementMaterials(model, e).has(matTag)).map((e) => e.id)

/** What a plan or elevation view shows (a story, ETABS style: tops in (level below, level]; a grid's slab), narrowed by the view filter. Null for
 * the unfiltered 3D view. */
export function elementsInView(model: Model, mode: ViewMode, levels: LevelEntity[], grids: GridlineEntity[], filter?: ViewFilter): { nodes: number[]; elements: number[] } | null {
  const ndm = model.config?.ndm === 3 ? 3 : 2
  const slice = viewSlice(mode, model.nodes, model.elements, levels, grids, ndm)
  const shown = (filter && filterView(filter, slice?.nodes ?? model.nodes, slice?.elements ?? model.elements, levels, ndm)) || slice
  return shown ? { nodes: [...shown.nodes.keys()], elements: [...shown.elements.keys()] } : null
}

/** Every node and element not in the selection. */
export function invertSelection(model: Model, nodes: number[], elements: number[]) {
  const n = new Set(nodes), e = new Set(elements)
  return { nodes: [...model.nodes.keys()].filter((id) => !n.has(id)), elements: [...model.elements.keys()].filter((id) => !e.has(id)) }
}
