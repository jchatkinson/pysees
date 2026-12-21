/** `units`: the consistent system every number in the model is in (fixed at init). Absent: a unitless model. */
export interface ModelConfig { ndm: 2 | 3; ndf: number; units?: import('@/app/lib/units/units').BaseUnits }

export interface NodeEntity { id: number; coords: number[] }
export interface MassEntity { nodeId: number; values: number[] }
/** `usage` (uniaxial only): a stress-strain law or a force-deformation spring; absent means stress-strain. It decides the units of the material's stress, strain and modulus args. */
export interface MaterialEntity { id: number; kind: 'uniaxial' | 'nD'; matType: string; args: Record<string, unknown>; usage?: import('@/app/lib/units/quantities').MaterialUsage }
export interface FiberSectionItem { kind: 'fiber' | 'patch' | 'layer'; subType: string; args: Record<string, unknown> }
/** Present when a Fiber section's children were last (re)generated from the Section Editor's parametric templates — lets the dialog reopen straight into the template form. Cleared once a user hand-edits a child. */
export interface SectionTemplateMeta { kind: import('@/app/lib/sections/types').SectionTemplateKind; params: Record<string, unknown> }
export interface StudBuildingParams { storeys: number; length: number; width: number; wallHeight: number; floorDepth: number; studSpacing: number; windowWidth: number; windowHead: number; noWindows: boolean; sheathing: 'o86' | 'linear'; diaphragm: 'rigid' | 'flexible'; steps: number; lateralShear: number; lateralDirection: 'x' | 'y'; lateralType: 'wind' | 'earthquake'; eccentricity: number; holdDownStiffness: number; anchorageSlack: number; crushCapacity: number; bandGa: number; bearingStiffness: number; combination: string; factors: number[]; deadFloor: number; liveFloor: number; deadRoof: number; snow: number }
export interface SectionEntity { id: number; secType: string; args: Record<string, unknown>; children: FiberSectionItem[]; template?: SectionTemplateMeta } // children only meaningful for 'Fiber'/'NDFiber' secType
export interface GeomTransfEntity { id: number; transfType: string; args: Record<string, unknown> }
export interface BeamIntegrationEntity { id: number; intType: string; args: Record<string, unknown> }
export interface ElementEntity { id: number; eleType: string; nodes: number[]; args: Record<string, unknown> }
export interface FixEntity { nodeId: number; dofs: number[] }
export interface MPConstraintEntity { id: number; kind: 'equalDOF' | 'equalDOF_Mixed' | 'rigidDiaphragm' | 'rigidLink'; args: Record<string, unknown> }
export interface RegionEntity { id: number; args: Record<string, unknown> }
export interface TimeSeriesEntity { id: number; tsType: string; args: Record<string, unknown> }
/** `floorLoad` is Carapace-only: an area load on a joist floor (`FloorAreaLoadArgs` in `lib/floors.ts`). */
/** `lineLoad` and `diaphragmLoad` (PySees-only, from an ETABS import) are resolved to nodal loads when the model runs (`args.nodal`): `lib/lineLoads.ts`, `lib/floorDiaphragms.ts`. */
export interface LoadAssignment { kind: 'load' | 'eleLoad' | 'sp' | 'floorLoad' | 'lineLoad' | 'diaphragmLoad'; args: Record<string, unknown> }
/** `name` is a UI-only alias for the OpenSees pattern tag (`id`); it never reaches the generated script except as a comment. */
export interface PatternEntity { id: number; name?: string; patternType: string; args: Record<string, unknown>; children: LoadAssignment[] }
/** Catch-all for model-domain OpenSeesPy functions without a dedicated typed map (frictionModel, block2D/3D, mesh, groundMotion, ...) */
export interface MiscEntity { id: number; fn: string; args: Record<string, unknown> }

/** Mass from loads (Define › Mass source): each listed Plain pattern's gravity loads × `factor`, over `g` (in model units), added at the
 * nodes as translational mass, in every direction or (`lateralOnly`) the horizontal ones. Applied to the analysis model, never stored. */
/** A kind of mass the model carries without a mass source: nodal masses, beam mass per length (`-mass`), truss mass per length (`-rho`), shell section density. */
export type MassKind = 'nodes' | 'beams' | 'trusses' | 'shells'
export const MASS_KINDS: MassKind[] = ['nodes', 'beams', 'trusses', 'shells']
/** Mass source: mass from load patterns (`patterns`, × factor / g), `lateralOnly` = no vertical translational mass from any source, `exclude` = kinds of mass left out. */
export interface MassSource { patterns: { id: number; factor: number }[]; g: number; lateralOnly: boolean; exclude?: MassKind[] }

export interface Model {
  config: ModelConfig | null
  massSource?: MassSource
  nodes: Map<number, NodeEntity>
  masses: Map<number, MassEntity>
  materials: Map<number, MaterialEntity>
  sections: Map<number, SectionEntity>
  geomTransfs: Map<number, GeomTransfEntity>
  beamIntegrations: Map<number, BeamIntegrationEntity>
  elements: Map<number, ElementEntity>
  fixes: Map<number, FixEntity>
  mpConstraints: Map<number, MPConstraintEntity>
  regions: Map<number, RegionEntity>
  timeSeries: Map<number, TimeSeriesEntity>
  patterns: Map<number, PatternEntity>
  misc: Map<number, MiscEntity>
  nextIds: Record<ModelEntityKind, number>
}

export type ModelEntityKind =
  | 'node' | 'material' | 'section' | 'geomTransf' | 'beamIntegration' | 'element'
  | 'mpConstraint' | 'region' | 'timeSeries' | 'pattern' | 'misc'

export function emptyModel(): Model {
  return {
    config: null,
    nodes: new Map(),
    masses: new Map(),
    materials: new Map(),
    sections: new Map(),
    geomTransfs: new Map(),
    beamIntegrations: new Map(),
    elements: new Map(),
    fixes: new Map(),
    mpConstraints: new Map(),
    regions: new Map(),
    timeSeries: new Map(),
    patterns: new Map(),
    misc: new Map(),
    nextIds: {
      node: 1, material: 1, section: 1, geomTransf: 1, beamIntegration: 1, element: 1,
      mpConstraint: 1, region: 1, timeSeries: 1, pattern: 1, misc: 1,
    },
  }
}

export interface ResultsState {
  files: { name: string; data: string }[]
}
