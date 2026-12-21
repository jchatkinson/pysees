# PySees

> **⚠️ Under active development.** PySees is incomplete and evolving rapidly. Features, APIs, and file formats are subject to change without notice, and things may break. Not yet recommended for production or critical work.

## Project Description

PySees is a web-based GUI for building, running, and postprocessing structural models. Models are built parametrically in the browser and analyzed **in the browser** by [Carapace](../carapace), a Rust finite-element engine compiled to WebAssembly. Results are stored locally (IndexedDB) and visualized in the 3D viewport and plots.

OpenSees is optional. Users who want to run their model in OpenSees can export it as an OpenSeesPy script and run it on their own machine. PySees does not run OpenSees, and has no server-side or local-agent compute.

## Goals

- Lower the barrier to entry for structural analysis (and OpenSees) by reducing the programming expertise required to get started.
- Provide a gentle path from traditional structural analysis workflows into OpenSees' code-first environment.
- Make modeling and postprocessing accessible to a broader audience, with nothing to install.
- Reduce repeated setup effort for students and researchers through a core set of reusable modeling and visualization utilities.

## Technical Objectives

- Provide a parametric modeling workflow with schema-driven forms derived from the OpenSeesPy docs.
- Keep scene rendering, analysis input, and script export as pure functions of the model and analysis sequence.
- Run analyses in Web Workers on Carapace wasm, streaming results into IndexedDB so large runs stay responsive.
- Keep exported OpenSeesPy scripts valid and faithful to the model.

## Features

- Parametric model editing with undo/redo: nodes, materials, fiber sections, geometric transforms, elements, supports, load patterns, gridlines and levels, with starter templates (including the BC Rowhouse light-frame test case).
- Ribbon toolbar and command palette; 3D, story plan and grid elevation views; drawing tools (frames, quick beams and columns, shells, stud walls, joist floors, supports); move, copy, mirror, divide and merge; isolate.
- Light-frame wood in Carapace: stud walls with lumber framing, openings and hold-downs, flexible or rigid diaphragms, joist floors bearing on walls and beams.
- PDF drawing sheets as plan underlays (calibrate, align, crop).
- Schema-driven command forms for OpenSees command entry.
- Analysis sequence builder (static, pushover, modal and earthquake stages) compiled to Carapace input.
- In-browser analysis with progress and cancellation.
- 3D viewport with nodes, elements, supports, load glyphs, deformed shape, element force diagrams, shell contours and reactions, with step playback; an extruded view of member sections, wall framing and floor joists; in-scene labels; fly mode.
- Plot overlay and data tables for recorded channels.
- Material Preview: chart the response of a uniaxial material under a monotonic, cyclic, or custom strain protocol, computed by Carapace.
- Projects saved as annotated OpenSeesPy scripts (`File > Save`); Tcl export (`File > Export .tcl`), checked against real OpenSees in the test suite.
- Script import (`File > Import`): reads an OpenSees Tcl or OpenSeesPy script into an ordinary PySees model. The script is parsed, not executed. Also reads ETABS (`.e2k`) and Perform-3D (`ECHO.txt`) models.

## Roadmap

1. Broaden Carapace coverage in the compiler: more materials and element formulations. Static, modal and ground-motion transient stages run in the browser.
2. Script export polish: dedicated download flow and Tcl output.
3. Scripting workflow for parametric model generation (see `docs/SCRIPTINGPLAN.md`).
4. Richer results: more force/stress views, reactions, time-history tools.
5. Optional import of recorder output from external OpenSees runs.

## Usage

### Development

1. Install dependencies:
   `npm install`
2. Start local development:
   `npm run dev`
3. Run lint checks:
   `npm run lint`
   Run tests: `npm test`. The OpenSees comparisons need the pinned OpenSeesPy in `.venv` (they skip without it):
   `uv venv && uv pip install -r requirements-verify.txt`
4. Update the bundled Carapace wasm to a release (tagged in Carapace, built and published by its release workflow):
   `scripts/fetch-carapace.sh v0.2.0`
   It checks the archive's checksum and installs the wasm with its `build-info.json` (release, commit, checksum); regenerate the verification
   page afterwards (next step). While changing both repos, `scripts/build-carapace.sh` builds the sibling `../carapace` checkout with its own
   `scripts/build-wasm.sh` (needs `wasm-bindgen`); that build has no release, so the verification page refuses it until a release replaces it.
5. Regenerate the verification page (`/verification`) after engine or case changes: run every case in Carapace and OpenSees, write the
   results to `src/marketing/verification/data` and the scripts to `public/verification`, then capture the screenshots from a running dev server:
   `VERIFY=1 npx vitest run src/app/lib/verification/generate.test.ts`
   `node scripts/verification-screenshots.mjs`
6. Build the app:
   `npm run build`
7. Preview the production build:
   `npm run preview`

Schema-related scripts:
- Extract schema candidates:
  `npm run schema:extract -- --docs-root /tmp/OpenSeesPyDoc --output src/app/generated/opensees-schema-candidates.json`
- Build runtime schemas:
  `npm run schema:build -- --input src/app/generated/opensees-schema-candidates.json --output src/app/generated/commandSchemas.generated.ts --uniaxial-defaults scripts/uniaxial-material-defaults.json`

### OpenSeesPy schema extraction

Use the reusable generator to parse OpenSeesPyDoc RST files and emit command schema candidates.

1. Clone docs locally:
   `git clone https://github.com/zhuminjie/OpenSeesPyDoc /tmp/OpenSeesPyDoc`
2. Run extraction:
   `npm run schema:extract -- --docs-root /tmp/OpenSeesPyDoc --output src/app/generated/opensees-schema-candidates.json`
3. Optional manual corrections:
   `scripts/opensees-schema-overrides.example.json` -> local overrides file, then re-run with `--overrides /path/to/overrides.json`.

Notes:
- Default mode parses only RST function directives (`.. function::`, `.. py:function::`) to avoid prose/citation noise.
- Optional fallback parsing (less strict): add `--include-code-calls` and/or `--include-inline-calls`.
- The extractor also enriches `uniaxialMaterial` candidates with parsed argument metadata from docs tables:
  - short descriptions for UI tooltips
  - required/optional flags (`(optional)` text in docs marks optional; otherwise required)
  - explicit defaults from signatures and `default=...` description text
- The output is a candidate artifact intended for manual review before production use.

### Runtime schema generation

Build normalized runtime schemas from extracted candidates:

`npm run schema:build -- --input src/app/generated/opensees-schema-candidates.json --output src/app/generated/commandSchemas.generated.ts --uniaxial-defaults scripts/uniaxial-material-defaults.json`

This pass:
- normalizes argument names and kinds
- groups literal-first overloads into `choice` schemas
- applies uniaxial doc metadata (description + required/optional + parsed defaults)
- applies curated uniaxial fallback defaults from `scripts/uniaxial-material-defaults.json` when docs do not provide defaults
- emits deterministic TypeScript for direct app import

Recommended regeneration sequence after doc updates:
1. `npm run schema:extract -- --docs-root /path/to/OpenSeesPyDoc --output src/app/generated/opensees-schema-candidates.json`
2. `npm run schema:build -- --input src/app/generated/opensees-schema-candidates.json --output src/app/generated/commandSchemas.generated.ts --uniaxial-defaults scripts/uniaxial-material-defaults.json`

## License

PySees is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Personal, educational, and research use is free. Commercial use — including running or hosting a public instance of the app for others — is not permitted without a separate commercial license.
