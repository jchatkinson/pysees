---
paths:
  - "src/app/carapace/**"
  - "src/app/lib/carapace/**"
  - "src/app/workers/**"
  - "src/app/lib/resultsStore/**"
  - "src/app/lib/resultsStorage/**"
  - "src/app/lib/{analysisBlocks,compileAnalysisSequence,analysisModel,spectrum,memberFrame,memberEnds,lumber,diaphragms,joistFloors,joistElements}*"
  - "src/app/lib/{studWall,studBuilding,rowhouse}*"
  - "src/app/types/{carapaceInputV1,analysisCommands,analysisSequence}.ts"
  - "scripts/*carapace*"
---

# Carapace pipeline

Paths are relative to `src/app` unless they start with `src/`, `scripts/`, `docs/`, `bridge/` or `public/`.

- Carapace runs 2D (ndm=2/ndf=3) and 3D (ndm=3/ndf=6) models: `ElasticBeamColumn`, `ElasticTimoshenkoBeamColumn` (OpenSees
  `ElasticTimoshenkoBeam`), `DispBeamColumn` (fiber, with `-GJ` torsion in 3D), `Truss`, and 3D `ShellMITC4` / `ShellDKGT` with
  `ElasticMembranePlateSection`; also `ASDShellT3`, `zeroLength`, 2D `zeroLengthSection` and 3D `FiberWall`. 3D `Corotational` (run as Linear),
  3D `zeroLengthSection` and `forceBeamColumn` (both skipped) are diagnostics. End releases and rigid end offsets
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
  `.claude/rules/companion.md`) runs `carapace run --store` children in run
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
