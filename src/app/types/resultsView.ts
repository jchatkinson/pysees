import type { ContourQuantity } from '@/app/lib/shellContour'
import type { WallResultsMode } from '@/app/lib/studWallPierForces'

/** Force diagrams: in 2D `shear`/`moment` are V and M; in 3D V2 and M3 (local Vy and Mz), with `shearZ`/`momentY` V3 and M2 (Vz and My) and `torsion` T. */
export const DIAGRAM_TYPES = ['axial', 'shear', 'shearZ', 'torsion', 'moment', 'momentY'] as const
export type DiagramType = typeof DIAGRAM_TYPES[number]
/** `contour` colours the shells by a displacement or a stress resultant (`ResultsView.contour`) on the deformed shape. */
export type ResultType = 'none' | 'deformed' | DiagramType | 'mode' | 'contour'
export const isDiagramType = (t: ResultType): t is DiagramType => (DIAGRAM_TYPES as readonly string[]).includes(t)

/** Which scale a result type uses; `none` has no scale and `contour` is drawn at the deformed shape's. */
export type ScaleKey = Exclude<ResultType, 'none' | 'contour'>

export interface ResultsView {
  runId: string | null
  step: number
  /** 0..1 position between `step` and `stepTo` while smooth playback interpolates; otherwise 0. */
  stepFrac: number
  /** The step `stepFrac` blends toward: null for `step + 1`; the first step while a looped playback returns from the last. */
  stepTo: number | null
  playing: boolean
  /** Playback speed in steps per second. */
  fps: number
  loop: boolean
  /** Interpolate between steps during playback instead of jumping. */
  smooth: boolean
  type: ResultType
  /** Manual scale per type; `null` = auto (computed from the run's extents and the model size). */
  scales: Record<ScaleKey, number | null>
  /** The case (analysis stage) shown, by stage index; null = the one holding `step`, else the run's last. `step` is always an absolute sample index within that case's range. */
  caseStage: number | null
  /** Show the selected case alone: each step's change since the end of the stage before it (its load case on what was held), not the total. */
  caseOnly: boolean
  /** A load combination (`c<id>`) or envelope side (`e<id>:max|min`) shown in place of the case's steps; null = the case. */
  combo: string | null
  /** Mode-shape view: the 0-based mode within the selected modal case. */
  mode: number
  /** Animation phase in radians: the shape is drawn scaled by cos(phase), so 0 is peak amplitude. Advances while `playing`. */
  phase: number
  /** Mode-shape animation speed in cycles per second. */
  modeSpeed: number
  /** The shell resultant the contour view colours by. */
  contour: ContourQuantity
  /** Draw the contour on the deformed shape (at the deformed scale) rather than the undeformed one. */
  contourDeformed: boolean
  showUndeformed: boolean
  showValues: boolean
  /** Arrows and values of the support reactions at the current step (any result type). */
  showReactions: boolean
  /** A supported wall's reactions as one resultant (P, V2, V3, T, M2, M3) rather than at each mesh node. */
  wallReactions: boolean
  fillDiagrams: boolean
  /** With a member force shown, each wall's own (`wallPiers`) up its centreline; and how large, 1 being automatic. */
  wallDiagrams: boolean
  wallDiagramSize: number
  /** Shell and area edges on the displaced shape (grey; members stay blue). */
  showEdges: boolean
  /** Contour lines over the contour colouring, at a round interval (`contourLevels`). */
  contourLines: boolean
  /** Stud walls in the axial view: pier resultants (chord forces), or every framing member's force (studs, posts, jacks, cripples). */
  wallResults: WallResultsMode
}

export const DEFAULT_RESULTS_VIEW: ResultsView = {
  runId: null,
  step: 0,
  stepFrac: 0,
  stepTo: null,
  playing: false,
  fps: 5,
  loop: true,
  smooth: true,
  type: 'none',
  scales: { deformed: null, axial: null, shear: null, shearZ: null, torsion: null, moment: null, momentY: null, mode: null },
  caseStage: null,
  caseOnly: false,
  combo: null,
  mode: 0,
  phase: 0,
  modeSpeed: 0.5,
  contour: 'Mx',
  contourDeformed: true,
  showUndeformed: true,
  showValues: false,
  showReactions: false,
  wallReactions: true,
  fillDiagrams: true,
  wallDiagrams: true,
  wallDiagramSize: 1,
  showEdges: true,
  contourLines: false,
  wallResults: 'wall',
}
