PySees is a web-based GUI for building, running, and postprocessing structural models. Analysis runs
**in the browser** on Carapace, a Rust finite-element engine compiled to WebAssembly (sibling repo
`../carapace`, bundled here as `src/app/carapace/wasm`). OpenSees is optional: the user exports the
model as an OpenSeesPy (`.py`) or Tcl (`.tcl`) script and runs it themselves. The app never talks to a
local OpenSees process.

Paths below are relative to `src/app` unless they start with `src/`, `scripts/`, `docs/`, `bridge/`, `public/` or `.claude/`.

## Working here

- The user keeps their own dev server running, so don't start one, build, or launch the app unless asked; for UI changes say what to look at.
- Typecheck with `npx tsc -b --noEmit`. Plain `npx tsc --noEmit` checks nothing: the root `tsconfig.json` only holds references.
- Lint with `npm run lint`. Run the tests for what you changed with `npx vitest run <paths>`, and the full suite (`npm test`, about a minute)
  once at the end. Comparisons with OpenSees need `.venv` and skip without it.
- Do what was asked; list other work worth doing at the end instead of doing it. Ask when the intended outcome is unclear.
- Use standard shadcn components (Base UI flavor, not Radix) and architecture wherever possible.
- Keep code compact: don't put every property of a JSX element or object literal on its own line.
- Write 2D/3D, not "planar"/"spatial", in prose and docs.

## Area notes

Claude Code loads these when it opens a matching file. Other agents: read the one for the area you are working on.

| File | Covers |
|---|---|
| `.claude/rules/carapace.md` | Engine support, compiling models, wood frame, recorders, results store, runs, recovery, convergence diagnostics, the bundled wasm |
| `.claude/rules/companion.md` | `bridge/`, MCP tools (`lib/llm`), dev and release channels, testing them locally |
| `.claude/rules/schemas.md` | Generated command schemas, patches, 2D/3D argument layouts |
| `.claude/rules/ui.md` | Ribbon, keyboard, views, drawing tools, scene style, viewport performance, results views |
| `.claude/rules/scripts-and-projects.md` | Save/open format, OpenSeesPy and Tcl import/export, verification cases and page |
| `.claude/rules/units.md` | Base and display units, quantity tags |

## Tech stack

Vite, React, TypeScript, Zustand (`src/app/store/useAppStore.ts`), Three.js via @react-three/fiber +
drei, shadcn/Base UI + Tailwind v4, recharts (charts), TanStack Table, react-router.
Carapace wasm runs in Web Workers; each run writes a Carapace results store to OPFS, read by a results worker.

Routes: marketing pages (`src/marketing`) and the app at `/studio` (`AppShell`), accessible without an account.

## Core concept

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
  (`args.diaphragm`, `lib/floorDiaphragms.ts`), floors without shells (`args.diaphragmOnly`, `lib/diaphragmFloors.ts`: rigid diaphragm, mass and
  one- or two-way loads to the walls and members) and the nodal loads of `lineLoad` / `diaphragmLoad` pattern children (`lib/lineLoads.ts`). `meshAreas` is called synchronously: the studio opens only once the
  wasm is loaded, and `src/test/setupCarapace.ts` loads it for every test file. Saved projects keep only what was authored: derived nodes,
  elements, materials, masses and sections go in `generated` blocks.

## Key constraints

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
  Connections, channels and testing: `.claude/rules/companion.md`.
