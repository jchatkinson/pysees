PySees is a web-based GUI for building, running, and postprocessing structural models. Analysis runs
**in the browser** on Carapace, a Rust finite-element engine compiled to WebAssembly (sibling repo
`../carapace`, bundled here as `src/app/carapace/wasm`). OpenSees is optional: the user exports the
model as an OpenSeesPy (`.py`) or Tcl (`.tcl`) script and runs it themselves. The app never talks to a
local OpenSees process.

Paths below are relative to `src/app` unless they start with `src/`, `scripts/`, `docs/` or `public/`.

---

## IMPORTANT NOTES

- Do not build pysees or run the pysees dev server unless specifically asked.
- Use standard shadcn components (Base UI flavor, not Radix) and architecture wherever possible.
- Keep code compact. Do not newline every property of a JSX element or object literal.
- When a task has an unclear outcome, ask for more information.
- 2D/3D, not "planar"/"spatial", in prose and docs.

---

## Tech Stack

Vite, React, TypeScript, Zustand (`src/app/store/useAppStore.ts`), Three.js via @react-three/fiber +
drei, shadcn/Base UI + Tailwind v4, recharts (charts), TanStack Table, react-router.
Carapace wasm runs in Web Workers; each run writes a Carapace results store to OPFS, read by a results worker.

Routes: marketing pages (`src/marketing`) and the app at `/studio` (`AppShell`), accessible without an account.

---

## Core Concept

The user builds a parametric model; everything downstream is derived from it.

```
Model (entity maps)  ─┬─► 3D viewport (r3f)
AnalysisHistory      ─┼─► compileInputV1 ─► Carapace wasm worker ─► results store (OPFS) ─► results viewport / plots
                      └─► exportScript ─► OpenSeesPy .py / Tcl
```

- **Model** (`types/model.ts`): maps of typed entities (nodes, materials, sections, geomTransfs,
  beamIntegrations, elements, fixes, mpConstraints, timeSeries, patterns, regions, misc) plus
  `nextIds`. Edited only through **operations** (below); undo/redo is a stack of labelled snapshots
  (`modelPast`/`modelFuture`, `{ label, model }`). IDs are app-managed.
- **Operations** (`lib/ops/`, `docs/operations-registry-plan.md`): every change to the project (model, analysis history, grids/levels/underlays,
  combos, section cuts, saved plots; new/open/import/templates) is a named, typed, pure `OpDef` in `lib/ops/registry.ts` (`OPS`), applied to a
  `ProjectState` (`apply(ctx, params) → { project, selection, refs, output, diagnostics, message }`; no store, React, DOM or IndexedDB). The
  store's one entry point is `runOp(id, params?)` (also exported from `store/useAppStore.ts`): it validates, applies by the op's history policy
  (`snapshot` = one labelled undo step, `cursor` = analysis cursor, `replace` = new project resets results/selection/view/undo, `none`), applies
  the op's selection intent, and shows its message or first error in the status line; errors change nothing. Without params an op runs on its
  `defaults` (the selection) when `enabled`. The store has no other project-mutating actions: components gather input and call `runOp`. Add a
  change as an op (with a headless test in `lib/ops/ops.test.ts`), not as a store action. Selection reads are pure queries (`lib/ops/select.ts`).
  Effects stay outside ops: running/cancelling Carapace, clearing stored results, file pick/download (`lib/fileActions.ts`), PDF storage.
- **AnalysisHistory** (`types/analysisCommands.ts`, `types/analysisSequence.ts`): authored analysis commands, with cursor undo/redo.
  `lib/analysisBlocks.ts` defines blocks that lower to stages/recorders; `lib/compileAnalysisSequence.ts` turns them into stages: static
  (gravity, pushover), modal (eigen), response spectrum, transient (ground motion, Rayleigh or modal-anchor damping) and reset.
- `ndm` (2|3) and `ndf` are fixed at init (`InitModal`); changing them means a new model.
- Editing the model or analysis history invalidates stored results (store subscription clears them).
- **Analysis model** (`lib/analysisModel.ts`, `withAnalysisModel`): what the compiler, the exporter and the results view (`useResultsModel`)
  work on, **derived from the model each time and never stored** (cached per model). It applies auto meshing of members and `area` objects
  (`lib/autoMesh.ts`, `lib/areas.ts`, geometry in Carapace's `meshAreas`; pieces carry `meshOf`, picking selects the object via `objectOf`;
  `docs/auto-mesh-plan.md`), soil springs (`lib/soilSprings.ts`, `docs/soil-springs-plan.md`), the mass source (`lib/massSource.ts`,
  `massSource.set`), joist-floor support lines (`lib/joistFloors.ts`), floor diaphragms over a floor area's mesh
  (`args.diaphragm`, `lib/floorDiaphragms.ts`) and the nodal loads of `lineLoad` / `diaphragmLoad` pattern children (`lib/lineLoads.ts`). `meshAreas` is called synchronously: the studio opens only once the
  wasm is loaded, and `src/test/setupCarapace.ts` loads it for every test file. Saved projects keep only what was authored: derived nodes,
  elements, materials, masses and sections go in `generated` blocks.

---

## Carapace pipeline

- Carapace runs 2D (ndm=2/ndf=3) and 3D (ndm=3/ndf=6) models: `ElasticBeamColumn`, `ElasticTimoshenkoBeamColumn` (OpenSees
  `ElasticTimoshenkoBeam`), `DispBeamColumn` (fiber, with `-GJ` torsion in 3D), `Truss`, and 3D `ShellMITC4` / `ShellDKGT` with
  `ElasticMembranePlateSection`; 3D `Corotational`, zero-length and `forceBeamColumn` are diagnostics. End releases and rigid end offsets
  (`geomTransf -jntOffset`) compile to the beam tables' `releases` / `jointOffsets` rows (`lib/memberEnds.ts`; assigned by `assign.releases` /
  `assign.offsets`, `lib/editor/memberOffsets.ts`); offsets live on a transformation of their own (`transfWithOffsets`, never reused by drawing).
  Multi-point constraints (`equalDOF`, `equalDOF_Mixed`, `rigidLink`, 3D `rigidDiaphragm`) compile to constraint tables (`compileConstraints`)
  and the export switches to `constraints('Transformation')`; a 2D `rigidDiaphragm` is an error, as in OpenSees.
- **3D models are Z-up** (plan is X–Y, levels rise in Z); 2D models are in the XY plane, Y up. A beam's local axes come from its
  transformation's `vecxz` (`lib/memberFrame.ts`, OpenSees rule: `y = vecxz × x`, `z = x × y`); loads, deformed shape and 3D force diagrams use them.
  `assign.localAxes` (`lib/editor/memberAxes.ts`) turns members about their length (an angle from the default, or a `vecxz`) by giving them a
  transformation with that `vecxz`, and re-expresses their uniform beam loads so they keep their global direction.
- `lib/carapace/compileInputV1.ts` compiles Model + sequence into `CarapaceInputV1` (`types/carapaceInputV1.ts`, mirrors Rust `input_v1` in
  `../carapace/wasm-bridge`), returning diagnostics for anything unsupported. Material/section arg names are the **schema** names (lowercase,
  e.g. `fy`, `e0`, `epsU`), not OpenSees doc capitalisation.
- **Wood frame (Carapace-only elements)**: stud walls (`studWall`, `lib/studWalls.ts`, `StudWallCard`, `drawStudWall`; lumber in `lib/lumber.ts`,
  bearing walls' `base` stations from `wallBaseNodes`, Carapace `docs/stud-wall-bearing.md`), flexible diaphragms (`diaphragm`,
  `lib/diaphragms.ts`) and joist floors (`joistFloor`, Carapace's `JoistFloor` element, Carapace `docs/plans/joist-floor-element.md`;
  `lib/joistFloors.ts` derives support lines and standing nodes each compile, never stored; `FloorCard`). A `floorLoad` must name a joist floor
  (else a compile error). OpenSees has no such elements: the export approximates walls and diaphragm bays as elastic shells with a warning
  (`lib/studWallExport.ts`) and writes joist floors as their joists (`lib/joistElements.ts`, solved with `UmfPack`). Templates:
  `lib/studBuildingTemplate.ts` and the BC Rowhouse (`lib/rowhouseTemplate.ts`, `docs/rowhouse-template.md`: the stud-wall test case, with its
  known gaps). Results: the Wood frame mode (`resultsView.wallResults`; `lib/studWallPierForces.ts`, `lib/studWallTakedown.ts`).
- Recorders compile to Carapace **bulk** recorders (one per node quantity and per element table); `rowLayout` maps their values onto PySees'
  row, which keeps OpenSees' recorder layout (`recorderPlans`). `lib/resultsStorage/recorderRows.ts` builds rows from advance() samples (the
  verification runner); browser runs build them from the store.
- **Results store** (Carapace `docs/results-store.md`; native and browser runs alike): step records, row chunks, 64-column tiles and per-stage
  summaries. `workers/carapaceWorker.ts` attaches the wasm session's store writer to the run's OPFS folder (`pysees-runs/<runId>`, sync access
  handles; `lib/resultsStore/opfs.ts`) with the run's layout (`pysees.json`, `runInfo.ts`) and project (`project.pysees.py`), advances in chunks
  (cooperative cancel) and checkpoints every second. `workers/resultsStorageWorker.ts` reads stores (`lib/resultsStore/reader.ts`) as PySees
  rows (`storeRun.ts`): frames for a step, tiles for histories, summaries for whole-stage extents and case changes (no scans). The newest 5
  runs are kept (Results › Runs, `RunsDialog`; Open results folder reads a `carapace run --store` folder in place). Client side:
  `lib/carapace/carapaceWorkerClient.ts`. Store state: `carapaceRun`.
- **Progress**: Carapace's progress record (wasm `progress()`, native `run --progress`) every 250 ms; `lib/carapace/runProgress.ts` folds it
  into a run fraction, smoothed rate, time left and convergence history (`RunProgress.tsx`: status bar, details, Show latest step;
  `runAttention.ts`: tab title, finish notification). Showing a run bumps `resultsEpoch` so results views reopen it (a running store grows).
  Results › Run options (`RunOptionsDialog`, `lib/carapace/runOptions.ts`; `runOptions` in the `display` directive): precision, steps kept
  of time-history stages (per-stage `recordEvery`), native threads, with a size estimate.
- **Native runs** (`docs/native-run-and-bridge-plan.md`): the companion `pysees-mcp` (`bridge/`; pairing, channels and testing in
  "Companion, MCP and connections" below) runs `carapace run --store` children in run
  folders (`<root>/runs/<id>/`), which outlive the tab and the companion. Tab side: `lib/companion/` (client, protocol shared with
  `bridge/`), Results › Run natively (`runNative` / `followNativeRun`), native runs (`native:<id>`) read by the results worker over the
  companion's data socket (`companionSource.ts`) and listed in Results › Runs. A native run needs the bundled wasm's release, or for dev
  builds its commit (`carapace version`'s `commit` against `build-info.json`). Tests: `bridge/test/` against a fake `carapace`;
  `CARAPACE_BIN=<carapace> npx vitest run src/app/lib/carapace/native` runs the verification cases natively against the wasm.
- Large-model timings: `PERF=1 npx vitest run src/app/lib/perf` (`towerTemplate`; `TOWER=stories,baysX,baysY,mesh`, `DUMP=file.json` for the native CLI).
- The bundled wasm is a Carapace **release** (`scripts/fetch-carapace.sh <tag>`: a GitHub release asset made by Carapace's `release.yml` on a
  `vX.Y.Z` tag; checksum checked; `wasm/build-info.json` records release, commit, checksum), then regenerate the verification page.
  `scripts/build-carapace.sh` (`npm run wasm`) is for working on both repos at once (`release: null`); the verification generator and
  `freshness.test.ts` refuse such a build.
- Response spectrum: Carapace's `responseSpectrum` stage records one step per mode; PySees combines them by CQC or SRSS at view time
  (`lib/spectrum.ts`, `useSpectra`), and combinations treat a spectrum case as ± (`comboSides`). OpenSees parses `-scale` but never applies it,
  so the export writes a scaled copy of the series (`scaledSpectrum`).
- Stage semantics follow OpenSees: a gravity block that holds loads freezes its patterns (`loadConst -time 0`); a pushover holds nothing, so
  consecutive pushovers on one pattern form a cyclic protocol. `ModifiedNewton` reuses the tangent from the start of each step.
- An earthquake block recovers failed steps unless switched off (`recovery`, `RECOVERY_FALLBACKS` in `lib/analysisBlocks.ts`): Carapace
  retries the step with Newton, Krylov and a line search (skipping the block's own algorithm), then takes it in pieces that halve on
  failure and double after two successes, the next step starting at the size the last ended with (`maxHalvings`, default 8; `maxFailedAttempts` per step, default 60);
  the export writes the same loop (`analyzeRecovery` in `lib/commands/print.ts`), which the importer skips. `KrylovNewton` compiles to
  OpenSees' (tangent formed once per step).
- **Convergence diagnostics** (`docs/convergence-diagnostics-plan.md`, Carapace `input-format.md` § Convergence diagnostics): Results ›
  Run options › Convergence diagnostics (`runOptions.diagnostics`, `withRunOptions` → `header.diagnostics`; high also compiles
  `nonlinearity` bulk recorders kept out of PySees' row, `compileInputV1(…, { nonlinearity })`). `advance` returns between recovery
  attempts (`inStep`): the progress card shows the step under way, the carried piece size, recovered steps, the last failure's verdict
  and the costliest step. Results › Convergence (`ConvergencePanel`, `lib/resultsStore/convergence.ts`, results worker
  `queryConvergenceReport` / `queryNonlinearity`) reads `steps.dat` bits, `attempts.jsonl`, `events.jsonl` and the manifest's totals,
  pre-flight `warnings` and `installState`; Carapace node / `[kind, row]` / material indices map to tags through `pysees.json`
  (`nodeTags`, `elementRows`, `materialTags`). Pre-flight warnings also join the run diagnostics with Select. Staged joints are drawn at
  their partner's displacement at installation (`StoreRun.jointOffsets`).
- Material Preview (`MaterialPreviewOverlay`, `lib/carapace/materialPreview.ts`, `lib/materialPreviewProtocol.ts`) drives Carapace's
  `createMaterialProbe`; `docs/carapace-material-preview-handoff.md`. Section Preview (`sections/SectionResponsePanel`,
  `lib/carapace/sectionPreview.ts`) runs a fiber section through a curvature or axial-strain protocol in a real Carapace session (fibers from
  `lib/sections/fibers.ts`).

---

## Companion, MCP and connections

`pysees-mcp` (`bridge/`, no dependencies) is two things: the **companion** (`pysees-mcp`: native runs for the paired tab) and an **MCP
server** (`pysees-mcp mcp`, stdio) that relays an AI client's tool calls through a companion (a running one, or one it hosts) to the
**paired Studio tab**, which runs them (`lib/llm/storeHost.ts`). The tab defines the tools: a tool change ships with a Studio deploy, a
bridge change with a pysees-mcp release. Plans: `docs/mcp-channels-plan.md` (channels, prompts, versions), `docs/llm-integration-plan.md`,
`docs/native-run-and-bridge-plan.md`; details in `bridge/README.md`.

There are **two channels that never meet** (different ports, token, origins and server name), so both can run at once on one machine:

| | **Production** (`release`) | **Local** (`dev`) |
|---|---|---|
| Studio | `https://pysees.app/studio` (a built Studio) | `npm run dev`: `localhost:5173` or `:5174` (`import.meta.env.DEV`) |
| pysees-mcp | a GitHub release `pysees-mcp-vX.Y.Z` | `bridge/src/main.ts … --dev` from this checkout (Node ≥ 24) |
| Ports / config / runs | 47610–47619, `pysees-mcp`, `~/Documents/PySees` | 47620–47629, `pysees-mcp-dev`, `~/Documents/PySees-dev` |
| MCP server name | `pysees` | `pysees-dev` |
| Pairing | `#pair=` link (printed, or `open_studio`) → one **Connect pysees-mcp?** dialog | automatic: the dev companion writes `pair.json`, Vite serves it at `/__pysees/dev-pair` |
| Questions in the tab | client access only with "Ask me before each new AI client"; replace-model / long-run confirmations only with "Ask me before…" (both under **Agent**, kept in localStorage) | none: clients allowed, confirmations answered yes and logged under **Agent** |
| Carapace for native runs | in the release archive, the one-line installer's folder, or inside `pysees.mcpb` | `--carapace`, `PYSEES_CARAPACE`, PATH, then the installed release copy (wasm is a release) or `../carapace/target/release` (dev wasm) |

A tab pairs only with its own channel (`lib/companion/channel.ts`, `portChannel`); an MCP process relays only through a companion of its
own channel **and build** (`findCompanion`: release = version, dev = commit + hash of the bridge sources), otherwise it hosts its own.
`status` (and the Agent panel) report `versions` (channel, Studio build `__STUDIO_BUILD__`, companion, both Carapaces) and `warnings`
(channel or engine mismatch, a newer pysees-mcp release: the Studio checks GitHub once a day while a released companion is paired).
Undo past an agent's new model / template / import restores the replaced project (`lib/llm/replaced.ts`, IndexedDB per tab, last 3); so
does **Restore** under Agent.

**Testing locally** (any change to `lib/llm/**`, `lib/companion/**`, `components/Agent.tsx` / `Companion.tsx` or `bridge/`):
1. Unit tests: `npx vitest run bridge src/app/lib/llm src/app/lib/companion` (bridge against `bridge/test/fake-carapace.mjs`; tools on
   `MemoryHost`; restore through `storeHost` in `storeHost.test.ts`). A tool or description change needs `vitest -u` for `tools.json` and
   `public/llms.txt`.
2. Once per machine: `npm run mcp:register` registers `pysees-dev` with Claude Code for this repo (local scope; absolute Node path; through
   `wsl.exe` when `claude` is the Windows build under WSL, which cannot run `/home/...` paths). `-- --print` shows the command only.
3. `npm run mcp:doctor`: Node, Carapace against the wasm, which companions answer on each channel, the dev Studio, the dev pairing file.
4. The user's dev server must be running (never start it unasked); open or reload `localhost:5173/studio`. Start a **new** Claude Code
   session in the repo (MCP servers start with the session): call `status` first and check `versions.channel` is `dev`, the companion
   build is this checkout's, and there are no `warnings`. Nothing should ask the user anything.
5. After editing `lib/llm/**` the tab re-sends its tools on hot update (a full reload also does); after editing `bridge/`, reconnect the
   server (`/mcp` in Claude Code) or start a new session. `npm run mcp:dev` runs a dev companion alone (native runs, no MCP client).

**Testing production** (after a deploy or a release): install as a user would (`pysees.app/download/pysees.mcpb` in Claude Desktop, or
`curl -fsSL https://pysees.app/install-mcp.sh | sh` / `irm https://pysees.app/install-mcp.ps1 | iex` and `claude mcp add pysees -- <dir>/pysees-mcp mcp`),
open `pysees.app/studio`, pair through **Connect pysees-mcp?**, then `status` (channel `release`, no warnings) and one native run.
`pysees-mcp doctor` (no `--dev`) checks the release side.

**Releasing pysees-mcp**: bump `bridge/package.json`, push `main`, tag `pysees-mcp-vX.Y.Z`; `.github/workflows/release-mcp.yml` tests the
bridge on each platform, builds the executables (with the Carapace CLI of the bundled wasm's release; the wasm must be a release) and
`pysees.mcpb` (Carapace for every platform inside), and publishes only if every job passes. `pysees.app/download/pysees.mcpb` redirects to
the newest release (`scripts/prerender.mjs` writes `_redirects`; a `public/_redirects` would be overwritten). A Studio-only change needs no
release: released companions (no `channel` field) are read as `release`.

Pitfalls seen in testing:
- The Microsoft Store build of Claude Desktop redirects `AppData` writes by processes it starts (commands run from a Claude session
  included) into `%LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\…`: run installers in the user's own terminal.
- Windows PowerShell 5.1 passes a JSON array down a pipeline as one object (`install-mcp.ps1` reads it through a variable).
- A setting path is expanded (`~`, `%VAR%`, `$VAR`), but reinstalling the extension clears its settings.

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

### ndm-specific layouts

Some commands take different arguments in 2D and 3D (`section Elastic`: `E A Iz [G alphaY]` vs `E A Iz Iy G J [alphaY alphaZ]`). An `ArgDef`
may carry `ndm: 2 | 3`, and `getAvailableSchemas(ndm)` returns schemas resolved to that dimension (memoized), so forms, decode and encode only
ever see a plain list. Elements get their layout from `lib/commands/tables.ts` (`elementArgs(spec, ndm)`), checked in `ndmLayouts.test.ts`.
Tag the arg, don't branch on `ndm` in UI or codec code.

---

## UI Layout

| Alias      | Component(s)                                   | Description |
|------------|------------------------------------------------|-------------|
| ribbon     | `ribbon/Ribbon`, `ribbon/commands.ts`, `ribbon/keymap.ts`, `ribbon/FileDialogs` | File / Model / Edit / View / Results tabs. Commands come from one table (`COMMANDS` in `commands.ts`, each with its `op`, default `hotkey`s and optional `keytip`); the ribbon, hotkeys, key tips, palette (Ctrl/⌘+K), context menu and Keyboard shortcuts dialog (Ctrl/⌘+/) all read it |
| left panel | `ModelPanel` / `AnalysisPanel` (`AppShell`)    | Model entities and analysis blocks; toggled by `activePanel` |
| right      | `CommandForm`, `MaterialDialog`, `sections/*`, `SelectionPanel` | Schema forms, material picker/preview, fiber section editor, multi-selection edits |
| bot menu   | `ActionBar`                                    | Status, zoom, cursor coords |
| viewport   | `Viewport` + `components/r3f/*`                | 3D model and results scene |
| results    | Results ribbon tab, `ResultsPanel`, `ResultsViewportOverlay`, `plot/*` | Case/result/step pickers in the ribbon; display settings and tables in the right panel's Results tab |
| overlays   | `MaterialPreviewOverlay`, `PlotOverlay`        | Floating panels over the viewport |

Keyboard (`lib/hotkeys.ts`, `ribbon/keymap.ts`, `ribbon/keyTipsState.ts`): one window dispatcher (`useHotkeyDispatcher`) runs the keymap
(command defaults plus `userKeymap`, kept in local storage) and the few bindings components register (`useHotkeyRegistry`). A bare or
Shift/Alt + printable key is a **viewport** key (ignored while a dialog, menu or key tips are open); `mod` and named keys are global; neither
fires in a text field. Every ribbon item, custom controls' parts included (`CUSTOM_PARTS`, `useKeyTipAction`), has a key tip.
`keyboard.test.ts` requires full key-tip coverage, unique chords and no browser-reserved defaults; `ops.test.ts` requires a command for
every non-internal op.

Views (`viewMode`, `lib/editor/viewSlice.ts` / `viewCamera.ts`): 3D (perspective, with fly mode, or orthographic), a story plan or a grid
elevation. A plan or elevation filters the model before the scene index is built, so hidden objects are neither drawn nor pickable.
Extruded view: `components/r3f/Extruded.tsx`, `lib/editor/memberShape.ts`, `lib/editor/wallFraming.ts` (drawing only).

Drawing and editing (`activeTool`; `components/r3f/ToolLayer.tsx`, `lib/editor/draw.ts`, `snap.ts`): tools emit `ModelWrite`s through
`DrawBatch` inside the `draw.*` ops (`lib/ops/draw.ts`; one op per gesture, one undo step; previews stay in the tool). Frame properties are
derived from the elements, never stored. Edit operations (`lib/editor/edit.ts`, `lib/editor/meshShells.ts`) run through `EditDialog`, which
gathers the `edit.*` / `assign.*` op's parameters. Context menu: `SceneContextMenu` (`r3f/sceneMenu.ts`); selection helpers in
`lib/editor/selectBy.ts`. Model › Tables (`ModelTablesDialog`, `lib/modelTables.ts`): every cell edit, paste or delete is one `table.edit` op.

Scene style (`lib/sceneStyle.ts`, `useSceneStyle`, `SceneStyleDialog`): every viewport colour, opacity, text and symbol scale, contour colour
map and the UI theme, with presets; user overrides in local storage (an app preference, not saved in projects). A layer reads them from the
hook, never a literal (set a material's colour or opacity in an effect so a change doesn't rebuild buffers).

Viewport performance rules: the canvas renders on demand, so anything that changes what is drawn outside React props must call
`invalidate()` (store changes and `DisplayBuffers` already do). Draw many small things batched: one `useSegmentLines` /
`InstancedMesh` per layer recomputed on `useCameraChange()`, labels through `SceneLabels` (a cached glyph atlas, one draw call per layer,
depth tested; `lift` pulls a label toward the camera); never an `<Html>` (except an interactive tooltip), drei `<Line>` or
`useFrame` per item, and never drei `<Text>` (its SDF generator loses the WebGL context).

PDF underlays (`types/underlays.ts`, `lib/underlays/`, `components/r3f/Underlays.tsx`; `docs/pdf-underlay-plan.md`): sheets under a level's
plan (layout, like grids: not in the model or undo). PDF bytes live in their own IndexedDB store keyed by SHA-256 and are never embedded in
saved projects.

Results views: results live in OPFS results stores (`lib/resultsStore`, queried through `lib/resultsStorage`), read per step (`useResultsSource`, `stepFrames`); `useResultFrame` is the one
place views read a row (step, "This case only" via `useCaseBase`, combination or spectrum). Load combinations and envelopes (`types/combos.ts`,
`lib/combos.ts`, `CombosDialog`) superpose each static case's change over its stage; includes the NBC 2020 Table 4.1.3.2.-A generator.
Section cuts (`lib/sectionCuts.ts`, `planCut`, `SectionCutsPanel`, `r3f/SectionCutsLayer.tsx`), member detail (`MemberDetailPanel`,
`lib/memberDetail.ts`), result hover (`r3f/ResultHover.tsx`) and shell contours (`lib/shellContour.ts`, `ContourLinesLayer`) read through it.

---

## Saved projects (`File > Save .py… / Open .py…`)

`lib/project/`: `serializeProject` writes the OpenSeesPy script (same `scriptCalls` pipeline as `exportScript`, with `annotate`) plus `# @pysees` JSON directives; `parseProject` reads it statically and
the `project.open` op restores the whole authored project. Directives: `project` (version, ndm/ndf, id counters, base units, mass source), `layout` (grids, levels, underlays), `report` (saved plots, combos, section cuts), `display`, `entity`
(pattern names, section templates, constraint ids, PySees-only args), and `begin … end` blocks: `analysis` (the authored analysis command; the lowered calls between are skipped, so metadata is authoritative for analysis, disabled commands keep an empty block)
and `generated` (derived output such as shell pressure loads, auto-mesh pieces, beam mass conversion; header = authored definition, enclosed lines skipped even if hand-edited). Commands outside blocks stay authoritative.
Analysis is saved through the cursor. Any directive or required-command error blocks opening (`project` stays unset). Files without the header go through the model-only importer. Tcl export is unannotated. Tests: `lib/project/project.test.ts`.

---

## Script import / export (OpenSeesPy and Tcl)

`lib/exportScript.ts` renders the model and analysis history (`File > Export .py / .tcl`, `project.export`); renderers go through the same
schemas as the forms. One command layout is read by everything: Tcl and OpenSeesPy share a positional argument sequence, so the
language-specific code is only syntax.

```
.tcl / .py text ─► lib/scriptImport/{tcl,python}.ts ─► Tok[] ─► lib/commands/decode.ts ─► ModelWrite ─► Model
Model ─► lib/commands/encode.ts ─► Call[] ─► lib/commands/print.ts ─► .py / .tcl text
```

- `lib/commands/grammar.ts`: `decodeArgs` / `encodeArgs`, the inverse pair over a schema's `ArgDef` tree. A bare `-flag` is
  `values['-flag'] = true`; a flag with values is emitted only when those values exist, never dangling.
- `lib/commands/tables.ts`: layouts the generated schemas can't express (elements, fiber-section children, eleLoad component order), used by both directions.
- `lib/commands/decode.ts` / `encode.ts`: per-command mapping between positional tokens and entities. Add a command here once; import, export and Tcl follow.
- `lib/commands/print.ts`: the only place that knows Python vs Tcl syntax (`ops.` prefix, `{}` bodies, `BasicBuilder`). Deterministic.
- `lib/scriptImport/`: a **static** reader, never an interpreter. It substitutes constants (`set L 6`, `L = 6`) and arithmetic (`expr`, `math.*`);
  `for`/`if`/`proc`/`def` are reported and skipped. Model building only: analysis commands are ignored with an info diagnostic. Unsupported
  elements/commands are diagnostics, not silent drops. `File > Import` (`ImportScriptDialog`) previews, then replaces the model (`project.init`).
  It also reads a Perform-3D `ECHO.txt` (`lib/perform3d/`, `docs/perform3d-import-plan.md`) and an ETABS `.e2k` (`lib/etabs/`,
  `docs/etabs-import-plan.md`: the whole project, levels, grids, mass source, cases and combinations included; floor diaphragms,
  story loads at the centre of mass and one-way floors' tributary line loads are PySees-only and resolved in the analysis model;
  `E2K_SAMPLES=<folder> npx vitest run src/app/lib/etabs` imports real models kept out of the repo).
- Shell pressure has no OpenSees equivalent: `encode.ts` expands it into per-node `load` commands (`lib/shells.ts`, a copy of Carapace's
  integral); `-selfWeight` is exported negated (OpenSees' sign), and a `ShellDKGT`'s self-weight is expanded too (OpenSees doubles it). Pressure
  fixtures are therefore excluded from `roundtrip.test.ts` and from the element-force comparison. Shell results format: `docs/shell-plan.md`.
- Element force responses differ by element (`elementForceRecorders` in `lib/analysisBlocks.ts`): OpenSees `force` is global, so beams export
  `localForce` to match the local N/V/M PySees shows; trusses and zero-length elements keep `force`; a group mixing shell types gets one file per type.
- Exported scripts must be accepted by real OpenSees. `ElasticBeamColumn` is unknown to OpenSeesPy (it needs `elasticBeamColumn`) and `Truss`
  needs its area; `opensees.test.ts` runs every export in the repo's `.venv`. This OpenSeesPy build has no Tcl interpreter, so Tcl is covered by
  the cross-language round trip and golden files only.

Tests (`npm test`; command tests in `lib/commands/`): `grammar.test.ts` round-trips every generated command variant and requires none to be ambiguous (fix the schema in `schema-patches.json`, don't
allowlist); `schemaPatches.test.ts` runs real calls for each patched command through the schema and real OpenSees; `roundtrip.test.ts` (export → import → equal model, in both languages);
`golden.test.ts` (checked-in exports in `lib/commands/__golden__/`, update with `vitest -u` only for intended changes); `opensees.test.ts`;
`carapaceVsOpenSees.test.ts` runs every **verification case** (`lib/verification/cases.ts` + `newCases.ts`, run by `verify.ts`) in Carapace (the bundled wasm, loaded in Node) and in real OpenSees from the exported script, and requires displacements, reactions, element forces and shell resultants (velocities and accelerations on transient steps; frequencies and full mode shapes for modal cases) to agree step by step (relative tolerance `RTOL` 1e-5 against each quantity's largest OpenSees value; observed ~1e-6). A case with a documented formulation difference (P-Delta, shell mass, non-zero initial ground acceleration, corotational end shears) carries a looser `rtol` with its `why`, optionally for some `quantities` only; never loosen one to make a case pass. Exported shell pressure (and ShellDKGT self-weight) is added back to OpenSees' element forces before comparing (`shellPressureAdjust`). Cover a new element, material or analysis option by adding a case (model, plots, screenshot framing, Carapace `sources`) plus its description in `src/marketing/verification/content/<id>.md`. `lib/carapace/unsupported.test.ts` requires a diagnostic for each unsupported input. Stud walls, diaphragms and joist floors are not compared (their export is an approximation).
- **Verification page** (`/verification`, `src/marketing/verification/`): the same cases for people. `VERIFY=1 npx vitest run src/app/lib/verification/generate.test.ts` (after committing case changes: pages link the case at the recorded commit) writes `src/marketing/verification/data/*.json` and `public/verification/<id>.py` / `<id>.pysees.py`; then `node scripts/verification-screenshots.mjs` (dev server running) captures `<id>-model.webp` / `<id>-result.webp`. It refuses an OpenSeesPy other than `requirements-verify.txt`'s pin and a wasm that differs from `src/app/carapace/wasm/build-info.json` or has no release. `freshness.test.ts` fails when the data no longer matches the cases, the wasm or the pin. `/studio?open=<same-origin path>` opens a project (`OpenFromUrl`). Comparisons with commercial software stay internal, in `docs/etabs/` (not on the site; builder and test in `lib/verification/etabs/`).

---

## Units

Carapace and OpenSees are unitless; the **model is stored in one consistent system** (`ModelConfig.units`: a length, force and time unit, chosen at init and fixed; absent = unitless model). Display units are presentation only (`unitPrefs` in the store, saved in the `display` directive; base units in the `project` directive): values convert at the UI boundary and are never stored converted.

- `lib/units/units.ts`: categories are dimensions as exponents of [L, F, T]; a category follows the displayed length/force/time until set explicitly. `makeUnitContext(base, prefs)` gives `toDisplay` / `fromDisplay` / `parse` (typed `4 ft`); `useUnits()` is the hook. Inactive (unitless) contexts convert and label nothing. Result values: `lib/units/resultUnits.ts`.
- `lib/units/quantities.ts`: `ArgDef.qty` tags, applied from `QTY_RULES` (keyed `fn` or `fn/Type`, then arg name) by `tagQuantities` inside `getAvailableSchemas`. An untagged arg is dimensionless and shows no unit. `units.test.ts` fails if a rule names an arg that no schema has. The fiber section editor sets its own column units (`sections/ChildRowList.tsx`).
- Per-DOF vecs use `dofForce` / `dofMass` (translational for the first ndm entries); `sp` uses `dofValue`.
- A uniaxial material has a `usage`, `stress-strain` (default; fibers, trusses) or `force-deformation` (springs), fixed at creation (form-only key `__usage`, saved in an `entity` directive). Its args are tagged by role (`mStress`, `mStrain`, `mModulus`) that the usage resolves to units. `MaterialPicker` filters by usage and `validateSchemaResult` rejects a mismatch.
- Field edits write back only when the text changed (no float drift), snapped to 12 significant digits.
- Not yet converted: script export (no unit prelude), plot axes, templates/AISC/ground-motion data.

---

## Key Constraints

- Analysis runs on Carapace in the browser, or natively on the user's machine through the companion; no OpenSees runtime or server compute.
- ndm/ndf immutable after init.
- App-managed IDs for all entities.
- Anything the Carapace compiler can't yet express must surface as a compile diagnostic, not silently degrade.
- Exported scripts must remain valid OpenSeesPy.
- Results never enter the model or analysis history; they are derived and discarded when either changes.
- Scripting (`docs/SCRIPTINGPLAN.md`) is deferred.
- LLM integration (`docs/llm-integration-plan.md`): `lib/llm/` is a tool adapter over the operations registry (`TOOLS`, `callTool`; numbers in
  model units or strings with units, targets by selector, every change through an op). `pysees-mcp mcp` (`bridge/src/mcp.ts`) relays MCP calls
  through the companion's `/agent` socket to the paired tab, which runs them with `storeHost.ts` (consent per client, pause, activity log
  under **Agent** in the status bar, a turn's changes folded into one undo step, viewport screenshots via `r3f/CaptureBridge.tsx`). Tests run
  tools headless on `MemoryHost` (`llm.test.ts`); `bridge/src/tools.json` is a snapshot of the tool list. Add a capability as a tool there.
  Connections, channels and testing: "Companion, MCP and connections" above.
