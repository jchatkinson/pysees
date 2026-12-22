import type { Model } from '@/app/types/model'
import { withAutoMesh, meshOwner, type MeshProblem } from '@/app/lib/autoMesh'
import { withSoilSprings } from '@/app/lib/soilSprings'
import { withMassSource } from '@/app/lib/massSource'
import { withDiaphragmMass } from '@/app/lib/diaphragmMass'
import { withDiaphragmLoads, withFloorDiaphragms } from '@/app/lib/floorDiaphragms'
import { withDiaphragmFloors, withFloorMass } from '@/app/lib/diaphragmFloors'
import { withLineLoads } from '@/app/lib/lineLoads'

/**
 * The analysis model the compiler, the exporter and the results view work on, made from the authored one each time and never stored:
 * area objects meshed into shells and members split where they meet them or by their auto mesh (`withAutoMesh`), then soil springs
 * at the mesh nodes (`withSoilSprings`), then the "diaphragm and mass only" floors' loads on their supports
 * (`withDiaphragmFloors`), then floor diaphragms over the floors' nodes (`withFloorDiaphragms`) and line loads as
 * nodal loads on the nodes along them (`withLineLoads`), then the mass source's masses from the loads, which by then sit on the shells
 * and member pieces (`withMassSource`), those floors' own mass (`withFloorMass`), then rigid diaphragms' in-plane mass moved to a retained node at their centre of mass
 * (`withDiaphragmMass`), and last the story loads on diaphragms at that node (`withDiaphragmLoads`).
 * Cached per model by each step.
 */
export function withAnalysisModel(model: Model): { model: Model; problems: MeshProblem[] } {
  const meshed = withAutoMesh(model), soil = withSoilSprings(meshed.model), plain = withDiaphragmFloors(model, soil.model)
  const floors = withFloorDiaphragms(model, plain.model, plain.held), lines = withLineLoads(floors.model)
  const mass = withMassSource(lines.model), diaphragms = withDiaphragmMass(withFloorMass(mass.model, plain.masses)), loads = withDiaphragmLoads(diaphragms.model)
  return { model: loads.model, problems: [...meshed.problems, ...soil.problems, ...plain.problems, ...floors.problems, ...lines.problems, ...mass.problems, ...diaphragms.problems, ...loads.problems] }
}

/** The authored object an element id of the analysis model stands for (picking a meshed shell, a member piece or a soil spring in the
 * results selects it). */
export function objectOf(model: Model, id: number): number {
  if (model.elements.has(id)) return id
  const e = withAnalysisModel(model).model.elements.get(id)
  return e ? meshOwner(e) : id
}
