# Convergence diagnostics in PySees (plan)

Status: implemented on branch `convergence-diagnostics`, except the viewport layers (see Viewport). The engine side (diagnostics level, resumable recovery, verdicts, store files, benchmark gate) is Carapace
`docs/plans/convergence-diagnostics.md`; this plan is what PySees shows and where.

## Goal

Make nonlinear convergence trouble readable without leaving the Studio: why steps fail, where in the model, what recovery is doing
right now, what it did and what it cost, live during the run and afterwards from the results store. Two levels, under
Results › Run options:

- **Normal** (default): free. Live recovery state, failure verdicts, recovery timeline, costliest steps, cost by algorithm.
- **High**: adds hot nodes, element blame and chatter, a per-step nonlinearity map and the time split. A few percent slower;
  the dialog says so with the measured number from Carapace's docs.

## Delivery: one branch, one merge

PySees merges this work to main **once**, after the single Carapace release that carries the whole engine side.

- Branch `convergence-diagnostics`, which also carries the earthquake-block recovery work not yet on `origin/main` (commit
  `01fefe2` and the carried piece size in the export loop): it needs the same Carapace release, so it ships in the same merge.
- Development runs on dev wasm built from Carapace's branch (`npm run wasm`, `release: null`; the verification generator and
  `freshness.test.ts` refuse it, so the branch cannot merge on it by accident). Carapace settles the whole format in its milestone
  1, so readers are written once against it.
- Before Carapace tags its release, the checklist below is ticked against its branch's wasm, so the release has everything PySees
  needs. Then: `scripts/fetch-carapace.sh vX.Y.0`, regenerate the verification data and screenshots, full test suite, one merge.
  A pysees-mcp release follows only if the bridge changed (native runs need a companion whose Carapace matches the wasm).

### Checklist for the Carapace release

- [x] `header.diagnostics` accepted (native runs read it from the input; `--diagnostics` overrides it).
- [x] `advance` returns between attempts (`inStep`); cancel mid-step works in the browser worker.
- [x] Progress: `inStep`, `recovered`, `lastFailure`, `worst`, `pieceHalvings`.
- [x] `steps.dat` verdict bits, carried-piece bit and `recoveryDetail`; a step's attempts in `StepOutcome.attempts`.
- [x] `attempts.jsonl` (with high's hot DOFs, blame and cost), `events.jsonl`, manifest `diagnostics`, `installState` and `warnings`.
- [x] Manifest `convergence`: per-algorithm attempts and seconds. First yield comes from the events (high).
- [x] Bulk quantity `nonlinearity` (`[tangentRatio, regime]`) recordable on every element table.
- [x] Pre-flight warnings naming nodes, elements and materials.

## Run options

`RunOptions.diagnostics: 'normal' | 'high'` (`lib/carapace/runOptions.ts`, `RunOptionsDialog`, saved in the `display` directive
like the other run options), compiled to `header.diagnostics`; native runs pass `--diagnostics high`. The store-size estimate adds
the two nonlinearity channels when high is on.

## Live: the progress card (`RunProgress.tsx`, `lib/carapace/runProgress.ts`)

The worker (`workers/carapaceWorker.ts`) and native follow (`followNativeRun`) accept `inStep` outcomes: no step recorded, progress
updated, cancel checked. From the progress record, both levels:

- **In recovery** while a step is being worked on: "step 194 · attempt 7 (Newton) · dt/16 · 40% of the step · 3 min in this step".
  The status bar keeps moving, the time-left estimate pauses instead of growing absurd, and Cancel answers within one attempt.
- **Carried size**: "running at dt/8 since t = 4.10 s" while recovery carries a piece size across steps.
- **Recovered steps** count next to cutbacks, and the **last failure**: step, time, verdict as a word with a one-line meaning
  ("oscillating: a material flipping between loading and unloading; a line search usually helps"), attempts and halving depth.
- **Costliest step so far** (time and step), with Show step.
- The convergence chart gains markers for recovered steps (coloured by verdict).

High adds, on the last failure: the top hot nodes and blamed elements (from the store's attempt log, read by the results worker
at each checkpoint), each with Select, which selects it in the viewport and frames it.

## After the run: Results › Convergence (new right-panel section)

Reads `steps.dat`, `attempts.dat`, `events.dat` and the summaries through the results worker (`lib/resultsStore/reader.ts`, new
`convergence` queries; no scans: attempts and events are small and indexed by step).

- **Timeline**: one bar per step over the stage, height = engine seconds, colour = verdict of the step's last failed attempt
  (grey when clean); a band under it for the carried piece size (`recoveryDetail`), so a stretch run in pieces reads as one region;
  brush to zoom; click a step to open it.
- **Step detail**: each attempt (algorithm, dt, iterations, verdict, seconds) with its iteration record as a small log-scale chart
  of `|du|` and `|r|`, the line search's `eta`, and where it was halved. High: the attempt's hot nodes and blamed elements with
  Select / Show all in viewport.
- **Totals**: recovered steps by verdict; per algorithm, attempts, converged share and **seconds converged vs seconds failed**
  (which fallback earns its keep); deepest halving; time in failed attempts as a share of the run.

## Viewport (high)

Built so far: Select on hot DOFs, blamed elements, pre-flight warnings and the most nonlinear elements of the shown step (Results ›
Convergence, `queryNonlinearity`), which highlights them in the viewport. Not built yet: a dedicated hot-spot marker layer and the
nonlinearity contour (the `nonlinearity` channels are recorded at high, outside PySees' row, ready for it).


- **Hot spots layer**: hot nodes of the selected step's failed attempts as markers sized by rank; blamed elements highlighted.
  Drawn through the existing batched layers (`useSegmentLines`, `InstancedMesh`), not per-item objects.
- **Nonlinearity contour**: the `nonlinearity` channel (current/initial tangent) and `regime` channel (elastic, hardening,
  capped, softening, unloading) as element colours on members, springs and shells, scrubbed with the step slider like any result;
  "first yield" from the summaries as a step-independent view.
- **Most nonlinear this step**: a table of elements by tangent ratio and newly yielded ones, linked to selection.

## Pre-flight

Carapace's pre-flight warnings (massless DOFs held only by softening or flat elements, massless coincident node pairs joined only by
springs, penalty springs far stiffer than the members, flat post-yield branches, staged nodes with mass) appear in the compile
diagnostics before the run, each with Select for the nodes or elements it names, at both levels.

## Display fix: staged joints

Staged-only nodes start a run at zero displacement (their elements install stress-free at the deformed state), so the deformed
shape draws a gap at each staged joint equal to the partner node's displacement at installation. Using the manifest's
`installState`, draw such nodes offset by that displacement (from the install stage's sample), and say in the results tables that
their values are measured from installation.

## Tests

- `runProgress.test.ts`: in-step state, carried size, last failure, recovered count and costliest step folded from records; the
  time-left estimate during a long step.
- Worker: a run advanced through `inStep` outcomes records the same steps; cancel mid-step ends the store at the last whole step.
- Reader tests on a store with a recovered step (fixture from a small Carapace run): attempts, events and per-algorithm costs read
  back, verdict colours.
- `RunOptions` round trip in the `display` directive; compile writes `header.diagnostics`.
- Staged-joint offset on a two-stage model (no gap drawn).
- Keyboard and key-tip coverage for the new Convergence section's commands (`keyboard.test.ts`).

## Order of work (on the branch)

1. Live progress (`inStep`, carried size, last failure, costliest step) and Run options, as soon as Carapace milestone 1 exists.
2. Results › Convergence (timeline, step detail, totals) and pre-flight warnings.
3. Staged-joint display.
4. High views (hot spots, blame, nonlinearity contour, most nonlinear table) as Carapace milestones 2 and 3 land.
5. Checklist ticked, Carapace release, fetch, verification regenerated, merge.
