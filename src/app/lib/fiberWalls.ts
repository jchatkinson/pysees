import type { ElementEntity, Model } from '@/app/types/model'

/**
 * Perform-3D style shear-wall panels (`FiberWall`, Carapace-only; Carapace `core::FiberWall`, PySees `docs/perform3d-import-plan.md` §4): four
 * nodes in ring order (`I J L K` in Perform's naming: `I`, `J` the bottom edge, `L` above `J`, `K` above `I`), a Fiber section whose
 * fibers lie across the panel (y from the panel centre toward the second node, z 0), `Gt` (shear modulus × shear thickness), `Et`
 * (horizontal modulus × transverse thickness) and the out-of-plane plate (`tb`, `Eoop`, `tt`, `nu`). `pDelta` adds its leaning-column
 * geometric stiffness.
 */
export const isFiberWall = (eleType: string) => eleType === 'FiberWall'

/** Carapace's node order (Perform's `I J K L`) from the element's ring order. */
export const performOrder = (e: ElementEntity): [number, number, number, number] => [e.nodes[0], e.nodes[1], e.nodes[3], e.nodes[2]]

/** Section tags the walls use: their fibers are placed from the panel centre, never recentred on the section's centroid. */
export const wallSectionTags = (model: Model) => new Set([...model.elements.values()].filter((e) => isFiberWall(e.eleType)).map((e) => Number(e.args.secTag)))
