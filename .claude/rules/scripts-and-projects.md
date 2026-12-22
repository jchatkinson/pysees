---
paths:
  - "src/app/lib/{project,commands,scriptImport,perform3d,etabs,verification}/**"
  - "src/app/lib/{exportScript,shells}*"
  - "src/marketing/verification/**"
  - "scripts/verification-screenshots.mjs"
---

# Saved projects, script import and export, verification

Paths are relative to `src/app` unless they start with `src/`, `scripts/`, `docs/`, `bridge/` or `public/`.

## Saved projects (`File > Save .py… / Open .py…`)

`lib/project/`: `serializeProject` writes the OpenSeesPy script (same `scriptCalls` pipeline as `exportScript`, with `annotate`) plus `# @pysees` JSON directives; `parseProject` reads it statically and
the `project.open` op restores the whole authored project. Directives: `project` (version, ndm/ndf, id counters, base units, mass source), `layout` (grids, levels, underlays), `report` (saved plots, combos, section cuts), `display`, `entity`
(pattern names, section templates, constraint ids, PySees-only args), and `begin … end` blocks: `analysis` (the authored analysis command; the lowered calls between are skipped, so metadata is authoritative for analysis, disabled commands keep an empty block)
and `generated` (derived output such as shell pressure loads, auto-mesh pieces, beam mass conversion; header = authored definition, enclosed lines skipped even if hand-edited). Commands outside blocks stay authoritative.
Analysis is saved through the cursor. Any directive or required-command error blocks opening (`project` stays unset). Files without the header go through the model-only importer. Tcl export is unannotated. Tests: `lib/project/project.test.ts`.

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
  needs its area; `opensees.test.ts` runs every export in the repo's `.venv`. OpenSeesPy has no Tcl interpreter: Tcl runs in OpenSees 3.8.0
  built from source in Docker (`scripts/opensees-tcl/build.sh`, once per machine; or `OPENSEES_TCL=<command>`), and `opensees.test.ts` and
  `carapaceVsOpenSees.test.ts` repeat their checks on the Tcl export when it is there (they skip otherwise). Where the two parsers differ, `print.ts`
  writes Tcl's form: `timeSeries Path -values {…} -time {…}` list words, and a 2D `zeroLength(Section) -orient` gets the y OpenSeesPy derives.

Tests (`npm test`; command tests in `lib/commands/`): `grammar.test.ts` round-trips every generated command variant and requires none to be ambiguous (fix the schema in `schema-patches.json`, don't
allowlist); `schemaPatches.test.ts` runs real calls for each patched command through the schema and real OpenSees; `roundtrip.test.ts` (export → import → equal model, in both languages);
`golden.test.ts` (checked-in exports in `lib/commands/__golden__/`, update with `vitest -u` only for intended changes); `opensees.test.ts`;
`carapaceVsOpenSees.test.ts` runs every **verification case** (`lib/verification/cases.ts` + `newCases.ts`, run by `verify.ts`) in Carapace (the bundled wasm, loaded in Node) and in real OpenSees from the exported script, and requires displacements, reactions, element forces and shell resultants (velocities and accelerations on transient steps; frequencies and full mode shapes for modal cases) to agree step by step (relative tolerance `RTOL` 1e-5 against each quantity's largest OpenSees value; observed ~1e-6). A case with a documented formulation difference (P-Delta, shell mass, non-zero initial ground acceleration, corotational end shears) carries a looser `rtol` with its `why`, optionally for some `quantities` only; never loosen one to make a case pass. Exported shell pressure (and ShellDKGT self-weight) is added back to OpenSees' element forces before comparing (`shellPressureAdjust`). Cover a new element, material or analysis option by adding a case (model, plots, screenshot framing, Carapace `sources`) plus its description in `src/marketing/verification/content/<id>.md`. `lib/carapace/unsupported.test.ts` requires a diagnostic for each unsupported input. Stud walls, diaphragms and joist floors are not compared (their export is an approximation).
- **Verification page** (`/verification`, `src/marketing/verification/`): the same cases for people. `VERIFY=1 npx vitest run src/app/lib/verification/generate.test.ts` (after committing case changes: pages link the case at the recorded commit) writes `src/marketing/verification/data/*.json` and `public/verification/<id>.py` / `<id>.pysees.py`; then `node scripts/verification-screenshots.mjs` (dev server running) captures `<id>-model.webp` / `<id>-result.webp`. It refuses an OpenSeesPy other than `requirements-verify.txt`'s pin and a wasm that differs from `src/app/carapace/wasm/build-info.json` or has no release. `freshness.test.ts` fails when the data no longer matches the cases, the wasm or the pin. `/studio?open=<same-origin path>` opens a project (`OpenFromUrl`). Comparisons with commercial software stay internal, in `docs/etabs/` (not on the site; builder and test in `lib/verification/etabs/`).
