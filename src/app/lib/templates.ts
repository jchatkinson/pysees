import los000Text from '@/app/assets/groundMotions/LOS000.AT2?raw'
import los270Text from '@/app/assets/groundMotions/LOS270.AT2?raw'
import { parseGroundMotion } from '@/app/lib/groundMotion'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { ModelWrite } from '@/app/lib/modelWrite'
import type { LoadAssignment } from '@/app/types/model'
import type { GridlineEntity } from '@/app/types/gridlines'
import type { LevelEntity } from '@/app/types/levels'
import { alphaLabel, evenlySpacedGridlines } from '@/app/lib/gridlines'
import { globalOrient } from '@/app/lib/orient'

export interface TemplateResult {
  ndm: 2 | 3
  ndf: number
  writes: ModelWrite[]
  analysisCommands: AnalysisCommand[]
  /** Optional UI-only reference grids the template suggests (no OpenSeesPy equivalent). */
  gridlines?: GridlineEntity[]
  /** Optional UI-only story levels the template suggests (no OpenSeesPy equivalent). */
  levels?: LevelEntity[]
}

// Bundled copies of public/LOS000.AT2 and LOS270.AT2 keep templates synchronous and self-contained.
export const FRAME_GROUND_MOTION = parseGroundMotion(los000Text)
const FRAME_GROUND_MOTION_Y = parseGroundMotion(los270Text)
const PUSHOVER_STEPS = 100

// Frame gravity loads: psf area loads over a 6 m tributary (out-of-plane bay) width, in SI (N/m).
const PSF_TO_PA = 47.8803
const TRIBUTARY_WIDTH = 6
const DEAD_PSF = 25
const LIVE_PSF = 40
const GRAVITY = 9.81

/** Translational (x, y) nodal mass in kg; no rotational mass, which eigen analysis condenses. */
const nodalMass = (nodeId: number, kg: number): ModelWrite => ({ kind: 'mass', entity: { nodeId, values: [Math.round(kg), Math.round(kg), 0] } })

/** Eigen analysis of the undeformed model, run before any load is applied. Asks for at most 3 modes, and at most half the `massDofs`
 * that carry mass: OpenSees' ARPACK solver fails on a tiny, mass-deficient problem when asked for more. */
const eigenAnalysis = (massDofs: number): AnalysisCommand => ({ type: 'ANALYSIS_BLOCK', blockId: 'run-eigen-analysis', params: { modes: Math.max(1, Math.min(3, Math.floor(massDofs / 2))) } })

/** A one-pattern Plain/Linear static load, registered before a "Whole Model Recorder" +
 * "Run Gravity Analysis" block pair — the minimum a template needs to be immediately
 * runnable (script export or Carapace) with recorded output, not just a bare geometry.
 * With `pushoverTo` (a displacement of the loaded node along DOF 1) the load only sets the
 * direction and the stage is a displacement-controlled pushover to that displacement instead —
 * needed to follow a nonlinear member past yield, which load control cannot. */
function staticLoadAnalysis(
  loadNode: number,
  loadValues: number[],
  steps = 10,
  pushoverTo?: number,
  beforeAnalysis: AnalysisCommand[] = [],
): { writes: ModelWrite[]; analysisCommands: AnalysisCommand[] } {
  const patternId = 1
  const tsId = 1
  return {
    writes: [
      { kind: 'timeSeries', entity: { id: tsId, tsType: 'Linear', args: { type: 'Linear', tag: tsId, factor: 1 } } },
      { kind: 'pattern', entity: { id: patternId, patternType: 'Plain', args: { type: 'Plain', patternTag: patternId, tsTag: tsId, fact: 1 }, children: [] } },
      { kind: 'patternChild', patternId, child: { kind: 'load', args: { nodeTag: loadNode, values: loadValues } } },
    ],
    analysisCommands: [
      { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
      ...beforeAnalysis,
      pushoverTo === undefined
        ? { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [patternId], steps } }
        : { type: 'ANALYSIS_BLOCK', blockId: 'run-pushover-analysis', params: { patterns: [patternId], nodeTag: loadNode, dof: 1, increment: pushoverTo / PUSHOVER_STEPS, steps: PUSHOVER_STEPS } },
    ],
  }
}

// ---------------------------------------------------------------------------
// Moment-Curvature
// 2D zerolength element with a fiber section:
//   300×500mm cross-section, 4 Ø20mm corner bars, Concrete01 + Steel01
// ---------------------------------------------------------------------------
export function momentCurvatureTemplate(): TemplateResult {
  const BAR_AREA = Math.PI * 0.01 * 0.01 // Ø20mm → 3.14e-4 m²
  const AXIAL_LOAD = -800e3 // N, compression — ~18% of gross axial capacity for this section
  const writes: ModelWrite[] = [
    { kind: 'node', entity: { id: 1, coords: [0, 0] } },
    { kind: 'node', entity: { id: 2, coords: [0, 0] } },
    { kind: 'fix', entity: { nodeId: 1, dofs: [1, 2, 3] } },
    { kind: 'fix', entity: { nodeId: 2, dofs: [2] } }, // restrain shear DOF — the section has no shear stiffness
    { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Steel01', args: { matTag: 1, matType: 'Steel01', fy: 400e6, e0: 200e9, b: 0.01 } } },
    { kind: 'material', entity: { id: 2, kind: 'uniaxial', matType: 'Concrete01', args: { matTag: 2, matType: 'Concrete01', fpc: -30e6, epsc0: -0.002, fpcu: -6e6, epsU: -0.006 } } },
    { kind: 'section', entity: { id: 1, secType: 'Fiber', args: { secTag: 1, type: 'Fiber' }, children: [
      { kind: 'patch', subType: 'rect', args: { matTag: 2, numSubdivY: 8, numSubdivZ: 8, y1: -0.25, z1: -0.15, y2: 0.25, z2: 0.15 } },
      { kind: 'fiber', subType: 'fiber', args: { yloc: -0.21, zloc: -0.11, A: BAR_AREA, matTag: 1 } },
      { kind: 'fiber', subType: 'fiber', args: { yloc: -0.21, zloc: 0.11, A: BAR_AREA, matTag: 1 } },
      { kind: 'fiber', subType: 'fiber', args: { yloc: 0.21, zloc: -0.11, A: BAR_AREA, matTag: 1 } },
      { kind: 'fiber', subType: 'fiber', args: { yloc: 0.21, zloc: 0.11, A: BAR_AREA, matTag: 1 } },
    ] } },
    { kind: 'element', entity: { id: 1, eleType: 'zeroLengthSection', nodes: [1, 2], args: { secTag: 1, orient: globalOrient(2) } } },
  ]

  writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    { kind: 'pattern', entity: { id: 1, name: 'Gravity', patternType: 'Plain', args: { type: 'Plain', patternTag: 1, tsTag: 1, fact: 1 }, children: [] } },
    { kind: 'patternChild', patternId: 1, child: { kind: 'load', args: { nodeTag: 2, values: [AXIAL_LOAD, 0, 0] } } },
    // A second, deliberately separate pattern carrying a *unit* moment at the same DOF the
    // pushover stage sweeps: `DisplacementControl` picks each step's load factor from the
    // tangent's response to this pattern's reference load (core's "unit-load technique"), which
    // is exactly zero if no pattern applies anything at that DOF — and pattern 1 can't stand in
    // for it, since gravity's own stage freezes pattern 1 (holds the axial load constant) before
    // the pushover stage runs, and a frozen pattern stops contributing sensitivity entirely. Its
    // magnitude is arbitrary (only its *direction* matters to the unit-load technique) — 1 is the
    // usual OpenSeesPy moment-curvature convention.
    { kind: 'timeSeries', entity: { id: 2, tsType: 'Linear', args: { type: 'Linear', tag: 2, factor: 1 } } },
    { kind: 'pattern', entity: { id: 2, name: 'Pushover', patternType: 'Plain', args: { type: 'Plain', patternTag: 2, tsTag: 2, fact: 1 }, children: [] } },
    { kind: 'patternChild', patternId: 2, child: { kind: 'load', args: { nodeTag: 2, values: [0, 0, 1] } } },
  )

  // Standard two-stage moment-curvature protocol: hold axial load constant, then sweep
  // curvature via rotation (DOF 3) displacement control at the free node. `patterns: [1]`
  // freezes only the axial pattern — the unit-moment pattern (2) must stay live into the
  // pushover stage (see the comment on it above).
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 10 } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-pushover-analysis', params: { patterns: [2], nodeTag: 2, dof: 3, increment: 1e-4, steps: 200 } },
  ]

  return { ndm: 2, ndf: 3, writes, analysisCommands }
}

/** Reinforced-concrete member section for the `dispBeamColumn` option: 400×400 mm, 8 Ø20 bars with
 * 40 mm cover, unconfined Concrete01 (f'c 30 MPa) + Steel01 (Fy 400 MPa). SI units (N, m). */
const RC_SECTION = { b: 0.4, h: 0.4, barArea: Math.PI * 0.01 * 0.01, barOffset: 0.15 }

/** The member `eleType`/`args` a template builds its elements from. `elasticBeamColumn` takes the
 * elastic `A`/`E`/`Iz`; `dispBeamColumn` registers the RC fiber section above (Steel01 as material 1,
 * Concrete01 as material 2) plus a `Legendre` `beamIntegration` referencing it, and runs through
 * Carapace's nonlinear `DispBeamColumn`. One section/integration per template call, not one per
 * element, since every member shares the same cross-section. */
function beamMemberArgs(
  writes: ModelWrite[],
  eleType: 'elasticBeamColumn' | 'dispBeamColumn',
  section: { A: number; E: number; Iz: number },
  ids: { transfTag: number; sectionId: number; integrationId: number },
): { eleType: string; args: Record<string, unknown> } {
  if (eleType === 'elasticBeamColumn') {
    return { eleType: 'ElasticBeamColumn', args: { A: section.A, E: section.E, Iz: section.Iz, transfTag: ids.transfTag } }
  }
  const { b, h, barArea, barOffset } = RC_SECTION
  const bars = [-barOffset, 0, barOffset].flatMap((y) => [-barOffset, 0, barOffset].filter((z) => y !== 0 || z !== 0).map((z) => ({ y, z })))
  writes.push(
    { kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Steel01', args: { matTag: 1, matType: 'Steel01', fy: 400e6, e0: 200e9, b: 0.01 } } },
    { kind: 'material', entity: { id: 2, kind: 'uniaxial', matType: 'Concrete01', args: { matTag: 2, matType: 'Concrete01', fpc: -30e6, epsc0: -0.002, fpcu: -6e6, epsU: -0.006 } } },
    { kind: 'section', entity: { id: ids.sectionId, secType: 'Fiber', args: { secTag: ids.sectionId, type: 'Fiber' }, children: [
      { kind: 'patch', subType: 'rect', args: { matTag: 2, numSubdivY: 8, numSubdivZ: 8, y1: -h / 2, z1: -b / 2, y2: h / 2, z2: b / 2 } },
      ...bars.map(({ y, z }) => ({ kind: 'fiber' as const, subType: 'fiber', args: { yloc: y, zloc: z, A: barArea, matTag: 1 } })),
    ] } },
    { kind: 'beamIntegration', entity: { id: ids.integrationId, intType: 'Legendre', args: { type: 'Legendre', tag: ids.integrationId, secTag: ids.sectionId, n: 4 } } },
  )
  return { eleType: 'DispBeamColumn', args: { transfTag: ids.transfTag, integrationTag: ids.integrationId } }
}

// ---------------------------------------------------------------------------
// Cantilever Column
// 2D, n elements stacked in y direction, fixed base at y=0
// ---------------------------------------------------------------------------
export interface CantileverParams {
  n: number
  h: number
  eleType: 'elasticBeamColumn' | 'dispBeamColumn'
}

const CANTILEVER_MASS = 1000

export function cantileverTemplate({ n, h, eleType }: CantileverParams): TemplateResult {
  const writes: ModelWrite[] = []
  const dy = h / n

  for (let i = 0; i <= n; i++) {
    writes.push({ kind: 'node', entity: { id: i + 1, coords: [0, i * dy] } })
  }
  writes.push({ kind: 'fix', entity: { nodeId: 1, dofs: [1, 2, 3] } })
  // 1000 kg in total, lumped to the free nodes by tributary length (the tip takes half a segment's share).
  for (let i = 1; i <= n; i++) writes.push(nodalMass(i + 1, (i === n ? 0.5 : 1) * CANTILEVER_MASS / n))
  writes.push({ kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } })
  if (eleType === 'elasticBeamColumn') writes.push({ kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { matTag: 1, matType: 'Elastic', e: 200e9 } } })

  const member = beamMemberArgs(writes, eleType, { A: 0.01, E: 200e9, Iz: 1e-4 }, { transfTag: 1, sectionId: 1, integrationId: 1 })
  for (let i = 0; i < n; i++) {
    writes.push({
      kind: 'element',
      entity: { id: i + 1, eleType: member.eleType, nodes: [i + 1, i + 2], args: member.args },
    })
  }

  // Lateral point load at the tip. The RC member is pushed to 4% drift (yield is around 1.3%) so the
  // response actually shows cracking, yielding and hardening; the elastic one just takes the load.
  const tipNode = n + 1
  const analysis = staticLoadAnalysis(tipNode, [10e3, 0, 0], 10, eleType === 'dispBeamColumn' ? 0.04 * h : undefined, [eigenAnalysis(2 * n)])

  return { ndm: 2, ndf: 3, writes: [...writes, ...analysis.writes], analysisCommands: analysis.analysisCommands }
}

// ---------------------------------------------------------------------------
// 2D Frame
// ndm=2, stories × bays grid, columns + beams, fixed or pinned base
// Node numbering: id = j*(bays+1) + i + 1, coords = [i*bayW, j*storyH]
//   i = bay column index (0..bays), j = story index (0..stories)
// ---------------------------------------------------------------------------
export interface FrameParams {
  stories: number
  storyH: number
  bays: number
  bayW: number
  eleType: 'elasticBeamColumn' | 'dispBeamColumn'
  base: 'fixed' | 'pinned'
}

export function frameTemplate({ stories, storyH, bays, bayW, eleType, base }: FrameParams): TemplateResult {
  const writes: ModelWrite[] = []
  const nodeId = (i: number, j: number) => j * (bays + 1) + i + 1

  for (let j = 0; j <= stories; j++) {
    for (let i = 0; i <= bays; i++) {
      writes.push({ kind: 'node', entity: { id: nodeId(i, j), coords: [i * bayW, j * storyH] } })
    }
  }

  const fixDofs = base === 'fixed' ? [1, 2, 3] : [1, 2]
  for (let i = 0; i <= bays; i++) {
    writes.push({ kind: 'fix', entity: { nodeId: nodeId(i, 0), dofs: fixDofs } })
  }

  // Seismic mass = the dead load on each floor's beams / g, lumped to the floor nodes by tributary beam length
  // (end nodes take half a bay).
  const massPerMeter = (DEAD_PSF * PSF_TO_PA * TRIBUTARY_WIDTH) / GRAVITY
  for (let j = 1; j <= stories; j++) {
    for (let i = 0; i <= bays; i++) writes.push(nodalMass(nodeId(i, j), massPerMeter * bayW * (i === 0 || i === bays ? 0.5 : 1)))
  }

  writes.push({ kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1 } } })
  if (eleType === 'elasticBeamColumn') writes.push({ kind: 'material', entity: { id: 1, kind: 'uniaxial', matType: 'Elastic', args: { matTag: 1, matType: 'Elastic', e: 200e9 } } })
  const member = beamMemberArgs(writes, eleType, { A: 0.01, E: 200e9, Iz: 1e-4 }, { transfTag: 1, sectionId: 1, integrationId: 1 })
  let eleId = 1

  for (let i = 0; i <= bays; i++) {
    for (let j = 0; j < stories; j++) {
      writes.push({ kind: 'element', entity: { id: eleId++, eleType: member.eleType, nodes: [nodeId(i, j), nodeId(i, j + 1)], args: member.args } })
    }
  }
  for (let j = 1; j <= stories; j++) {
    for (let i = 0; i < bays; i++) {
      writes.push({ kind: 'element', entity: { id: eleId++, eleType: member.eleType, nodes: [nodeId(i, j), nodeId(i + 1, j)], args: member.args } })
    }
  }

  // Reference grids: one numbered column line per bay (plan position only — a 2D
  // model has no depth, so a grid is just an X value; its vertical extent is
  // derived from the levels below, not stored on the grid itself).
  const gridlines = evenlySpacedGridlines({
    axis: 0,
    offset: 0,
    spacing: bayW,
    count: bays + 1,
    spanStart: [0],
    spanEnd: [0],
    labelStyle: 'numeric',
    labelPrefix: '',
    startIndex: 1,
  }, 1)

  // Reference levels: ground (height 0) plus one lettered level per story.
  const levels: LevelEntity[] = [{ id: 1, label: 'A', height: 0 }]
  for (let j = 1; j <= stories; j++) {
    levels.push({ id: j + 1, label: alphaLabel(j), height: storyH })
  }

  // Gravity and pushover retain their existing patterns. Run the bundled earthquake after
  // gravity, then reset and re-establish gravity so pushover is an independent case.
  const beamTags = Array.from({ length: bays * stories }, (_, k) => (bays + 1) * stories + k + 1)
  const roofNode = nodeId(bays, stories)
  // Inverted-triangle push: every node on story level j takes j kN in +X (1 kN at the first floor up to `stories` kN at the roof).
  const pushLoads: LoadAssignment[] = []
  for (let j = 1; j <= stories; j++) for (let i = 0; i <= bays; i++) pushLoads.push({ kind: 'load', args: { nodeTag: nodeId(i, j), values: [1e3 * j, 0, 0] } })
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite =>
    ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  const areaLoad = (psf: number): LoadAssignment[] => [{ kind: 'eleLoad', args: { eleTags: beamTags, wx: 0, wy: -psf * PSF_TO_PA * TRIBUTARY_WIDTH, wz: 0 } }]
  const loadWrites: ModelWrite[] = [
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead Load', areaLoad(DEAD_PSF)),
    pattern(2, 'Live Load', areaLoad(LIVE_PSF)),
    pattern(3, 'Push', pushLoads),
    { kind: 'timeSeries', entity: { id: 2, tsType: 'Path', args: { type: 'Path', tag: 2, dt: FRAME_GROUND_MOTION.dt, values: [...FRAME_GROUND_MOTION.values], factor: 9.80665, '-prependZero': true } } },
    { kind: 'pattern', entity: { id: 4, name: 'LOS000 · X ground motion (0.1×)', patternType: 'UniformExcitation', args: { type: 'UniformExcitation', patternTag: 4, dir: 1, accelSeriesTag: 2, fact: 0.1 }, children: [] } },
  ]
  const driftRatio = eleType === 'dispBeamColumn' ? 0.03 : 0.01
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out', dynamic: 'Yes' } },
    eigenAnalysis(2 * stories * (bays + 1)),
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1, 2], steps: 10, holdLoads: 'Yes' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'wipe-analysis', params: {} },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-earthquake-analysis', params: { patterns: [4], dt: FRAME_GROUND_MOTION.dt, nSteps: FRAME_GROUND_MOTION.values.length, dampingMode: 'Modal periods', modalPeriod1: 'T1', modalPeriod2: 'T3', dampingPercent: 5, algorithm: 'Newton', tol: 1e-6, maxIter: 50 } },
    { type: 'ANALYSIS_BLOCK', blockId: 'reset-model', params: {} },
    { type: 'ANALYSIS_BLOCK', blockId: 'wipe-analysis', params: {} },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1, 2], steps: 1, holdLoads: 'Yes' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-pushover-analysis', params: { patterns: [3], nodeTag: roofNode, dof: 1, increment: driftRatio * stories * storyH / PUSHOVER_STEPS, steps: PUSHOVER_STEPS } },
  ]

  return { ndm: 2, ndf: 3, writes: [...writes, ...loadWrites], analysisCommands, gridlines, levels }
}

// ---------------------------------------------------------------------------
// 3D Frame
// ndm=3, ndf=6, elastic stories × baysX × baysY grid, fixed base. Z is up; plan is X–Y.
// Node numbering: id = (j*(baysY+1) + k)*(baysX+1) + i + 1, coords = [i*bayX, k*bayY, j*storyH]
//   i = X grid index, k = Y grid index, j = story index (0..stories)
// ---------------------------------------------------------------------------
export interface Frame3dParams {
  stories: number
  storyH: number
  baysX: number
  bayX: number
  baysY: number
  bayY: number
}

// 400×400 mm concrete members, E 30 GPa, G 12.5 GPa; uniform beam dead load of 20 kN/m.
const FRAME3D_SECTION = { A: 0.16, E: 30e9, G: 12.5e9, J: 3.6e-3, Iy: 2.13e-3, Iz: 2.13e-3 }
const FRAME3D_BEAM_LOAD = 20e3

export function frame3dTemplate({ stories, storyH, baysX, bayX, baysY, bayY }: Frame3dParams): TemplateResult {
  const writes: ModelWrite[] = []
  const nodeId = (i: number, j: number, k: number) => (j * (baysY + 1) + k) * (baysX + 1) + i + 1

  for (let j = 0; j <= stories; j++) for (let k = 0; k <= baysY; k++) for (let i = 0; i <= baysX; i++) {
    writes.push({ kind: 'node', entity: { id: nodeId(i, j, k), coords: [i * bayX, k * bayY, j * storyH] } })
  }
  for (let k = 0; k <= baysY; k++) for (let i = 0; i <= baysX; i++) writes.push({ kind: 'fix', entity: { nodeId: nodeId(i, 0, k), dofs: [1, 2, 3, 4, 5, 6] } })

  // Columns run along Z, beams along X or Y. `vecxz` lies in the local x–z plane, so columns take X and
  // plan beams take Z; for the latter local z is then global Z, which makes a downward load a negative `wz`.
  writes.push(
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [1, 0, 0] } } },
    { kind: 'geomTransf', entity: { id: 2, transfType: 'Linear', args: { type: 'Linear', transfTag: 2, vecxz: [0, 0, 1] } } },
  )
  const member = (transfTag: number) => ({ ...FRAME3D_SECTION, transfTag })
  let eleId = 1
  for (let k = 0; k <= baysY; k++) for (let i = 0; i <= baysX; i++) for (let j = 0; j < stories; j++) {
    writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ElasticBeamColumn', nodes: [nodeId(i, j, k), nodeId(i, j + 1, k)], args: member(1) } })
  }
  const beamTags: number[] = []
  const mass = new Map<number, number>()
  const addBeam = (a: number, b: number, length: number) => {
    beamTags.push(eleId)
    writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ElasticBeamColumn', nodes: [a, b], args: member(2) } })
    for (const n of [a, b]) mass.set(n, (mass.get(n) ?? 0) + (FRAME3D_BEAM_LOAD * length / GRAVITY) / 2) // half of each beam's mass to each end
  }
  for (let j = 1; j <= stories; j++) for (let k = 0; k <= baysY; k++) for (let i = 0; i < baysX; i++) addBeam(nodeId(i, j, k), nodeId(i + 1, j, k), bayX)
  for (let j = 1; j <= stories; j++) for (let i = 0; i <= baysX; i++) for (let k = 0; k < baysY; k++) addBeam(nodeId(i, j, k), nodeId(i, j, k + 1), bayY)
  for (const [nodeIdTag, kg] of [...mass].sort((a, b) => a[0] - b[0])) writes.push({ kind: 'mass', entity: { nodeId: nodeIdTag, values: [Math.round(kg), Math.round(kg), Math.round(kg), 0, 0, 0] } })

  // Dead load on every beam, then a +X push on each floor node proportional to its level, applied to the roof corner.
  const pushLoads: LoadAssignment[] = []
  for (let j = 1; j <= stories; j++) for (let k = 0; k <= baysY; k++) for (let i = 0; i <= baysX; i++) pushLoads.push({ kind: 'load', args: { nodeTag: nodeId(i, j, k), values: [1e3 * j, 0, 0, 0, 0, 0] } })
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite =>
    ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  const loadWrites: ModelWrite[] = [
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead Load', [{ kind: 'eleLoad', args: { eleTags: beamTags, wx: 0, wy: 0, wz: -FRAME3D_BEAM_LOAD } }]),
    pattern(2, 'Push', pushLoads),
    { kind: 'timeSeries', entity: { id: 2, tsType: 'Path', args: { type: 'Path', tag: 2, dt: FRAME_GROUND_MOTION.dt, values: [...FRAME_GROUND_MOTION.values], factor: 9.80665, '-prependZero': true } } },
    { kind: 'timeSeries', entity: { id: 3, tsType: 'Path', args: { type: 'Path', tag: 3, dt: FRAME_GROUND_MOTION_Y.dt, values: [...FRAME_GROUND_MOTION_Y.values], factor: 9.80665, '-prependZero': true } } },
    { kind: 'pattern', entity: { id: 3, name: 'LOS000 · X ground motion (0.1×)', patternType: 'UniformExcitation', args: { type: 'UniformExcitation', patternTag: 3, dir: 1, accelSeriesTag: 2, fact: 0.1 }, children: [] } },
    { kind: 'pattern', entity: { id: 4, name: 'LOS270 · Y ground motion (0.1×)', patternType: 'UniformExcitation', args: { type: 'UniformExcitation', patternTag: 4, dir: 2, accelSeriesTag: 3, fact: 0.1 }, children: [] } },
  ]

  const levels: LevelEntity[] = [{ id: 1, label: 'A', height: 0 }]
  for (let j = 1; j <= stories; j++) levels.push({ id: j + 1, label: alphaLabel(j), height: storyH })

  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out', dynamic: 'Yes' } },
    eigenAnalysis(3 * stories * (baysX + 1) * (baysY + 1)),
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 10, holdLoads: 'Yes' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'wipe-analysis', params: {} },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-earthquake-analysis', params: { patterns: [3, 4], dt: FRAME_GROUND_MOTION.dt, nSteps: Math.max(FRAME_GROUND_MOTION.values.length, FRAME_GROUND_MOTION_Y.values.length), dampingMode: 'Modal periods', modalPeriod1: 'T1', modalPeriod2: 'T3', dampingPercent: 5, algorithm: 'Newton', tol: 1e-6, maxIter: 50 } },
    { type: 'ANALYSIS_BLOCK', blockId: 'reset-model', params: {} },
    { type: 'ANALYSIS_BLOCK', blockId: 'wipe-analysis', params: {} },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 1, holdLoads: 'Yes' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-pushover-analysis', params: { patterns: [2], nodeTag: nodeId(baysX, stories, 0), dof: 1, increment: 0.01 * stories * storyH / PUSHOVER_STEPS, steps: PUSHOVER_STEPS } },
  ]

  return { ndm: 3, ndf: 6, writes: [...writes, ...loadWrites], analysisCommands, levels }
}

// ---------------------------------------------------------------------------
// Plate
// ndm=3, ndf=6, a flat slab of ShellMITC4 quads in the X–Y plane (Z up), clamped along x = 0. Quads run counter-clockwise seen from +Z, so
// their normal points up and a downward pressure is negative.
// Node numbering: id = k*(nx+1) + i + 1, coords = [i*lx/nx, k*ly/ny, 0]; element id = k*nx + i + 1.
// ---------------------------------------------------------------------------
export interface PlateParams {
  nx: number
  ny: number
  lx: number
  ly: number
  /** Thickness. */
  h: number
}

// Concrete: E 30 GPa, ν 0.2, 2400 kg/m³; 5 kN/m² of imposed load.
const PLATE_E = 30e9
const PLATE_NU = 0.2
const PLATE_DENSITY = 2400
const PLATE_PRESSURE = -5e3

export function plateTemplate({ nx, ny, lx, ly, h }: PlateParams): TemplateResult {
  const writes: ModelWrite[] = []
  const nodeId = (i: number, k: number) => k * (nx + 1) + i + 1
  for (let k = 0; k <= ny; k++) for (let i = 0; i <= nx; i++) writes.push({ kind: 'node', entity: { id: nodeId(i, k), coords: [(i * lx) / nx, (k * ly) / ny, 0] } })
  for (let k = 0; k <= ny; k++) writes.push({ kind: 'fix', entity: { nodeId: nodeId(0, k), dofs: [1, 2, 3, 4, 5, 6] } })
  writes.push({ kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 1, eMod: PLATE_E, nu: PLATE_NU, h, rho: PLATE_DENSITY }, children: [] } })
  const shellTags: number[] = []
  let eleId = 1
  for (let k = 0; k < ny; k++) for (let i = 0; i < nx; i++) {
    shellTags.push(eleId)
    writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ShellMITC4', nodes: [nodeId(i, k), nodeId(i + 1, k), nodeId(i + 1, k + 1), nodeId(i, k + 1)], args: { secTag: 1 } } })
  }
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite =>
    ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  const loadWrites: ModelWrite[] = [
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Self weight', [{ kind: 'eleLoad', args: { eleTags: shellTags, loadType: 'Shell self-weight', bx: 0, by: 0, bz: -GRAVITY } }]),
    pattern(2, 'Imposed load', [{ kind: 'eleLoad', args: { eleTags: shellTags, loadType: 'Shell pressure', pressure: PLATE_PRESSURE } }]),
  ]
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    eigenAnalysis(3 * nx * (ny + 1)),
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1, 2], steps: 4 } },
  ]
  return { ndm: 3, ndf: 6, writes: [...writes, ...loadWrites], analysisCommands }
}

export { precastWallTemplate, PRECAST_WALL_DEFAULTS, type PrecastWallParams } from '@/app/lib/precastWall'

// ---------------------------------------------------------------------------
// Tower
// ndm=3, ndf=6: a concrete flat-slab tower. Columns at every grid intersection, drop beams on every gridline and a ShellMITC4 slab meshed
// `mesh`×`mesh` per bay at every level. Beams are split at the slab mesh so they share its nodes. With `core`, two C-shaped elastic shell walls
// around the plan centre, facing each other across an opening spanned by coupling beams at every floor. Sized to stress the app and Carapace.
// ---------------------------------------------------------------------------
/** `areas`: each floor's slab one area object (the core shaft its opening) and each straight leg of a core wall one area over the full
 * height, meshed when the model runs (`lib/autoMesh.ts`) at the slab's `mesh` per bay, instead of hand-meshed shells. */
export interface TowerParams { stories: number; storyH: number; baysX: number; bayX: number; baysY: number; bayY: number; mesh: number; core?: boolean; areas?: boolean }
export const TOWER_DEFAULTS: TowerParams = { stories: 20, storyH: 4, baysX: 6, bayX: 8, baysY: 4, bayY: 8, mesh: 4, core: true }

/**
 * The tower's hand-meshed slabs and walls (in `writes`) replaced by area objects: a slab per floor through the plan's corners with the
 * core box as its opening, and an area per straight leg of each C over the full height. Members, supports and the wall base nodes stay;
 * nodes nothing uses any more go; the dead load moves to the areas.
 */
function towerAreas(writes: ModelWrite[], t: { stories: number; nx: number; ny: number; bayX: number; bayY: number; storyH: number; mesh: number; core: ReturnType<typeof towerCore>; walls: number[][][]; nodeId: (i: number, k: number, j: number) => number; shellTags: Set<number> }) {
  const kept = writes.filter((w) => !(w.kind === 'element' && t.shellTags.has(w.entity.id)))
  let id = Math.max(...writes.flatMap((w) => (w.kind === 'element' ? [w.entity.id] : []))) + 1
  const slabs: number[] = [], walls: number[] = [], corners = new Set<number>()
  const area = (nodes: number[], secTag: number, meshSize: number, openings?: number[]) => {
    nodes.forEach((n) => corners.add(n))
    kept.push({ kind: 'element', entity: { id, eleType: 'area', nodes, args: { secTag, meshSize, shellType: 'quad', ...(openings ? { openings } : {}) } } })
    return id++
  }
  const slabSize = Math.min(t.bayX, t.bayY) / t.mesh
  for (let j = 1; j <= t.stories; j++) {
    const c = t.core, box = c ? [t.nodeId(c.x0, c.y0, j), t.nodeId(c.x0, c.y1, j), t.nodeId(c.x1, c.y1, j), t.nodeId(c.x1, c.y0, j)] : []
    slabs.push(area([t.nodeId(0, 0, j), t.nodeId(t.nx, 0, j), t.nodeId(t.nx, t.ny, j), t.nodeId(0, t.ny, j), ...box], 1, slabSize, c ? [4] : undefined))
  }
  for (const line of t.walls) {
    // Straight legs: runs of the polyline in one direction.
    let from = 0
    for (let s = 1; s < line.length; s++) {
      const turn = s + 1 < line.length && (line[s + 1][0] - line[s][0] !== line[s][0] - line[s - 1][0] || line[s + 1][1] - line[s][1] !== line[s][1] - line[s - 1][1])
      if (!turn && s + 1 < line.length) continue
      const a = line[from], b = line[s], along = a[1] === b[1] ? t.bayX : t.bayY
      walls.push(area([t.nodeId(a[0], a[1], 0), t.nodeId(b[0], b[1], 0), t.nodeId(b[0], b[1], t.stories), t.nodeId(a[0], a[1], t.stories)], 2, along / t.mesh))
      from = s
    }
  }
  const used = new Set<number>(corners)
  for (const w of kept) {
    if (w.kind === 'element') w.entity.nodes.forEach((n) => used.add(n))
    if (w.kind === 'fix') used.add(w.entity.nodeId)
  }
  const out = kept.filter((w) => w.kind !== 'node' || used.has(w.entity.id)).map((w): ModelWrite => {
    if (w.kind !== 'pattern') return w
    // Slab loads (self-weight, imposed) on the slab areas, the wall self-weight on the wall areas.
    const children = w.entity.children.map((c, n) => (c.kind === 'eleLoad' ? { ...c, args: { ...c.args, eleTags: n < 2 ? slabs : walls } } : c))
    return { ...w, entity: { ...w.entity, children } }
  })
  writes.splice(0, writes.length, ...out)
}

/** Node, element and free-DOF counts of `towerTemplate`, for showing the size before building it. */
export function towerSize(p: TowerParams) {
  const t = towerTemplate(p)
  let nodes = 0, elements = 0, fixed = 0
  for (const w of t.writes) { if (w.kind === 'node') nodes++; else if (w.kind === 'element') elements++; else if (w.kind === 'fix') fixed++ }
  return { nodes, elements, dofs: 6 * (nodes - fixed) }
}

const TOWER_COLUMN = { A: 0.36, E: 30e9, G: 12.5e9, J: 1.8e-2, Iy: 1.08e-2, Iz: 1.08e-2 } // 600×600
// 400 wide × 700 deep; along a gridline with vecxz = Z, local z is vertical, so gravity bends it about local y (Iy strong).
const TOWER_BEAM = { A: 0.28, E: 30e9, G: 12.5e9, J: 7.5e-3, Iy: 1.14e-2, Iz: 3.7e-3 }
// 400 wide × 800 deep; along X with vecxz = Z, local z is vertical, so bending in the wall plane is about local y (Iy strong).
const TOWER_COUPLING_BEAM = { A: 0.32, E: 30e9, G: 12.5e9, J: 1.17e-2, Iy: 1.707e-2, Iz: 4.27e-3 }
const TOWER_WALL_H = 0.3
const TOWER_WALL_ROWS = 2 // wall elements per storey height
const TOWER_SDL = -3.5e3 // superimposed dead + partitions, Pa

/**
 * The core in slab-mesh indices: the box [x0, x1] × [y0, y1] around the plan centre (one bay either side in X, half a bay
 * either side in Y), the C webs on x = x0 and x = x1, flanges along y = y0 and y1 to the opening [xa, xb] in the middle. Null when the box would
 * reach the building's edge or the mesh is too coarse for flanges and an opening.
 */
function towerCore({ baysX, baysY, mesh, core = true }: TowerParams) {
  const nx = baysX * mesh, ny = baysY * mesh, cx = Math.round(nx / 2), cy = Math.round(ny / 2), hy = Math.max(1, Math.round(mesh / 2)), g = Math.max(1, Math.round(mesh / 4))
  const c = { x0: cx - mesh, x1: cx + mesh, y0: cy - hy, y1: cy + hy, xa: cx - g, xb: cx + g }
  return core && mesh >= 2 && c.x0 >= 1 && c.x1 <= nx - 1 && c.y0 >= 1 && c.y1 <= ny - 1 ? c : null
}

/** Integers from `a` to `b` inclusive, stepping by `step` (±1). */
const range = (a: number, b: number, step: 1 | -1) => Array.from({ length: Math.abs(b - a) + 1 }, (_, n) => a + n * step)

export function towerTemplate(params: TowerParams): TemplateResult {
  const { stories, storyH, baysX, bayX, baysY, bayY, mesh } = params
  const writes: ModelWrite[] = []
  const nx = baysX * mesh, ny = baysY * mesh
  const perLevel = (nx + 1) * (ny + 1)
  const nodeId = (i: number, k: number, j: number) => j * perLevel + k * (nx + 1) + i + 1 // mesh indices; level 0 holds only column bases
  const onGrid = (i: number, k: number) => i % mesh === 0 && k % mesh === 0
  const core = towerCore(params)
  // Inside the core box (shaft: no slab, columns or drop beams), and strictly inside it (no slab nodes either).
  const inCore = (i: number, k: number) => !!core && i >= core.x0 && i <= core.x1 && k >= core.y0 && k <= core.y1
  const inShaft = (i: number, k: number) => !!core && i > core.x0 && i < core.x1 && k > core.y0 && k < core.y1
  // The two Cs as plan polylines (flange tip → web → flange tip).
  const walls = core ? [
    [...range(core.xa, core.x0, -1).map((i) => [i, core.y0]), ...range(core.y0 + 1, core.y1, 1).map((k) => [core.x0, k]), ...range(core.x0 + 1, core.xa, 1).map((i) => [i, core.y1])],
    [...range(core.xb, core.x1, 1).map((i) => [i, core.y0]), ...range(core.y0 + 1, core.y1, 1).map((k) => [core.x1, k]), ...range(core.x1 - 1, core.xb, -1).map((i) => [i, core.y1])],
  ] : []
  const onWall = new Set(walls.flat().map(([i, k]) => `${i},${k}`))
  const pos = (i: number, k: number, z: number): [number, number, number] => [(i * bayX) / mesh, (k * bayY) / mesh, z]
  for (let j = 0; j <= stories; j++) for (let k = 0; k <= ny; k++) for (let i = 0; i <= nx; i++) {
    if (j === 0 ? !(onGrid(i, k) && !inCore(i, k)) && !onWall.has(`${i},${k}`) : inShaft(i, k)) continue
    writes.push({ kind: 'node', entity: { id: nodeId(i, k, j), coords: pos(i, k, j * storyH) } })
  }
  for (let k = 0; k <= ny; k++) for (let i = 0; i <= nx; i++) if ((onGrid(i, k) && !inCore(i, k)) || onWall.has(`${i},${k}`)) writes.push({ kind: 'fix', entity: { nodeId: nodeId(i, k, 0), dofs: [1, 2, 3, 4, 5, 6] } })
  writes.push(
    { kind: 'geomTransf', entity: { id: 1, transfType: 'Linear', args: { type: 'Linear', transfTag: 1, vecxz: [1, 0, 0] } } },
    { kind: 'geomTransf', entity: { id: 2, transfType: 'Linear', args: { type: 'Linear', transfTag: 2, vecxz: [0, 0, 1] } } },
    { kind: 'section', entity: { id: 1, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 1, eMod: PLATE_E, nu: PLATE_NU, h: 0.2, rho: PLATE_DENSITY }, children: [] } },
  )
  let eleId = 1
  for (let k = 0; k <= ny; k += mesh) for (let i = 0; i <= nx; i += mesh) for (let j = 0; j < stories; j++) {
    if (inCore(i, k)) continue
    writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ElasticBeamColumn', nodes: [nodeId(i, k, j), nodeId(i, k, j + 1)], args: { ...TOWER_COLUMN, transfTag: 1 } } })
  }
  for (let j = 1; j <= stories; j++) {
    for (let k = 0; k <= ny; k += mesh) for (let i = 0; i < nx; i++) if (!(inCore(i, k) && inCore(i + 1, k))) writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ElasticBeamColumn', nodes: [nodeId(i, k, j), nodeId(i + 1, k, j)], args: { ...TOWER_BEAM, transfTag: 2 } } })
    for (let i = 0; i <= nx; i += mesh) for (let k = 0; k < ny; k++) if (!(inCore(i, k) && inCore(i, k + 1))) writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ElasticBeamColumn', nodes: [nodeId(i, k, j), nodeId(i, k + 1, j)], args: { ...TOWER_BEAM, transfTag: 2 } } })
  }
  const shellTags: number[] = []
  for (let j = 1; j <= stories; j++) for (let k = 0; k < ny; k++) for (let i = 0; i < nx; i++) {
    if (inCore(i, k) && inCore(i + 1, k + 1)) continue
    shellTags.push(eleId)
    writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ShellMITC4', nodes: [nodeId(i, k, j), nodeId(i + 1, k, j), nodeId(i + 1, k + 1, j), nodeId(i, k + 1, j)], args: { secTag: 1 } } })
  }
  // Core walls: shells between consecutive plan points, TOWER_WALL_ROWS per storey (the floor rows are the slab's nodes), and coupling
  // beams across the opening on both flange lines at every floor.
  const wallTags: number[] = []
  if (core) {
    writes.push({ kind: 'section', entity: { id: 2, secType: 'ElasticMembranePlateSection', args: { type: 'ElasticMembranePlateSection', secTag: 2, eMod: PLATE_E, nu: PLATE_NU, h: TOWER_WALL_H, rho: PLATE_DENSITY }, children: [] } })
    let next = (stories + 1) * perLevel + 1
    const mid = new Map<string, number>()
    const at = (i: number, k: number, row: number) => {
      if (row % TOWER_WALL_ROWS === 0) return nodeId(i, k, row / TOWER_WALL_ROWS)
      const key = `${i},${k},${row}`
      let id = mid.get(key)
      if (id === undefined) { id = next++; mid.set(key, id); writes.push({ kind: 'node', entity: { id, coords: pos(i, k, (row * storyH) / TOWER_WALL_ROWS) } }) }
      return id
    }
    for (const line of walls) for (let s = 0; s + 1 < line.length; s++) for (let row = 0; row < stories * TOWER_WALL_ROWS; row++) {
      const [a, b] = [line[s], line[s + 1]]
      wallTags.push(eleId)
      writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ShellMITC4', nodes: [at(a[0], a[1], row), at(b[0], b[1], row), at(b[0], b[1], row + 1), at(a[0], a[1], row + 1)], args: { secTag: 2 } } })
    }
    for (let j = 1; j <= stories; j++) for (const k of [core.y0, core.y1]) for (let i = core.xa; i < core.xb; i++) {
      writes.push({ kind: 'element', entity: { id: eleId++, eleType: 'ElasticBeamColumn', nodes: [nodeId(i, k, j), nodeId(i + 1, k, j)], args: { ...TOWER_COUPLING_BEAM, transfTag: 2 } } })
    }
  }
  const pattern = (id: number, name: string, children: LoadAssignment[]): ModelWrite =>
    ({ kind: 'pattern', entity: { id, name, patternType: 'Plain', args: { type: 'Plain', patternTag: id, tsTag: 1, fact: 1 }, children } })
  writes.push(
    { kind: 'timeSeries', entity: { id: 1, tsType: 'Linear', args: { type: 'Linear', tag: 1, factor: 1 } } },
    pattern(1, 'Dead', [{ kind: 'eleLoad', args: { eleTags: shellTags, loadType: 'Shell self-weight', bx: 0, by: 0, bz: -GRAVITY } }, { kind: 'eleLoad', args: { eleTags: shellTags, loadType: 'Shell pressure', pressure: TOWER_SDL } },
      ...(wallTags.length ? [{ kind: 'eleLoad' as const, args: { eleTags: wallTags, loadType: 'Shell self-weight', bx: 0, by: 0, bz: -GRAVITY } }] : [])]),
  )
  const levels: LevelEntity[] = [{ id: 1, label: 'A', height: 0 }]
  for (let j = 1; j <= stories; j++) levels.push({ id: j + 1, label: alphaLabel(j), height: storyH })
  if (params.areas) towerAreas(writes, { stories, nx, ny, bayX, bayY, storyH, mesh, core, walls, nodeId, shellTags: new Set([...shellTags, ...wallTags]) })
  const analysisCommands: AnalysisCommand[] = [
    { type: 'ANALYSIS_BLOCK', blockId: 'whole-model-recorder', params: { directory: 'out' } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-eigen-analysis', params: { modes: 6 } },
    { type: 'ANALYSIS_BLOCK', blockId: 'run-gravity-analysis', params: { patterns: [1], steps: 2 } },
  ]
  return { ndm: 3, ndf: 6, writes, analysisCommands, levels }
}
