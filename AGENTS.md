PySees is a web-based GUI for building, running, and postprocessing structural models. Analysis runs
**in the browser** on Carapace, a Rust finite-element engine compiled to WebAssembly (sibling repo
`../carapace`, bundled here as `src/app/carapace/wasm`). OpenSees is optional: the user exports the
model as an OpenSeesPy script (`.py`; `.tcl` planned) and runs it themselves. The app never talks to a
local OpenSees process or agent.

---

## IMPORTANT NOTES

- Do not build pysees or run the pysees dev server unless specifically asked.
- Use standard shadcn components (Base UI flavor, not Radix) and architecture wherever possible.
- Keep code compact. Do not newline every property of a JSX element or object literal.
- When a task has an unclear outcome, ask for more information.
- 2D/3D, not "planar"/"spatial", in prose and docs.
- No local-agent / websocket / OpenSees-process connectivity anywhere in the UI. In-browser analysis goes through Carapace.

---

## Tech Stack

Vite, React, TypeScript, Zustand (`src/app/store/useAppStore.ts`), Three.js via @react-three/fiber +
drei, shadcn/Base UI + Tailwind v4, recharts (charts), TanStack Table, react-router.
Carapace wasm runs in Web Workers; results persist in IndexedDB through a storage worker.

Routes: marketing pages (`src/marketing`) and the app at `/studio` (`AppShell`), accessible without an account.

---

## Core Concept

The user builds a parametric model; everything downstream is derived from it.

```
Model (entity maps)  ─┬─► 3D viewport (r3f)
AnalysisHistory      ─┼─► compileInputV1 ─► Carapace wasm worker ─► results (IndexedDB) ─► results viewport / plots
                      └─► exportScript ─► OpenSeesPy .py
```

- **Model** (`types/model.ts`): maps of typed entities (nodes, materials, sections, geomTransfs,
  beamIntegrations, elements, fixes, mpConstraints, timeSeries, patterns, regions, misc) plus
  `nextIds`. Edited only through **operations** (below); undo/redo is a stack of labelled snapshots
  (`modelPast`/`modelFuture`, `{ label, model }`). IDs are app-managed.
- **Operations** (`lib/ops/`, `docs/operations-registry-plan.md`): every change to the project (model, analysis history, grids/levels/underlays,
  combos, section cuts, saved plots; new/open/templates) is a named, typed, pure `OpDef` in `lib/ops/registry.ts` (`OPS`), applied to a
  `ProjectState` (`apply(ctx, params) → { project, selection, refs, output, diagnostics, message }`; no store, React, DOM or IndexedDB). The
  store's one entry point is `runOp(id, params?)` (also exported from `store/useAppStore.ts`): it validates, applies by the op's history policy
  (`snapshot` = one labelled undo step, `cursor` = analysis cursor, `replace` = new project resets results/selection/view/undo, `none`), applies
  the op's selection intent, and shows its message or first error in the status line; errors change nothing. Without params an op runs on its
  `defaults` (the selection) when `enabled`. The store has no other project-mutating actions: components gather input and call `runOp`. Add a
  change as an op (with a headless test in `ops.test.ts`), not as a store action. Selection reads are pure queries (`lib/ops/select.ts`).
  Effects stay outside ops: running/cancelling Carapace, clearing stored results, file pick/download (`lib/fileActions.ts`), PDF storage.
- **AnalysisHistory** (`types/analysisCommands.ts`, `analysisSequence.ts`): authored analysis commands,
  with cursor undo/redo. `analysisBlocks.ts` defines blocks that lower to stages/recorders;
  `compileAnalysisSequence.ts` turns them into a sequence of stages: static (gravity, pushover), modal (eigen), response spectrum,
  transient (earthquake ground motion, Rayleigh or modal-anchor damping) and reset.
- `ndm` (2|3) and `ndf` are fixed at init (`InitModal`); changing them means a new model.
- Editing the model or analysis history invalidates stored results (store subscription clears them).
- **Analysis model** (`lib/analysisModel.ts`, `withAnalysisModel`; plans `docs/auto-mesh-plan.md`, `docs/soil-springs-plan.md`): what
  the compiler, the exporter and the results view (`useResultsModel`) work on, derived from the model each time and never stored (cached
  per model). (1) `lib/autoMesh.ts` (geometry in Carapace's `meshAreas`, called synchronously: the studio opens once the wasm is loaded, and
  `src/test/setupCarapace.ts` loads it for every test file; `autoMesh.ts` builds the input and applies the output): members with `args.autoMesh` (Edit › Auto mesh) split at nodes on them, where other auto-meshed
  members cross them, and under a max length; then **area objects** (`area` elements, `lib/areas.ts`: a planar polygon, its nodes the
  outline then each opening, `args.openings` the openings' node counts; section, `meshSize`, `meshAngle`, `shellType`, `meshMethod`: `grid` as below, `free` mesh2d triangles at the size, `auto` grid where
  everything is aligned, absent = grid, Area tool draws `auto`) meshed into
  ShellMITC4 quads and triangles of the area's `triElement` (ASDShellT3 when unset, or ShellDKGT): coplanar areas share u/v mesh lines through every corner, node, member and crossing in their plane (gaps
  divided under the mesh size), cells clipped to the outline; planes that meet exchange their points on the shared line (two passes),
  members lying in or passing through an area split at its mesh nodes, loads move to the pieces. Every piece carries `meshOf` (the
  first keeps the object's id); picking one selects its object (`objectOf`). (2) `lib/soilSprings.ts`: `args.soil` on areas, shells
  and members (a subgrade modulus or per-length k; shell normal or a global axis; `Elastic` or compression-only `ENT`) becomes a
  zero-length per mesh node to a fixed ground node, k × ∫Nᵢ dA (or L/2), pieces tagged `springOf`; an area spring also records `bearing` (node, ground, axis, area) so the Contour result's Bearing pressure is its ground reaction along the axis over its area (`SceneIndex.bearing`, `shellNodalValues`). Drawn with the Area tool (outline,
  grid cells, opening), edited in `AreaCard` (pressure per pattern), shown by View › Analysis (`AnalysisMeshLayer`); Edit › Merge into
  area / Explode to shells convert between hand meshes and areas. Saved projects keep the objects; the derived nodes, elements,
  materials and ground fixes go in `generated` blocks (`autoMesh`), PySees-only member args (`autoMesh`, `soil`) in the element's
  entity annotation. The member detail panel stitches a split member's pieces (`memberDetailOf`). (3) `lib/massSource.ts`: the model's
  `massSource` (Model › Define › Mass source, `massSource.set`, `MassSourceDialog`; saved in the `project` directive) adds mass from load
  patterns: each listed Plain pattern's downward load components × factor / g (nodal loads; member uniform loads through the member's axes
  over its deformable length, half per end; shell pressure by tributary area; shell self-weight left out, the shell's `rho` already being its
  mass; floor and wall loads warned). It also picks the kinds of mass the model carries (`exclude`: `nodes`, `beams` `-mass`, `trusses` `-rho`,
  both per length as in OpenSees, `shells` section density; `elementMasses` lumps each at the nodes as the elements do), and `lateralOnly`
  keeps no vertical mass from any source: element mass moves onto the nodes and every vertical mass is zeroed. A shell whose mass is left out
  or moved keeps its `rho` for the self-weight: its section gets `massRho: 0` (Carapace `ShellSectionSpec.massRho`; the export writes rho 0
  and the self-weight as nodal loads, `selfWeightOnNodes`). Masses, elements and sections that differ from the authored ones are written in
  `generated` blocks, so a saved project restores only what was authored.

---

## Carapace pipeline

- Carapace runs 2D (ndm=2/ndf=3) and 3D (ndm=3/ndf=6) models: `ElasticBeamColumn`, `ElasticTimoshenkoBeamColumn` (OpenSees `ElasticTimoshenkoBeam`: an elastic beam with the shear areas `Avy` / `Avz` and `G`, compiled to the beam tables' `shear` rows; `-geomNonlinear` adds its geometric stiffness, the transformation's geometry is ignored as in OpenSees (warned), offsets and `-cMass` are errors, releases are not offered; the member detail panel deflects it by the shear-flexible cubic, `beamDeflection`), `DispBeamColumn` (fiber, with `-GJ` torsion in 3D) and `Truss`, plus 3D `ShellMITC4` / `ShellDKGT` (4- and 3-node shells with `ElasticMembranePlateSection`; nodal, self-weight and pressure loads); 3D `Corotational`, zero-length and `forceBeamColumn` are diagnostics. End moment releases (`elasticBeamColumn -release` in 2D, `-releasez` / `-releasey` in 3D; codes 0 none, 1 i, 2 j, 3 both) and rigid end offsets (`geomTransf -jntOffset`, on elastic and fiber members; not with 2D `Corotational`) compile to the beam tables' `releases` / `jointOffsets` rows; Carapace condenses the released rotations and forms the member on virtual nodes at the offset points, reporting forces at the faces as OpenSees does (`lib/memberEnds.ts`: the deformable span, `memberSpan` in the scene index, arm displacements and released-end rotations for drawing, member detail and section cuts). They are assigned with Edit › Releases / End offsets (`assign.releases`, `assign.offsets`: auto offsets from the reach of the sections a member frames into, `lib/editor/memberOffsets.ts`, times a rigid-zone factor); offsets live on a transformation of their own (`transfWithOffsets`; drawing never reuses one, `hasOffsets`), releases are per-member args (`PER_MEMBER`), splitting a member keeps them on the end pieces (`pieceArgs`, used by Divide and auto mesh) and copies carry offsets through the transform. A 2D joint where every member is released warns (`freeReleasedJoints`). Multi-point constraints (`equalDOF`, `equalDOF_Mixed`, `rigidLink beam|bar`, 3D `rigidDiaphragm`) compile to Carapace's constraint tables (`compileConstraints`), and the exported script switches to `constraints('Transformation')`; a 2D `rigidDiaphragm` is an error, as in OpenSees. **3D models are Z-up** (plan is X–Y, levels rise in Z; 2D models are in the XY plane, Y up). A beam's local axes come from its transformation's `vecxz` (`lib/memberFrame.ts`, OpenSees rule: `y = vecxz × x`, `z = x × y`), and loads, the deformed shape and the 3D force diagrams (Vy/Vz, Mz/My, T) all use them.
- `lib/carapace/compileInputV1.ts` compiles Model + sequence into `CarapaceInputV1`
  (`types/carapaceInputV1.ts`, mirrors Rust `input_v1` in `../carapace/wasm-bridge`), returning
  diagnostics for anything unsupported. Carapace-only stud walls (`studWall` elements, `Anchorage` material, `floorLoad` pattern children and wall-type `eleLoad`s; `lib/studWalls.ts`) compile to `studWalls` / `floorLoads` / `wallLoad` element loads, flexible diaphragms (`diaphragm` elements, `lib/diaphragms.ts`) to `diaphragms`, and joist floors (`joistFloor` elements: a plan polygon of any shape, joists at an angle and spacing) to Carapace's `JoistFloor` element (`joistFloors` rows, Carapace `docs/plans/joist-floor-element.md`), which lays out the joists, solves them and loads its nodes: `static` (default) gives the reactions of joists on rigid supports (simple spans or continuous), `elements` adds the joists' condensed stiffness so supports settle and walls can stand on cantilevered joists; a joist bears on a support line averaged over its own width, so wall loads don't depend on where joists fall between studs. It connects through nodes only, so `lib/joistFloors.ts` (`withJoistFloors`, used by compile and `useResultsModel`, never stored) derives its support lines (each stud wall top or beam at the floor's level crossing the joists, as its nodes in order: wall tops have a station at every stud), splits beams where joist lines cross them, makes a standing node wherever a wall stands on a joist line away from a support (on Carapace's own lines, wasm `joistLines`; held in plan by the level's rigid diaphragm, else fixed with a warning; `wallBaseNodes` reads the floor's derived `standing` arg), and checks each floor with wasm `checkJoistFloor` so its errors carry the floor id before a run; the `floorLoad` area loads become `floorPressure` element loads. Each floor records its joists (`joists` bulk recorder, `joistFloor` columns: per piece, in the order of Carapace's framing (`JoistFloorRow.joists`, wasm `joistFloorFraming`), its largest sagging and hogging moment, shear and deflection (for autoscale; extremes don't superpose), then per segment its start moment and shear and its load, which do; `joistLabels` / `readJoists`, which takes the extremes from the segments), shown in the Results panel's Joist floors table and in the My and Vz views as moment (`m + v·x − q x²/2`, in `JOIST_SEGMENT_STEPS` steps through its peak) and shear along the joists (`fillDiagram`'s floors), at the ribbon's Wood frame level (`resultsView.wallResults`, shared with stud walls; `joistDiagrams`): Members every joist, Segments one diagram per distinct joist framing (segment lengths; shorter joists at an opening get their own) and Overall the whole floor, both per unit width (summed over the joists' tributary widths, Carapace's load per unit pressure) and labelled per length. In the axial view a floor draws what it delivers to its supports (`joistBearings`: each joist's reaction at a station that bears on a support line, from Carapace's framing, as the jump in shear there): Members a bar per joist bearing, Segments and Overall each support line's load per length. Edited in `FloorCard` with a takedown table (Carapace's reactions on rigid supports per wall and beam, wasm `joistFloorTakedown` through `joistFloorBearing`), drawn with the Floor tool, framed in the extruded view by `floorFramingBoxes`; joists are lumber or a custom section (`joistSection`). OpenSees has no such element, so every export (plain or saved project) writes each joist floor, Static or Elements, as its joists (`withJoistElements`, `lib/joistElements.ts`): Carapace's own framing (wasm `joistFloorFraming`: per piece its chains, stations, what each bears on, each segment's load per unit pressure) as elastic beam-columns, tied in X/Y/Z (`equalDOF` 1 2 3) to the support node (a wall-top station added between studs when needed; one constraint per joist node, as OpenSees' Transformation handler needs), torsion fixed about the joist axis (an arm for skewed joists), and a floor load as `beamUniform` loads on them (`floorJoistLoads`); such a script solves with `UmfPack`, since joists tying wall to wall widen a banded solve too far. A `floorLoad` must name a joist floor (else a compile error); PySees has no floor statics of its own; the stud-wall building template (`lib/studBuildingTemplate.ts`) draws a box of bearing walls with `drawStudWall`, joist floors and rigid or flexible diaphragms (no links), and OpenSees export approximates each wall and diaphragm bay as elastic shells with a warning (`lib/studWallExport.ts`). Walls are edited in `StudWallCard` (`rebuildStudWall` rebuilds the station nodes) and drawn with the Stud wall tool (`drawStudWall`); the one selected wall's openings move and resize in the viewport (`r3f/OpeningGrips.tsx`, `lib/studWallOpenings.ts`: edge grips and a drag inside the outline, live width/height or clear-distance dimensions, edges round to a display step and snap to studs, Alt frees them, Esc cancels, one undo step on release). A wall drawn with a hold-down **bears** on what is below it (`layout.bearing`: stud bearing and the pier-end hold-down inside the element, Carapace `docs/stud-wall-bearing.md`); `compileInputV1` adds its `base` stations from the nodes under it each compile (`wallBaseNodes`: other walls' top rows, beam-column nodes, supports; never stored; at a point where several meet, only walls in its own plane, since walls are designed as independent planes and coincident corners stay separate nodes), the export ties them with `equalDOF`s, and on the lowest level the wall gets supports at its ends. In 3D Carapace also ties a bearing wall's bottom corners to its base along the wall's normal (a wall is stiff only in its own plane; bearing doc D9), and `compileInputV1` warns about any wall node nothing holds along X or Y (`unheldWallNodes`), since Carapace leaves such a direction at zero without a word. Walls with an `anchorage` material keep explicit zero-length links. The BC Rowhouse template (`lib/rowhouseTemplate.ts`, `docs/rowhouse-template.md`) builds a real two-unit drawing set with `drawStudWall` (which also takes openings and extra studs) and adds its plan sheets as underlays (`public/templates/bc-rowhouse-plans.pdf`); it is the stud-wall test case, and the doc lists its known gaps. Wall members are entered as lumber (`lib/lumber.ts`: species/grade E from CSA O86 Table 6.4 / NDS Supplement Tables 4A–4B, sizes and plies) kept in the wall's `framing` arg; `applyFraming` sets the layout's EA / EI (typed overrides win; the bottom plate gets `BOTTOM_EI_FACTOR` = 0.01 of its flat EI, since a sole plate bears continuously and full EI shares post loads across the discrete bearing springs), `guessFraming` reads sizes back from EAs for walls without it. Openings are entered as left edge (absolute or a fraction of the length) and width, the rough opening (the extruded view frames jacks just outside it and kings outside them, so jack plies never narrow it; Carapace puts jack and king on the edge line); a window's sill (`framing.openings[i].sill`) is drawing-only. Material/section arg names are the **schema** names (lowercase,
  e.g. `fy`, `e0`, `epsU`), not OpenSees doc capitalisation.
- Recorders compile to Carapace **bulk** recorders: one per node quantity (displacement, reaction, velocity, acceleration) and per element
  table (end forces, beam loads, shell resultants), each with the `rows` it records; each returns one flat `Float64Array` per step.
  `rowLayout` maps every value onto the stored row, which keeps OpenSees' recorder layout (one row per step, a column group per node or
  element, `recorderPlans`). Stud-wall pier and base recorders are still scalar; each wall's framing member forces and header points (shear, sagging-positive moment at both ends of every header segment) are one `memberForce` bulk recorder (`studWallMemberLabels` / `readWallMembers` / `readWallHeaders`). The Wood frame results mode (`resultsView.wallResults`, also used by joist floors, `lib/studWallPierForces.ts`) draws ETABS-style piers, P / V / M up the centroid line of the whole wall (`wall`) or of each full-height segment (`piers`), or the framing (`members`: member axial forces in the axial view, headers in the shear and moment views), shown in the axial view's Members mode (`resultsView.wallResults`: bars per member, heat-coloured framing in the extruded view, member table with posts by plies, and a takedown table per storey along the selected wall's line, `lib/studWallTakedown.ts`). `lib/resultsStorage/recorderRows.ts` builds the rows
  for the worker and the test runner alike.
- `workers/carapaceWorker.ts` decodes the input, advances in chunks (cooperative cancel), and streams
  step rows to `workers/resultsStorageWorker.ts` over a `MessageChannel`. Client side:
  `lib/carapace/carapaceWorkerClient.ts`. Store state: `carapaceRun`.
- Large-model timings: `PERF=1 npx vitest run src/app/lib/perf` (`towerTemplate`, a 20-story flat-slab tower with a core of two C-shaped shell walls and coupling beams (`core`); `TOWER=stories,baysX,baysY,mesh`, `DUMP=file.json` for the native CLI).
- The bundled wasm is a Carapace **release** (`scripts/fetch-carapace.sh <tag>`: a GitHub release asset made by Carapace's
  `release.yml` on a `vX.Y.Z` tag, toolchain pinned by its `rust-toolchain.toml`; checksum checked; `wasm/build-info.json` records release,
  commit, checksum), then regenerate the verification page. `scripts/build-carapace.sh` is for working on both repos at once (Carapace's own
  `build-wasm.sh` on the `../carapace` checkout, `release: null`); the verification generator and `freshness.test.ts` refuse such a build.
- Response spectrum (`run-response-spectrum`, `spectrumParams`): the spectrum is a Path time series read as a table (periods as `-time`, Sa as `-values`; zero off the table unless `-useLast`, as in OpenSees, warned). Carapace's `responseSpectrum` stage eigensolves the model as it stands and records one step per mode (pseudo-time = mode number, no initial row) with that mode's peak response φΓSa(T)·scale/ω² imposed on a load-free copy, leaving the model untouched for later stages. PySees combines the stored rows by CQC or SRSS at view time (`lib/spectrum.ts`, `spectrumRow` / `useSpectra` in `useResultFrame.ts`: the `r:<stageId>` case pick, unsigned values); combinations treat a spectrum case as ± (`comboSides`: a combination holding one gets max/min sides), and the NBC generator adds 100/30 directional groups. The export writes `eigen`, `modalProperties` and one `responseSpectrumAnalysis … -mode m` per mode; OpenSees parses `-scale` but never applies it, so a scale ≠ 1 is written as a `-factor` copy of the series under a fresh tag, removed afterwards (`scaledSpectrum`).
- Stage semantics follow OpenSees: a gravity block that holds loads freezes its patterns (`loadConst -time 0`); a pushover holds nothing, so consecutive pushovers on one pattern form a cyclic protocol (Carapace continues the load factor). `ModifiedNewton` reuses the tangent from the start of each step. A 2D fiber member honours `Corotational`; `PDelta` on fiber members and `sp` are warnings.
- Material Preview (`MaterialPreviewOverlay`, `lib/carapace/materialPreview.ts`) drives Carapace's
  `createMaterialProbe` (unit zero-length spring, prescribed strain) through a load protocol
  (`lib/materialPreviewProtocol.ts`) and charts strain vs stress. Points are committed in one store update.
  See `docs/carapace-material-preview-handoff.md`.
- Section Preview (`sections/SectionResponsePanel`, `lib/carapace/sectionPreview.ts`; the section editor's Response tab, or `SectionPreviewOverlay` from a
  selected section / member card) runs a fiber section through a curvature (held axial load, about z or, in 3D, y) or axial-strain protocol in a
  real Carapace session: two coincident 2D nodes joined by a `zeroLengthSection`, one displacement-control stage per protocol leg, so material
  history carries through cyclic loading. Patches and layers become fibers in `lib/sections/fibers.ts` (circ/quad patches and layers included).

---

## Schema System

Forms and OpenSeesPy codegen derive from declarative `ArgDef` schemas (`types/schema.ts`,
`lib/commandSchemas.ts`); there is no per-command UI code. `SchemaFormField` renders the tree
(int/float/str, vec, flag, choice, idlist); fields with no schema default start blank.

- `src/app/generated/commandSchemas.generated.ts` is generated from the OpenSeesPyDoc RST:
  `npm run schema:extract` then `npm run schema:build` (see README). Curated uniaxial defaults and
  optional-arg overrides live in `scripts/uniaxial-material-defaults.json`. Prefer fixing the generator
  inputs over hand-editing generated output (if you must patch it, mirror the change in the generator). `npm run schema:check` fails if the
  committed file differs from what the generator produces.
- `scripts/schema-patches.json` holds corrections the docs can't express, applied at build time (`command` or `command/Type` → wholesale `args`,
  vec `length` (number, `ndm`, `ndf`, or `{ref, times}` = counted by an earlier arg), `kind`, `word`, and per-arg `ndm: 2|3`). Each carries a `_why`. The build also merges a
  command's several doc signatures into one ordered list and renames repeated arg names (`eleOnlyEles`) so a values bag can hold them all.
- `lib/templates.ts` provides starter models; their material `args` must use schema names.

---

### ndm-specific layouts

Some commands take different arguments in 2D and 3D (`section Elastic`: `E A Iz [G alphaY]` vs `E A Iz Iy G J [alphaY alphaZ]`; `elasticBeamColumn`: `A E Iz transf` vs
`A E G J Iy Iz transf`). An `ArgDef` may carry `ndm: 2 | 3`, and `getAvailableSchemas(ndm)` returns schemas resolved to that dimension (memoized), so forms,
decode and encode only ever see a plain list. Elements get their layout from `commands/tables.ts` (`elementArgs(spec, ndm)`); the element form is checked
against it in `ndmLayouts.test.ts`. Tag the arg, don't branch on `ndm` in UI or codec code.

---

## UI Layout

| Alias      | Component(s)                                   | Description |
|------------|------------------------------------------------|-------------|
| ribbon     | `ribbon/Ribbon`, `ribbon/commands.ts`, `ribbon/keymap.ts`, `ribbon/FileDialogs` | The app's menu and toolbar: File / Model / Edit / View / Results tabs of grouped commands. Commands come from one table in `commands.ts` (`COMMANDS`, each with its `op`, default `hotkey`s and optional `keytip`); the ribbon, hotkeys, key tips, palette (Ctrl/⌘+K), context menu and Keyboard shortcuts dialog (Ctrl/⌘+/) all read it. The View group (views + story picker) is the first group on Model, Edit, View and Results; on all but View it is condensed (`grid: true`: a row of small icon buttons over the story picker, one large button high) |
| left panel | `ModelPanel` / `AnalysisPanel` (`AppShell`)    | Model entities and analysis blocks; toggled by `activePanel` |
| right      | `CommandForm`, `MaterialDialog`, `sections/*`  | Schema forms, material picker/preview, fiber section editor |
| bot menu   | `ActionBar`                                    | Status, zoom, cursor coords |
| viewport   | `Viewport` + `components/r3f/*`                | 3D model and results scene (nodes, elements, supports, loads, gridlines, levels, deformed shape, force diagrams) |
| results    | Results ribbon tab, `ResultsPanel` (`ResultsDisplaySettings`), `ResultsViewportOverlay`, `plot/*` | The ribbon picks the case (and "Case only"), result type, stud-wall mode, step and display toggles; the right panel's Results tab holds the display settings (scale, contour, modes, playback), the stud-wall tables and the data tables, and opens when a run finishes; `ResultsViewportOverlay` runs playback and the mode readout |
| overlays   | `MaterialPreviewOverlay`, `PlotOverlay`        | Floating panels over the viewport |

Keyboard (`lib/hotkeys.ts`, `ribbon/keymap.ts`, `ribbon/keyTipsState.ts`): one window dispatcher (`useHotkeyDispatcher`, mounted by the
ribbon) runs the keymap (command defaults plus the user's changes, `userKeymap` in the store, kept in local storage) and the few bindings
components register (`useHotkeyRegistry`). Chords are `mod+alt+shift+key` (`mod` = Ctrl or ⌘), letters and digits by physical key. A bare
or Shift/Alt + printable key is a **viewport** key (ignored while a dialog, menu or key tips are open); `mod` and named keys are global;
neither fires in a text field. Tools and fly mode consume their own keys first (capture listeners). Every ribbon item, custom controls'
parts included (`CUSTOM_PARTS`, registered with `useKeyTipAction`), has a key tip: tap Alt or press `/`, then the tab's letter and the
item's (`Alt E C` = Edit › Copy; a tab over 26 items gives the rest two letters). `keyboard.test.ts` requires full key-tip coverage, unique
chords and no browser-reserved defaults; `ops.test.ts` requires a command for every non-internal op. Repeat last (Ctrl/⌘+.) reruns the
last model op on the current selection.

Views (`viewMode` in the store, `lib/editor/viewSlice.ts` / `viewCamera.ts`): 3D (perspective or orthographic; perspective can fly, `flyMode`, `components/r3f/FlyControls.tsx`: WASD/QE, right-drag look, orbit target handed back on exit), a story plan or a grid elevation
(orthographic, pan/zoom only). A plan or elevation filters the model before the scene index is built, so hidden objects are neither drawn nor
pickable and results draw on the slice. A plan shows the story above as dashed ghosts (`GhostElements`).

Extruded view (`viewSettings.extruded`, `components/r3f/Extruded.tsx`, `lib/editor/memberShape.ts`): members swept at their section outline
(fiber sections, via `sectionOutline`) or a nominal one (an elastic member's equivalent rectangle from A, Iy, Iz; a square of area A for elastic sections and trusses; an elastic member deeper than it is long, a stiff arm, as a thin bar; point-fiber sections with no patches as the box around their fibers), one `InstancedMesh` per
outline, oriented by the scene index's member frames, level members drawn hanging from their axis (top face on the node line; drawing only); shells as slabs of thickness `h`; stud walls as their framing (`lib/editor/wallFraming.ts`: studs, built-up posts, plates, jacks, headers, sills, rim, subfloor, see-through sheathing; sized from the wall's lumber framing). Displaced results stay as lines.

Drawing (`activeTool` in the store; `components/r3f/ToolLayer.tsx`, `components/DrawOptions.tsx`, `lib/editor/draw.ts`, `snap.ts`,
`properties.ts`): tools emit ordinary `ModelWrite`s through `DrawBatch` (merges coincident nodes, reuses a `geomTransf` with a matching
`vecxz`) inside the `draw.*` operations (`lib/ops/draw.ts`; a tool gathers the points and runs one op, all stories included, as one undo step; previews stay in the tool). Frame properties are derived from the elements (element type + args minus
`transfTag`), never stored. While a tool is active, scene clicks don't change the selection. Edit operations (`lib/editor/edit.ts`: move, copy/replicate, mirror, divide, merge, load writes) run from the Edit tab through `EditDialog`, which gathers the `edit.*` / `assign.*` op's parameters (prefilled from its last run) and runs it; the shell tool meshes grid cells (`cellAt`, `meshQuad` in `snap.ts`); Edit > Mesh re-meshes selected shells (`lib/editor/meshShells.ts`, geometry in Carapace's `subdivideShells`: n × n or a target size, ShellMITC4 quads or triangles (`triElement`: ASDShellT3 by default, or ShellDKGT), a triangle first split into three quads; structured, with breakpoints carried across shared or partly shared edges so selected neighbours conform; `connect` adds breakpoints where nodes lie on a shell or members cross or lie in it and splits those members; hanging nodes on unselected neighbours are reported). Right-clicking the viewport (select tool) opens `SceneContextMenu` (R3F layers mark the hit with `menuHandler`, `r3f/sceneMenu.ts`); selection helpers (similar, by type/property/material/story, in view, invert) live in `lib/editor/selectBy.ts`, exposed as queries in `lib/ops/select.ts`; previous selection in `previousSelection`. A selection of several objects shows `SelectionPanel` (reassign property, supports, delete) in place of the command form. Model › Tables (`ModelTablesDialog`, non-modal and draggable) shows the model as editable tables (`lib/modelTables.ts`: `tableView` rows and columns in base units, `applyTableEdits` / `deleteTableRows`, `pasteEdits` for a tab-separated block: from the id column rows go by id, elsewhere down from the cell, adding rows past the end, new rows copying the row pasted on); every cell edit, paste or delete is one `table.edit` op, failed rows reported as warnings. Row squares select the rows' nodes or members in the viewport, the viewport selection picks the node and member rows, and Selection only filters any table to rows touching the selection.

Scene style (`lib/sceneStyle.ts`, `useSceneStyle`; View › Appearance, `SceneStyleDialog`): every viewport colour, opacity, the label text scale, the symbol scale (node markers, supports, reactions, spring glyphs, nodal load arrows), the contour colour map (`COLOR_MAPS` in `lib/shellContour.ts`, classic FEM rainbow by default, `ColorMapSelect`) and the interface theme (`UI_THEMES`: shadcn light or `.dark` with tinted background surfaces only, applied by `AppShell`) live there, with presets (`SCENE_PRESETS`: Light, Dark (VS Code), One Dark, Solarized Light / Dark) setting the theme and scene colours together; neutral label colours are mapped to the style's label colours in `SceneLabels`; with the user's changes as overrides in local storage (an app preference, not saved in projects); a layer reads them from the hook, never a literal (set a material's colour or opacity in an effect so a change doesn't rebuild buffers; `SceneLabels` applies the text scale).

Viewport performance rules: the canvas renders on demand, so anything that changes what is drawn outside React props must call
`invalidate()` (store changes and `DisplayBuffers` already do). Draw many small things batched: one `useSegmentLines` /
`InstancedMesh` per layer recomputed on `useCameraChange()`, labels through `SceneLabels` (a cached glyph atlas, one instance per glyph or box, one draw call per layer, placed on the GPU and depth tested so the model hides them; `lift` pulls a label toward the camera by some pixels so one inside a member still shows); never an `<Html>` (except an interactive tooltip), drei `<Line>` or
`useFrame` per item, and never drei `<Text>` (its SDF generator loses the WebGL context).

PDF underlays (`types/underlays.ts`, `lib/underlays/`, `components/r3f/Underlays.tsx`, `UnderlaysDialog`): drawing sheets drawn under a level's plan (layout, like grids: not in the model or undo). pdf.js is lazy-loaded; PDF bytes live in their own IndexedDB store keyed by SHA-256 and are never embedded in saved projects (the `layout` directive references them; a missing file shows a placeholder and a relink action). Plan: `docs/pdf-underlay-plan.md`.

Displaced stud walls are drawn between their bottom and top chords (`sceneIndex.ts`: `WallChords`, `wallPoint`; a bearing wall's bottom runs through the nodes it stands on), and a joist floor's outline through the wall-top and beam nodes on its edges, so neither cuts straight between corners.

Section cuts (`lib/sectionCuts.ts`, `SectionCutsPanel` in the Results panel, `sectionCuts` in the store, saved in the `report` directive; drawn by `r3f/SectionCutsLayer.tsx`, shown by `viewSettings.showSectionCuts` or while the tool is active) are drawn with the Section cut tool (Results › Cut, or Draw cut in the panel) as a two-click line in a view (`drawnCut`): a plan line cuts vertically through every story, a line in a grid's elevation cuts square to it within that grid's slab (`toward`, `depth`), a 2D line through the plane out of the screen; the positive side is left of the line as drawn. Older files may hold whole planes (`level`, `x`, `y`). A cut reports the force the positive side applies across it: frames and trusses cut where they cross (end forces plus member load), shells along their edges, each on its centroid's side (recorded nodal forces, exact), or through their interior from the stress resultants (`shells: 'interior'`), stud walls across their height by their pier forces. `planCut` fixes what a cut crosses and the columns it reads; the plot's `cut` channel evaluates it at every step. The member detail panel (`MemberDetailPanel`, `lib/memberDetail.ts`, `memberDetailId` in the store; Results ribbon Member, or the context menu) charts N, V, M (Vz, My, T in 3D) and local deflection along one beam-column, with a station cursor. Hovering an element while results are shown (`r3f/ResultHover.tsx`; handlers attached only then) shows its end forces, or a stud wall's pier forces and the member nearest the pointer. Results live in IndexedDB (`lib/resultsStorage`), read per step for display (`useResultsSource`,
`stepFrames`); "This case only" (`resultsView.caseOnly`, `useCaseBase`, `StepFrameSource.getSince`) shows each step's change since the end of the previous stage (a load case on what was held) in the scene, reactions and wall tables, keeping a wall's member counts and positions; autoscale and extrema still use totals; 2D models render in the XY plane. Load combinations and envelopes (`types/combos.ts`, `lib/combos.ts`, `CombosDialog`, saved in the `report` directive as `comboSet`) are picked in the ribbon's case list (`resultsView.combo`): a combination is Σ factor × each static case's change over its stage (last step minus the stage's initial row), an envelope the value-by-value max or min of combinations, by superposition (approximate for nonlinear cases); `useResultFrame` is the one place views read a row (step, case only, or combination), and the NBC 2020 Table 4.1.3.2.-A generator works from each case's load type (guessed from its pattern names).

---

## Saved projects (`File > Save .py… / Open .py…`)

`lib/project/`: `serializeProject` writes the OpenSeesPy script (same `scriptCalls` pipeline as `exportScript`, with `annotate`) plus `# @pysees` JSON directives; `parseProject` reads it statically and
restores the whole authored project through the store's `loadProject`. Directives: `project` (version, ndm/ndf, id counters), `layout` (grids, levels), `report` (saved plots), `display`, `entity`
(pattern names, section templates, constraint ids), and `begin … end` blocks: `analysis` (the authored analysis command; the lowered calls between are skipped, so metadata is authoritative for analysis, disabled commands keep an empty block)
and `generated` (shell pressure / ShellDKGT self-weight, beam mass conversion for earthquakes, `misc`; header = authored definition, enclosed lines skipped even if hand-edited). Commands outside blocks stay authoritative.
Analysis is saved through the cursor. Any directive or required-command error blocks opening (`project` stays unset). Files without the header go through the model-only importer. Tcl export is unannotated. Tests: `lib/project/project.test.ts`.

---

## Exporting to OpenSees

`lib/exportScript.ts` renders the model and analysis history to an OpenSeesPy script
(`File > Export .py`); renderers go through the same schemas as the forms. Tcl export and a tidier
download flow are planned. Importing recorder output from an external OpenSees run is a possible
future path, but the primary results path is Carapace.

---

## Script import / export (OpenSeesPy and Tcl)

One command layout, read by everything. Tcl and OpenSeesPy share a positional argument sequence, so the language-specific code is only syntax.

```
.tcl / .py text ─► scriptImport/{tcl,python}.ts ─► Tok[] ─► commands/decode.ts ─► ModelWrite ─► Model
Model ─► commands/encode.ts ─► Call[] ─► commands/print.ts ─► .py / .tcl text
```

- `commands/grammar.ts`: `decodeArgs` / `encodeArgs`, the inverse pair over a schema's `ArgDef` tree (generated schemas and the forms). A bare
  `-flag` is `values['-flag'] = true`; a flag with values is emitted only when those values exist, never dangling.
- `commands/tables.ts`: layouts the generated schemas can't express (elements, fiber-section children, eleLoad component order), used by both directions.
- `commands/decode.ts` / `encode.ts`: per-command mapping between positional tokens and entities. Add a command here once; import, export and Tcl follow.
- `commands/print.ts`: the only place that knows Python vs Tcl syntax (`ops.` prefix, `{}` bodies, `BasicBuilder`). Deterministic.
- `scriptImport/`: a **static** reader, never an interpreter. It substitutes constants (`set L 6`, `L = 6`) and arithmetic (`expr`, `math.*`);
  `for`/`if`/`proc`/`def` are reported and skipped. Model building only: analysis commands are ignored with an info diagnostic. Unsupported
  elements/commands are diagnostics, not silent drops. `File > Import` (`ImportScriptDialog`) replaces the model via `initModel`.
- Shell pressure has no OpenSees equivalent: `encode.ts` expands it into per-node `load` commands (`lib/shells.ts` holds the consistent integral, a copy of Carapace's) and `-selfWeight` is exported with the sign OpenSees uses (negated). Pressure fixtures are therefore excluded from `roundtrip.test.ts` and from the element-force comparison. A `ShellDKGT`'s self-weight is expanded the same way (OpenSees doubles it). Shell stress resultants are recorded as `shell:<tag>` columns (see `docs/shell-plan.md`, Results format) and drawn by the `contour` result type (`lib/shellContour.ts`); Contour lines (`resultsView.contourLines`, `ContourLinesLayer`) draw iso-lines at a round interval (`contourLevels`: 1, 2, 2.5 or 5 × 10ⁿ, 10–20 pieces; `isoSegments`), and with Values on the value under the pointer shows (`ShellSurfaces`, interpolated over the hovered triangle).
- Exported scripts must be accepted by real OpenSees. `ElasticBeamColumn` is unknown to OpenSeesPy (it needs `elasticBeamColumn`) and `Truss`
  needs its area; `opensees.test.ts` runs every export in the repo's `.venv`. This OpenSeesPy build has no Tcl interpreter, so Tcl is covered by
  the cross-language round trip and golden files only.

Tests (`npm test`): `grammar.test.ts` round-trips every generated command variant and requires none to be ambiguous (fix the schema in `schema-patches.json`, don't
allowlist); `schemaPatches.test.ts` runs real calls for each patched command through the schema and real OpenSees; `roundtrip.test.ts` (export → import → equal model, in both languages);
`golden.test.ts` (checked-in exports in `commands/__golden__/`, update with `vitest -u` only for intended changes); `opensees.test.ts`;
`carapaceVsOpenSees.test.ts` runs every **verification case** (`lib/verification/cases.ts` + `newCases.ts`, run by `verify.ts`) in Carapace (the bundled wasm, loaded in Node) and in real OpenSees from the exported script, and requires displacements, reactions, element forces and shell resultants (velocities and accelerations on transient steps; frequencies and full mode shapes for modal cases) to agree step by step (relative tolerance `RTOL` 1e-5 against each quantity's largest OpenSees value; observed ~1e-6). A case with a documented formulation difference (P-Delta, shell mass, non-zero initial ground acceleration, corotational end shears) carries a looser `rtol` with its `why`, optionally for some `quantities` only; never loosen one to make a case pass. Exported shell pressure (and ShellDKGT self-weight) is added back to OpenSees' element forces before comparing (`shellPressureAdjust`). Cover a new element, material or analysis option by adding a case (model, plots, screenshot framing, Carapace `sources`) plus its description in `src/marketing/verification/content/<id>.md`. `carapace/unsupported.test.ts` requires a diagnostic for each unsupported input. Stud walls, diaphragms and joist floors are not compared (their export is an elastic-shell approximation).
- **Verification page** (`/verification`, `src/marketing/verification/`): the same cases for people. `VERIFY=1 npx vitest run src/app/lib/verification/generate.test.ts` (after committing case changes: pages link the case at the recorded commit) writes `src/marketing/verification/data/*.json` (metrics, downsampled plots, engine versions) and `public/verification/<id>.py` / `<id>.pysees.py`; then `node scripts/verification-screenshots.mjs` (dev server running) captures `<id>-model.webp` / `<id>-result.webp`. It refuses an OpenSeesPy other than `requirements-verify.txt`'s pin and a wasm that differs from `src/app/carapace/wasm/build-info.json` or has no release. `freshness.test.ts` fails when the data no longer matches the cases, the wasm or the pin. `/studio?open=<same-origin path>` opens a project (`OpenFromUrl`). Comparisons with commercial software stay internal, in `docs/etabs/` (not on the site): `docs/etabs/transfer-slab/README.md` compares a transfer slab with ETABS (builder and test in `lib/verification/etabs/`).
Element force responses differ by element (`elementForceRecorders` in `analysisBlocks.ts`): OpenSees `force`
is global, so beams export `localForce` to match the local N/V/M PySees shows; trusses and zero-length elements report global forces and keep `force`; a group mixing shell types gets one file per type (rows of a file must have one width per element).

---

## Units

Carapace and OpenSees are unitless; the **model is stored in one consistent system** (`ModelConfig.units`: a length, force and time unit, chosen at init and fixed; absent = unitless model). Display units are presentation only (`unitPrefs` in the store, saved in the `display` directive; base units in the `project` directive): values convert at the UI boundary and are never stored converted.

- `lib/units/units.ts`: categories are dimensions as exponents of [L, F, T] (stress = F/L², mass = F·T²/L, ...). A category follows the displayed length/force/time ("auto", named when an alias matches exactly: kip/in² → ksi, N·s²/mm → t) until set explicitly. `makeUnitContext(base, prefs)` gives `toDisplay` / `fromDisplay` / `parse` (typed `4 ft`); `useUnits()` is the hook. Inactive (unitless) contexts convert and label nothing.
- `lib/units/quantities.ts`: `ArgDef.qty` tags, applied from `QTY_RULES` (keyed `fn` or `fn/Type`, then arg name) by `tagQuantities` inside `getAvailableSchemas`. An untagged arg is dimensionless and shows no unit. `units.test.ts` fails if a rule names an arg that no schema has. Section fiber/patch/layer args (custom editor) are not tagged yet.
- Per-DOF vecs use `dofForce` / `dofMass` (translational for the first ndm entries); `sp` uses `dofValue`.
- A uniaxial material has a `usage`, `stress-strain` (default; fibers, trusses) or `force-deformation` (springs), fixed at creation (form-only key `__usage`, saved in an `entity` directive). Its args are tagged by role (`mStress`, `mStrain`, `mModulus`) that the usage resolves to units. `MaterialPicker` filters by usage and `validateSchemaResult` rejects a mismatch.
- Field edits write back only when the text changed (no float drift), snapped to 12 significant digits.
- Planned: export with a unit prelude and `value*unit` tokens, results/plot conversion, section editor, templates/AISC/ground-motion conversion.

---

## Key Constraints

- Analysis is in-browser via Carapace; no OpenSees runtime, local agent, or server compute.
- ndm/ndf immutable after init.
- App-managed IDs for all entities.
- Anything the Carapace compiler can't yet express must surface as a compile diagnostic, not silently degrade.
- Exported scripts must remain valid OpenSeesPy.
- Results never enter the model or analysis history; they are derived and discarded when either changes.
- Scripting (`docs/SCRIPTINGPLAN.md`) is deferred.
- LLM integration (tool adapter over the operations registry in the tab, a user-run `pysees-mcp` bridge paired with the tab over localhost, in-app assistant; `docs/llm-integration-plan.md`) is deferred. Until it lands, the no-local-agent rule above stands.
