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
A beam's local axes come from its geomTransf vecxz (OpenSees rule: y = vecxz × x, z = x × y); draw_members picks one for you.`,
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
}

export const GUIDE_TOPICS = Object.keys(GUIDE)
