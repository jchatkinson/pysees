import type { Model } from '@/app/types/model'
import { withAutoMesh, meshOwner, type MeshProblem } from '@/app/lib/autoMesh'
import { withSoilSprings } from '@/app/lib/soilSprings'

/**
 * The analysis model the compiler, the exporter and the results view work on, made from the authored one each time and never stored:
 * area objects meshed into shells and members split where they meet them or by their auto mesh (`withAutoMesh`), then soil springs
 * at the mesh nodes (`withSoilSprings`). Cached per model by both steps.
 */
export function withAnalysisModel(model: Model): { model: Model; problems: MeshProblem[] } {
  const meshed = withAutoMesh(model), soil = withSoilSprings(meshed.model)
  return { model: soil.model, problems: [...meshed.problems, ...soil.problems] }
}

/** The authored object an element id of the analysis model stands for (picking a meshed shell, a member piece or a soil spring in the
 * results selects it). */
export function objectOf(model: Model, id: number): number {
  if (model.elements.has(id)) return id
  const e = withAnalysisModel(model).model.elements.get(id)
  return e ? meshOwner(e) : id
}
