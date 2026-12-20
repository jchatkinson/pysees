import type { Model } from '@/app/types/model'
import { validViewMode } from '@/app/lib/editor/viewCamera'
import { elementsInView, elementsOfType, elementsWithMaterial, invertSelection, similarElements } from '@/app/lib/editor/selectBy'
import { deriveProperties } from '@/app/lib/editor/properties'
import type { OpContext, SceneSelection } from './types'

const ndmOf = (m: Model): 2 | 3 => (m.config?.ndm === 2 ? 2 : 3)
const only = (elements: number[]): SceneSelection => ({ nodes: [], elements })

/**
 * Selection queries: pure reads of the project that return a scene selection. They change nothing and are not undoable; the store
 * applies the result with its selection rules (`setSceneSelection`).
 */
export const selectQuery = {
  all: ({ project: { model } }: OpContext): SceneSelection => ({ nodes: [...model.nodes.keys()], elements: [...model.elements.keys()] }),
  invert: ({ project: { model }, selection: { scene } }: OpContext): SceneSelection => invertSelection(model, scene.nodes, scene.elements),
  /** The selection before the last change, without objects deleted since. */
  previous: ({ project: { model }, selection: { previous } }: OpContext): SceneSelection | null =>
    previous && { nodes: previous.nodes.filter((id) => model.nodes.has(id)), elements: previous.elements.filter((id) => model.elements.has(id)) },
  /** Everything in the current plan (its story) or elevation; null in the 3D view. */
  inView: ({ project: { model, layout }, view, viewFilter }: OpContext): SceneSelection | null =>
    elementsInView(model, validViewMode(view, layout.levels, layout.gridlines, ndmOf(model)), layout.levels, layout.gridlines, viewFilter),
  similar: ({ project: { model } }: OpContext, elementId: number): SceneSelection => only(similarElements(model, elementId)),
  ofType: ({ project: { model } }: OpContext, eleType: string): SceneSelection => only(elementsOfType(model, eleType)),
  withMaterial: ({ project: { model } }: OpContext, materialId: number): SceneSelection => only(elementsWithMaterial(model, materialId)),
  /** Elements with a derived property (`deriveProperties` key). */
  withProperty: ({ project: { model } }: OpContext, key: string): SceneSelection => only(deriveProperties(model).find((p) => p.key === key)?.elementIds ?? []),
  /** Everything on plan level `level` (what its plan shows). */
  onStory: ({ project: { model, layout } }: OpContext, level: number): SceneSelection | null => elementsInView(model, { kind: 'plan', level }, layout.levels, layout.gridlines),
}
