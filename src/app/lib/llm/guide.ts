/** `guide(topic)`: how to work with PySees through its tools. Short on purpose: each topic is what a model needs before that kind of call. */
export const GUIDE: Record<string, string> = {
  overview: `PySees is a structural modelling GUI; the user is watching the model you build in their browser tab. Analysis runs on Carapace,
a finite-element engine that follows OpenSees (same commands, same element and material formulations for what it supports).

Workflow: status → describe_model → (new_model | apply_template | import_script) → set_layout → define (materials, sections,
transforms, patterns, loads as OpenSeesPy lines) → draw_members / draw_areas → assign (supports, properties, releases, diaphragms)
→ loads → set_analysis → check → run → results_summary / displacements / reactions / member_forces / modes → screenshot to look.

Every change is undoable by the user. Writes return the ids they created. Results answer with the case, step and ids used.
Use screenshot often: after drawing, to check geometry; after a run, to check the deformed shape.`,
  units: `The model is stored in one consistent unit system (status → units, e.g. kN, m, s). Every number you send or receive is in those
units unless it is a string with a unit: "12 ft", "25 MPa", "3.5 kN/m", "200 GPa". Unitless models take plain numbers only.
Replies state their units. Never assume: check status first. Masses are force·time²/length (with kN, m: tonnes).`,
  geometry: `3D models (ndm 3, ndf 6) are Z-up: plan is X–Y, levels rise in Z. 2D models (ndm 2, ndf 3) are in the X–Y plane with Y up.
Levels have a label and a story height; grid lines have a label and plan end points. Points are [x, y, z] (3D) or [x, y] (2D), or
{ grid: ["A", "1"], level: "L2", offset?: [dx, dy, dz] } in 3D ({ grid: ["A"], level } in 2D). Members reuse nodes at the same point.
A beam's local axes come from its geomTransf vecxz (OpenSees rule: y = vecxz × x, z = x × y); draw_members picks one for you
(vertical members: global X; others: global Z). assign localAxes turns members about their length (angle in degrees from that default, or
a vecxz), keeping their member loads' global direction.`,
  define: `define takes OpenSeesPy commands (ops. prefix optional) and adds them to the open model: uniaxialMaterial, nDMaterial,
section (with fiber/patch/layer children after a Fiber section), geomTransf, beamIntegration, timeSeries, pattern (with load / eleLoad / sp
after it), node, fix, mass, element, equalDOF, rigidDiaphragm, rigidLink. Tags are yours: use status → nextIds for free ones. A tag that
exists is redefined (a warning says so). To add loads to an existing pattern pass pattern: id. commands(fn, type) lists a command's
arguments with their units. Material arguments use OpenSees order. Variables, arithmetic and math.* are evaluated; loops are not.
Carapace runs: ElasticBeamColumn, ElasticTimoshenkoBeam, DispBeamColumn (fiber), Truss, ShellMITC4, ShellDKGT, ASDShellT3, zeroLength,
zeroLengthSection; materials Elastic, ElasticPP, ENT, Steel01, Steel02, Concrete01, Concrete02, Hysteretic, HystereticSM, Pinching4,
MinMax, Parallel, Series; transforms Linear, PDelta, Corotational (2D). check() reports anything else before you run.`,
  analysis: `The analysis is a list of blocks run in order; set_analysis replaces it, analysis() reads it. Start with whole-model-recorder
(results need it). Blocks: run-gravity-analysis (static: patterns, steps, holdLoads), run-pushover-analysis (displacement control on a node
and DOF), run-eigen-analysis (modes), run-response-spectrum, run-earthquake-analysis (UniformExcitation patterns, dt, steps, damping),
reset-model, install-sheathing, install-staged. analysis_blocks lists every block's parameters. A gravity block that holds its loads keeps
them for the later blocks (OpenSees loadConst). Each block that solves is a case named by its stage id; results tools take case: id.`,
  results: `run() solves in the browser (or natively with engine: "native" when the user's companion runs Carapace). Results belong to the
model as it was run: editing the model makes them stale (status says so); run again. Cases are stage ids (results_summary lists them);
step defaults to the case's last. caseOnly: true gives a static case's change over its stage instead of the running total. Combinations
defined with combos are results too (combo: name). Forces are in each member's local axes (N, Vy, Vz, T, My, Mz); shells give resultants
per unit length. Check equilibrium after a static run: reactions should balance applied loads.`,
  debugging: `check() compiles without running: Carapace errors and warnings, plus model lint (free nodes, mechanisms, members without
sections, unused patterns, no mass for a modal run). After a failed or non-converged run, run_status gives the stage and step it stopped at.
screenshot shows what the model looks like (view: 3d | plan | elevation; result: deformed, moment, ...). export_script gives the whole model as
OpenSeesPy, the clearest full dump.`,
  loads: `loads adds to a Plain pattern (make one with define: ops.timeSeries('Linear', 1) then ops.pattern('Plain', 1, 1)). nodal: values per
DOF (forces then moments, global axes); nodes at one point are loaded once. member: global: [wx, wy, wz] in global axes (gravity in 3D is
[0, 0, -w], in 2D [0, -w]), turned into each member's local components; or wy, wz, wx along its local axes (draw_members returns them).
pressure: on area objects, force per area; positive pushes down on a horizontal area, along +normal otherwise. A pattern no analysis
block lists is not applied (check says so), unless a static block has an empty patterns list: that one takes every unlisted pattern.
describe_model's nodalLoadTotal counts nodal loads only; after a static run, reactions give the whole applied load.`,
  areas: `draw_areas makes area objects (slabs, walls) that are meshed into shells each time the model runs: give an outline, an
ElasticMembranePlateSection id and meshSize. Only the outline's corners are model nodes, so assign support on an area fixes just those:
for a wall base or a slab edge use assign edgeSupport with from–to along the edge (every mesh node on it is fixed when the model runs).
Members meeting an area are split where they cross its mesh. Shell results are resultants per unit length in the shells' local axes
(Nx, Ny, Nxy, Mx, My, Mxy, Qx, Qy); member_forces on an area gives the largest of each over its mesh; screenshot result contour draws them.
A floor that only ties the building together needs no shells: draw_areas with diaphragmOnly makes it a rigid diaphragm with mass, its pressure
and self-weight carried to the walls and members at its level, one way along spanAngle or with twoWay each bit to the nearest (far fewer elements, no slab results).`,
  wood: `Light-frame wood (Carapace only; the OpenSees export approximates it): draw_walls (stud walls along plan lines, each under a level, with
a wall type: lumber, stud spacing, sheathing Ga, hold-downs), edit_wall (openings), draw_floors (joist floors bearing on the walls and
beams under them), floor_load (force per area on a joist floor, downward positive), assign
flexibleDiaphragm (ga, chordEa) or rigidDiaphragm on a floor's nodes. After a run, wall_forces gives each wall's pier forces (P, V, M; P, V2, V3, T, M2, M3 for area walls),
segment shear flow and chord forces, and with takedown: true the gravity takedown along its line. apply_template studBuilding or
rowhouse shows a complete building.`,
  combos: `combos defines load combinations over static cases (factors by case id) and envelopes over combinations; results tools then
take combo: name. caseTypes assigns D, L, S, W, E to cases (guessed from pattern names) and nbc2020 generates the NBC 2020 combinations
from them. A response spectrum case (run-response-spectrum) is stored mode by mode: results tools give its modes combined (CQC or SRSS,
as the block says) when no step is given, unsigned, and combinations treat it as ± both ways. results_summary lists cases with their
patterns; case also accepts the pattern name.`,
  dynamics: `Modes: run-eigen-analysis needs mass (assign masses with define ops.mass, or mass_source to make mass from gravity
patterns; a rigid diaphragm's mass is gathered at its centre of mass). Time history: ground_motion reads a record (AT2, two-column
or values; file is read on the user's computer) into a Path time series in g, and with direction also makes the UniformExcitation
pattern; then set_analysis with a gravity block (holdLoads) and run-earthquake-analysis. results_summary on a time-history case gives
the peaks over all its steps (overCase) as well as the chosen step; history gives a response against time.`,
  underlays: `underlay puts a PDF drawing under a level's plan to trace over. add (file: a path on the user's computer, page, level,
scale "1:100" or '1/8" = 1'-0"'); page_text lists the page's words with their centres in page points and where they land in the model now:
a grid bubble's centre is on its grid line; place with align: [{ page: [x, y], to: { grid: ["A", "1"] } }, { page: ..., to: ... }] moves,
rotates and scales the sheet so those page points sit on those model points (keepScale to rotate only); calibrate rescales from a known
dimension; update crops, fades or hides it. screenshot view plan frames the drawing with the model: check the alignment there.`,
}

export const GUIDE_TOPICS = Object.keys(GUIDE)
