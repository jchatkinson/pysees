# LLM Integration Plan (Deferred)

**Status:** deferred. Builds on `docs/operations-registry-plan.md`, which is now implemented (`lib/ops/`, `runOp`); start when the modelling features have settled.

## Goal

Let users model, run and query PySees by prompting **an LLM of their choice**, as an alternative to the UI. PySees supplies the tools; the user supplies the model (Claude, GPT, Gemini, a local model, ...). Everything stays within the existing constraints: analysis in the browser or in Node through Carapace, no PySees server compute, no link between a local process and an open Studio tab.

## Architecture

```
  operations registry (docs/operations-registry-plan.md)
  ops · queries · effects over ProjectState
                 │
         LLM tool adapter (this plan)
  tool set, schemas, units, summaries, run loop
                 │
     ┌───────────┼─────────────────┐
     │           │                 │
 A. file      B. MCP server    C. in-app assistant
 round-trip   (Node, files)    (browser, user's key)
```

The registry does the work: every project change is already a pure, typed, validated op with a history policy, created/reused refs and diagnostics. This plan adds only what an LLM needs on top: a **curated tool set**, **JSON schemas**, **unit handling at the boundary**, **compact reads**, and a **headless runtime** for Node.

## 1. Tool adapter (`lib/llm/`)

### Tools are a curated subset, not one per op

Fewer, higher-level tools make for more reliable tool choice. Each tool maps onto registry ops and queries:

| Tool | Maps to |
|---|---|
| `describe_project(detail?, page?)` | new summary query over `ProjectState` |
| `list_commands(filter?)` / `describe_command(fn/Type)` | `getAvailableSchemas(ndm)` (what `entity.write` accepts) |
| `write_entities(writes[])`, `delete_entities(refs[])` | `entity.write`, `entity.delete` |
| `select(query)` → ids | `select.*` queries |
| `edit(op, ids, params)` | `edit.*`, `assign.*`, `diaphragm.*` |
| `draw(kind, params)` | `draw.*` |
| `stud_wall(...)`, `joist_floor(...)` | `draw.studWall`, `wall.*`, `draw.floor`, `floor.*` |
| `set_layout(grids, levels)` | `grid.*`, `level.*` |
| `apply_template(name, params)` | `template.apply` |
| `set_analysis(blocks[])` | `analysis.*` |
| `set_combos(...)`, `set_section_cuts(...)` | `combos.set`, `sectionCuts.set` |
| `check()` | compile diagnostics (`compileInputV1`) |
| `run_analysis()` | `runCarapace` effect, or the headless runner (below) |
| `query_results(what, filter, case/combo, step)` | result queries (reactions, end forces, stations, shell resultants, modes, wall piers/members/takedown, section-cut forces) |
| `save_project()` / `export_opensees(lang)` | `project.save`, `project.export` |

The tool list and JSON schemas are generated from the registry's `OpRegistry` types and validators where a tool is a thin wrapper, and hand-written where it combines several ops.

### Adapter responsibilities (the only new logic)

- **Units**: ops take model units. The adapter accepts `"12 ft"` / `"25 MPa"` or bare numbers in display units, converts once with `makeUnitContext`, and states the units used in every reply.
- **Compact reads**: summaries by default (counts, extrema, governing members), paging on request, so a large model (the 20-story tower) never floods the context.
- **Diagnostics**: registry diagnostics are reworded for the model (which arg, what was expected) and returned with every call. An error result means nothing was applied, as in the registry.
- **Refs**: created and reused refs come back with every write so the model can chain calls without guessing ids.
- **Turn grouping**: all ops of one assistant turn commit as one labelled undo step ("Assistant: add 2nd-floor walls"), using the registry's labelled history.

## 2. Headless runtime (Node)

Needed by B. Most of it falls out of the registry; what remains:

- A `ProjectState` held in memory, read from and written to a `.pysees.py` file (`project.open` / `project.save`).
- Carapace run without a Web Worker (the run loop as a shared module; `carapaceVsOpenSees.test.ts` already loads the wasm in Node).
- An in-memory results source implementing the same interface the result queries take (rows built by `recorderRows`, as the test runner does), in place of IndexedDB.

## 3. Ways to connect

### A. File round-trip (any chatbot, no integration)

The LLM writes an annotated `.pysees.py`; the user opens it with File > Open.

Needs:
- A published spec (`/llms.txt` plus a downloadable skill/instructions file) covering the importable subset, the `# @pysees` directives, schema arg names, Z-up 3D, and the Carapace-only entities (stud walls, joist floors, diaphragms). Generate it from the schemas and registry so it stays in sync.
- The scripting evaluator from `docs/SCRIPTINGPLAN.md` (whose calls also map to registry ops). Without it, LLM-written `for` loops are skipped by the static importer and the model imports nearly empty.

Batch only, no feedback loop. Cheapest to ship.

### B. MCP server (Node, stdio)

A small package (`pysees-mcp`) exposing the tool adapter over MCP, working on a project file (`--project model.pysees.py`) with the headless runtime. Works with any MCP client. The model can iterate: build, check, run, read reactions, fix.

- Files only. It never connects to an open Studio tab, which keeps the "no local agent" constraint; the user opens the file in the Studio to see it.
- Optional later: return a plan/elevation SVG so the model can check geometry visually.

Build this first: it's the fastest way to learn which tools models misuse.

### C. In-app assistant panel (browser, user's own key)

A chat panel that runs the same adapter against the live store through `runOp`, with the viewport updating as the model works. Fully client-side:

- The browser calls the provider directly with the user's key, kept in browser storage only, never in saved projects. Anthropic allows this (`anthropic-dangerous-direct-browser-access` header), as do OpenRouter and most OpenAI-compatible endpoints; a local Ollama works with CORS enabled.
- A thin provider adapter (or a client-side SDK such as the Vercel AI SDK) maps the tool definitions to each provider's tool-calling format.
- Optionally also register the tools through **WebMCP** (`navigator.modelContext`) once stable, so a browser-resident agent can drive the page without a key in PySees.

## 4. Trust and review

Engineering mistakes from an LLM are quiet. Minimum safeguards:

- One labelled undo step per assistant turn (from the registry's labelled history).
- A change summary per turn from the ops' created/reused refs and changed slices, with affected objects highlighted in the viewport.
- `check()` diagnostics always returned to the model and shown to the user.
- No silent unit guessing; replies state the units used.
- Results answers cite case/combo, step, member id and station so the user can check them in the UI.
- Long runs (transient) need user confirmation in C.

## 5. Implementation order (when resumed)

1. Tool adapter over the registry: tool list, schemas, unit boundary, summaries, turn grouping. Test by rebuilding a verification case and a template purely through tools.
2. Headless runtime (in-memory project, worker-free Carapace, in-memory results source).
3. MCP server (B). Evaluate with real prompts (portal frame pushover, 3-storey stud box, flat slab modal); fix the tool surface, not the prompts.
4. Spec page and skill file (A), generated; requires the scripting evaluator.
5. In-app panel (C), then WebMCP.

## 6. Docs to update when implemented

- `AGENTS.md`: the adapter, and a line that an MCP server working on files is allowed (it doesn't contradict "no local agent / OpenSees process connectivity in the UI").
- Marketing site: how to connect an LLM.

## Open questions

- Should the in-app panel run analyses automatically, or only after the user confirms?
- Which images (if any) to return to the model: plan/elevation SVG, a viewport screenshot, or none?
- How much of the tool list can be generated from the registry before tool choice degrades? Start curated; generate only thin wrappers.
