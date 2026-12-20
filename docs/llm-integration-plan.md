# LLM Integration Plan

**Status:** B (the paired MCP bridge) is implemented (2026-12-19): the adapter (`src/app/lib/llm/`, 45 tools), `pysees-mcp mcp`, the tab's
consent, pause, activity log, turn undo and screenshots, and the release workflow (`.github/workflows/release-mcp.yml`: per-platform
executables with Carapace, `pysees.mcpb`). Differences from the plan below: screenshots capture the live viewport (view and result set, then
restored) rather than an off-screen render; distribution is GitHub releases, not npm; the activity log is a status-bar popover. Not done:
the evaluation with real prompts in clients (§5 step 5), and highlighting changed objects after a turn. C, D and A follow.
Since (2026-12-20, `docs/mcp-channels-plan.md`): release and dev channels (dev on ports 47620–47629, pairing itself with the Vite dev
server); consent is one **Connect pysees-mcp?** dialog when pairing, kept in the browser, with the agent's confirmations off by default
(undo or **Restore** brings back a replaced project); `pysees.mcpb` carries Carapace for every platform (0.1.2); one-line installers
(`public/install-mcp.sh`, `.ps1`). The pairing and consent steps in §3 B below describe the first version.

## Goal

Let users build, run, debug and report on PySees models by prompting **an LLM of their choice** (Claude, GPT, Gemini, a local model, ...),
as an alternative to the UI. PySees supplies the tools; the user supplies the model. No accounts, no sign-up, no PySees server in the loop:
analysis stays in the browser on Carapace, and nothing the user or the LLM does passes through pysees.app's servers. The user prompts
their way to a working model that they **see and interact with as it is built**: the agent works on the model open in their Studio tab.

## Architecture

```
            operations registry (lib/ops) · selection queries · result readers
                                   │
                    LLM tool adapter (lib/llm/, runs in the tab)
          tool set, JSON schemas, selectors, units, summaries, turn grouping
                                   │
      ┌────────────────────┬───────┴─────────────┬──────────────────────┐
      │                    │                     │                      │
 A. file spec      B. paired MCP bridge   C. in-app assistant    D. WebMCP
 (llms.txt,        (pysees-mcp, local     (browser, user's own   (document.
  skill file)       exe ⇄ open tab)        API key)               modelContext)
```

The adapter lives **in the tab**, against the live store. B, C and D are transports into it; they share one tool list, one set of schemas
and one implementation. A is documentation generated from the same schemas.

| Connection | Reaches | Install | Live viewport | Status |
|---|---|---|---|---|
| A. File spec | any chatbot | none | no (File › Open) | needs the scripting evaluator to be useful for modelling |
| **B. Paired bridge** | desktop/CLI MCP clients: Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, Cline, Zed, LM Studio, Codex/Gemini CLIs | `.mcpb` bundle into Claude Desktop, or `npx` | yes | **build first** |
| C. In-app assistant | anyone with an API key (Anthropic, OpenRouter, OpenAI-compatible, local Ollama) | none | yes | after B |
| D. WebMCP | browser-resident agents | none | yes | Chrome origin trial (149–156, planned ship 157) as of 2026-12; add behind feature detection |

Not covered: claude.ai / ChatGPT **web and mobile**, whose connectors are remote HTTPS servers called from the provider's cloud and cannot
reach localhost. Reaching them needs a hosted remote MCP server (server compute, per-session state, abuse control); out of scope while
"no server compute" holds. Those users have A and C.

## 1. Tool adapter (`lib/llm/`)

### Conventions every tool follows

- **Units.** Inputs accept a number in the model's display units or a string with a unit (`"12 ft"`, `"25 MPa"`, `"3.5 kN/m"`), converted
  once with `makeUnitContext` / `parse`. Every reply states the units of its numbers (`units: { length: 'm', force: 'kN' }`). A unitless
  model says so; nothing is guessed.
- **Selectors.** Every tool that acts on objects takes a `target`, resolved by the adapter through `lib/ops/select.ts` and `selectBy.ts`:
  `{ ids }`, `{ nodes }`, `{ type: 'ShellMITC4' }`, `{ property: key }`, `{ material: id }`, `{ story: 'L2' | levelId }`,
  `{ grid: 'A' }` (on a gridline, any story), `{ at: { grid: ['A', '1'], level: 'L2' } }`, `{ box: [min, max] }`,
  `{ kind: 'columns' | 'beams' | 'braces' | 'walls' | 'areas' | 'supports' }`, `{ selection: true }` (whatever the user has selected
  in the viewport: "make these W14x90"), and `and` / `not` combinations. Resolved ids come back with every result.
- **Points.** Geometry accepts coordinates or grid references (`{ grid: ['B', '3'], level: 'Roof', offset?: [dx, dy, dz] }`), resolved
  against the layout. 3D is Z-up; 2D is the XY plane.
- **Refs.** Writes return created and reused refs (`EntityRef`) so the model chains calls without guessing ids.
- **Errors.** An error means nothing was applied (registry semantics). Diagnostics are reworded for the model (which argument, what was
  expected, valid values) and returned with every call, warnings included.
- **Compact output.** Summaries by default: counts, extrema with where they occur, top-N. `detail` and `page` for more. A 20-story tower
  must never flood the context.
- **Revision.** Every reply carries the project's `revision` (bumped on each change). Writes may pass `expectRevision`; if the user edited
  the model in the tab since, the call fails with a short summary of what changed, so the LLM re-reads rather than overwrites.
- **Turn grouping.** Calls between the client's request boundaries (a bridge `turn` message, or the in-app panel's turn) commit as one
  labelled undo step ("Assistant: add 2nd-floor walls"). Without boundaries, consecutive calls within a short quiet window group.
- **Dry run.** Build and edit tools take `dryRun: true`: return what would be created or changed (counts, refs, diagnostics) without
  applying. Cheap previews of large edits.

### Tools

Grouped by job. Each maps to registry ops, selection queries or result readers; tools that are thin wrappers get their JSON schema from
the op's parameter type, the rest are hand-written. The list is deliberately curated: fewer, higher-level tools choose better.

**Session**

| Tool | Does | Maps to |
|---|---|---|
| `status()` | paired tab, project name, ndm/ndf, units, entity counts, revision, results state (none / stale / current, last run time), run in progress | store |
| `guide(topic?)` | modelling conventions: Z-up, schema arg names, units, entity kinds, Carapace-only entities, analysis blocks, how loads/cases/combos relate; topics listed without an argument | generated docs (also MCP resources, §3) |
| `undo(steps?)` / `redo()` | model undo by labelled step, reporting the labels undone | `modelPast` / `modelFuture` |

**Read the model**

| Tool | Does | Maps to |
|---|---|---|
| `describe_model(detail?)` | summary: bounding box, levels and grids, counts by element type, frame properties (`deriveProperties`) with member counts, materials and sections, supports, constraints, load patterns with total applied load per direction, mass source and total mass, analysis sequence, open diagnostics | new summary query over `ProjectState` |
| `list(kind, target?, page?)` | rows of nodes, members, loads, materials, sections, transforms, patterns, time series, supports, constraints, areas, walls, floors; base columns from `tableView` | `lib/modelTables.ts`, entity maps |
| `get(refs)` | full definition of entities (args by schema name, with units) | entity maps |
| `find(target)` | resolve a selector to ids without acting | selectors |
| `commands(filter?)` / `command(fn/Type)` | what can be defined: materials, sections, elements, transforms, time series; arg names, kinds, units, defaults, ndm layout | `getAvailableSchemas(ndm)` |
| `templates()` | starter models and their parameters | `TemplateSpec` |

**Build and edit**

| Tool | Does | Maps to |
|---|---|---|
| `new_model(ndm, ndf, units)` / `apply_template(name, params)` | start a project; replaces the current one, so the tab asks the user first if it has unsaved work | `project.init`, `template.apply` |
| `import_script(text, lang)` | build from OpenSeesPy or Tcl the LLM wrote (static importer; loops and procs reported) | `scriptImport` |
| `set_layout({ grids?, levels? })` | gridlines and levels by name and position | `grid.set`, `level.set` |
| `define(items[])` | materials, sections (elastic, fiber with patches/layers, lumber), transforms, time series, load patterns, beam integrations; one call, refs back | `entity.write` |
| `draw_members(property, segments[])` | frame members between points or grid refs, optionally on several stories | `draw.member` |
| `draw_areas(spec[])` / `opening(area, points)` | area objects with section, mesh size and method, openings | `draw.area`, `area.update`, `area.opening` |
| `draw_walls(spec[])` / `edit_wall(id, …)` | stud walls: line, base, lumber framing, openings, hold-downs | `draw.studWall`, `wall.update` |
| `draw_floors(spec[])` / `edit_floor(id, …)` | joist floors: outline, joists, spacing, angle, area loads | `draw.floor`, `floor.update` |
| `edit(action, target, params)` | move, copy/replicate, mirror, divide, merge, mesh, to-area, explode, delete | `edit.*` |
| `assign(what, target, params)` | property, supports, releases, offsets, auto mesh, soil springs, node springs, rigid/flexible diaphragms | `assign.*`, `support.remove`, `diaphragm.*` |
| `loads(action, …)` | add/remove nodal, member, area-pressure, floor and wall loads in a pattern | `assign.nodalLoad`, `assign.memberLoad`, `area.update`, `floor.update`, `load.unassign` |
| `table_edit(table, rows)` | bulk edits by id, the same path as Model › Tables (nodes, members, loads, materials, sections) | `table.edit` |
| `delete(refs)` | delete entities and what references them | `entity.delete` |
| `mass_source(spec)` | mass from patterns, kinds, lateral only | `massSource.set` |

**Analysis**

| Tool | Does | Maps to |
|---|---|---|
| `analysis()` | the sequence: blocks in order, enabled, key params, the cases each produces | `AnalysisHistory`, `comboCases` |
| `set_analysis(blocks[])` / `analysis_edit(action, index, params)` | replace or insert/update/toggle/move/delete blocks: gravity, pushover, eigen, response spectrum, earthquake, reset, install sheathing | `analysis.*` |
| `ground_motion(source, …)` | a time series from values the LLM gives or a file on the user's disk (read by the bridge, §3), plus a UniformExcitation pattern | `entity.write`, `lib/groundMotion.ts` |
| `spectrum(points or code params)` | a response spectrum series (period, Sa table) | `entity.write` |
| `combos(action, …)` | load types per case, combinations, envelopes, the NBC 2020 generator | `combos.set`, `nbc2020Combos` |
| `section_cuts(cuts[])` | define cuts by line in a plan or elevation | `sectionCuts.set` |

**Run**

| Tool | Does | Maps to |
|---|---|---|
| `check()` | compile without running: Carapace diagnostics plus model lint (§1 Debugging) | `compileInputV1`, lint |
| `run({ confirm? })` | run Carapace in the tab; streams progress (MCP progress notifications); returns per stage: steps done, convergence, wall time, warnings, and a results summary (below). Transient and long runs ask the user in the tab first | `runCarapace` effect |
| `cancel()` | cooperative cancel | worker client |

**Results** (all take `case` (stage id or name) or `combo`, `step` (default last; `all` for histories), `caseOnly`, and return units, the case/step used and ids so the user can find them in the UI)

| Tool | Does | Maps to |
|---|---|---|
| `results_summary(case?)` | per case: max displacement (node, dof), max drift by story, base reaction totals vs applied load, governing member N/V/M, shell extrema, wall pier extrema; for modal: periods, frequencies, mass participation | `resultsExtrema`, readers below |
| `displacements(target, …)` | nodal displacements/rotations; `story_drifts(case)` per level and direction | node bulk recorders, levels |
| `reactions(target?, …)` | per support and summed, by story or all | reaction recorders |
| `member_forces(target, { stations? })` | end forces, or N V M (Vz My T in 3D) and deflection along members, with extremes and where; split members stitched | `memberDetail`, `memberDetailOf` |
| `shell_results(target, quantity)` | stress resultants, bearing pressure: extrema, location, optional grid of values | `shellContour`, `shellNodalValues` |
| `modes(n?)` | periods, frequencies, participation, mode shape at selected nodes | `lib/modal.ts`, `useModalResults` |
| `wall_results(target, mode)` | stud walls: pier forces (wall / piers), member forces, header forces, takedown per storey | `studWallPierForces`, `readWallMembers`, `wallLineTakedown` |
| `section_cut_forces(cut, …)` | force across a cut per step | `planCut`, `cut` channel |
| `history(channels[], …)` | any plot channel over steps (pushover curve, roof displacement vs time), decimated to a point budget, min/max kept | `lib/plot/channels.ts`, `decimate` |
| `envelope(combo, quantity, target)` | max/min across an envelope | `combos.ts` |

The result readers today sit behind React hooks (`useResultFrame`, `useResultsSource`, `useModalResults`); the adapter needs them as plain
async functions over the results store (`StepFrameSource`, `RunLayout`, `SceneIndex`). Factor that layer out first; the hooks then call it.

**Debugging**

| Tool | Does |
|---|---|
| `check()` lint (beyond compile diagnostics) | free nodes; nodes with no stiffness in some DOF (mechanism candidates: a 2D joint with all members released, a truss-only node in 3D without out-of-plane restraint, `unheldWallNodes`); duplicate coincident nodes; zero-length or overlapping members; members without section or transform; patterns that no analysis block uses; loads on deleted elements; modal or transient analysis with no mass; areas whose mesh failed; materials whose magnitudes look wrong for the model units (E of steel in a kN–m model ≈ 2e8); hanging nodes after meshing |
| `explain_failure()` | after a failed or non-converged run: stage and step, the convergence test history, last converged step, the DOFs/nodes with the largest unbalance or displacement, and likely causes from the lint |
| `equilibrium(case)` | applied load vs reaction sum per direction (and moment about the origin); flags a mismatch beyond tolerance |
| `export_script(lang)` | the OpenSeesPy (or Tcl) the model exports to: LLMs read OpenSees fluently, so it doubles as a full, unambiguous dump of the model |
| `screenshot(view, options)` | a PNG of the viewport, rendered off-screen at a given view (3D / plan / elevation), with a result overlaid (deformed, force diagram, contour, mode) and labels; returned as MCP image content so a multimodal model can check geometry and results visually, and shown in the tab's activity log |
| `show(target, view?)` | select and frame objects in the user's viewport ("here are the overstressed beams"); display only, no model change |

**Reporting**

| Tool | Does |
|---|---|
| `save_project(path?)` | `.pysees.py` written by the bridge to the user's disk (or downloaded in the tab), so the work is never only in the browser |
| `export(kind, path?)` | OpenSeesPy / Tcl script, tables as CSV (model tables, results tables, takedowns), plot series as CSV |
| `save_plot(config, name)` | a saved plot in the project's report (`plots.save`) |
| `report(sections[], path)` | a Markdown (later PDF) calculation report assembled by the adapter: model description, units, materials and sections, loads by pattern, mass, analysis sequence, combinations, results tables, screenshots, diagnostics and warnings. Every number in it comes from a tool, tagged with case/step/ids; the LLM supplies only prose sections, which the report marks as such |

## 2. Not in scope: headless mode

No PySees runtime without a Studio tab (in-memory project, worker-free Carapace in Node, batch runs on project files). Its uses (parameter
studies, CI checks, agents with no browser) are analysis without a person watching, and that already exists one layer down:

- **Carapace** runs headless today: the native CLI (`carapace check | run`, several models at once, JSON in and out) and the Python
  package (`import carapace.opensees as ops`, commands that follow OpenSeesPy), in the `../carapace` repo.
- **OpenSees**: any PySees model exports as an OpenSeesPy script (`export_script`, File › Export .py).

An agent that wants batch analysis exports the model and runs it there. The "Connect an AI" page says so. Keeping `lib/llm/` free of React
and DOM imports (outside `screenshot` and `show`) is still worthwhile, so the adapter can be tested in Node like the ops are.

## 3. Connections

### A. File spec (any chatbot)

`/llms.txt` and a downloadable skill file covering the importable subset, the `# @pysees` directives, schema arg names, Z-up 3D and the
Carapace-only entities, generated from the schemas and the `guide` topics. The LLM writes a project; the user opens it. Batch only, and
until the scripting evaluator (`docs/SCRIPTINGPLAN.md`) lands, LLM-written loops are skipped by the static importer, so this is mainly
documentation.

### B. Paired MCP bridge (`pysees-mcp`)

> The pairing and transport below are shared with native runs: `docs/native-run-and-bridge-plan.md` (the companion, role `agent`
> here and `runner` there) is now the plan of record for them.

A small Node program (§3 B, Implementation), installed into Claude Desktop as a `.mcpb` bundle or run with `npx`, that is an ordinary **stdio MCP server** to the client and a **localhost websocket server** to the Studio tab. The client never sees
the websocket; any client that runs a local stdio server works.

```
LLM client ──stdio (MCP)──► pysees-mcp ◄──ws://127.0.0.1:PORT── pysees.app/studio tab
                              │  tool call  ───────────────────►  adapter → runOp / queries / readers
                              │  result     ◄───────────────────  refs, diagnostics, values, images
                              └─ local files: save, export, report, ground-motion input (under --root)
```

The bridge is a relay plus file access: it holds the tool list (fetched from the tab on pairing, cached so `tools/list` answers before a tab
connects), forwards calls, and touches the disk. It does no modelling and loads no wasm, so it starts fast.

**Pairing (no PySees server involved)**

1. The client starts `pysees-mcp`. It listens on `127.0.0.1` on the first free port of a small fixed range (e.g. 47610–47619) and loads
   or creates a pairing token in its config directory.
2. The first tool call with no tab paired returns "Open the PySees Studio to connect" with a link `https://pysees.app/studio#pair=PORT.TOKEN`,
   and (unless `--no-open`) opens it in the default browser. The fragment never leaves the browser.
3. The Studio reads the fragment, removes it from the URL, and asks: *"Allow the local agent on port 47610 to read and edit this model?"*
   On yes it connects, sends `hello { token, origin, studioVersion, toolSchemaVersion }`, and stores `{ port, token }` in local storage.
4. Later sessions reconnect without a prompt: the Studio tries the stored port (then the range) on load and every few seconds while a bridge
   is expected. A **Paired** indicator in the action bar shows the state, with Pause and Unpair.
5. A typed pairing code (`PORT-XXXX-XXXX`, printed by the bridge) is the fallback when the link can't be opened.

**Security** (any web page can try to reach localhost):

- Bind `127.0.0.1` only. Accept a websocket only when `Origin` is `https://pysees.app` (plus `http://localhost:5173` in `--dev`) and
  `Host` is `127.0.0.1:PORT` or `localhost:PORT` (DNS rebinding). Require the token in `hello`; close on mismatch; rate-limit attempts.
- One paired tab at a time; a second tab is offered "take over", which disconnects the first.
- The tab is the authority: every model change goes through `runOp` and the user sees it. The tab can pause the agent (calls fail with
  "paused by the user"); destructive calls (`new_model`, `apply_template`, `import_script` over unsaved work) and long runs ask in the tab.
- File access only under `--root` (default: the client's working directory); paths outside it are refused. The tab never gets arbitrary
  disk access, only the bytes the bridge reads for a call.

**Browser behaviour**

- `http://127.0.0.1` / `localhost` are "potentially trustworthy", so an HTTPS page may open `ws://127.0.0.1` in Chrome and Firefox. Safari
  must be tested early; if it refuses, Safari users get B through a `--tls` mode (a local certificate) or fall back to C.
- Chrome's Local Network Access asks the user before a public site reaches localhost. That prompt is expected and doubles as consent; the
  Studio explains it before triggering it.
- Background tabs are throttled: long runs already stream from a worker, and the bridge sends keep-alives.

**Lifecycle**

- The client starts and kills the bridge with its session; the tab shows "Agent disconnected" and keeps working. Calls with no tab return
  the pairing message, never hang; calls in flight when the tab closes fail with "tab closed".
- Several client sessions: the second bridge finds the range's first port taken by a `pysees-mcp` (`/whoami`) and relays through it, so the
  tab keeps one connection; tool calls are tagged by session in the activity log.
- Protocol: JSON messages `{ id, type: 'call' | 'result' | 'progress' | 'cancel' | 'turn' | 'hello' | 'bye', ... }`, versioned; a schema
  mismatch tells the user which side to update.

**Implementation**

- **TypeScript on Node**, a workspace package in this repo (`bridge/`, published as `pysees-mcp`), so a protocol change lands with the
  Studio side in one PR and the type checker keeps the two in step. Not in Carapace: the bridge is PySees-specific (origin, pairing, tool
  protocol) and links no Carapace code. Rust and Go were considered; their advantage (a small standalone binary) matters less than one
  language, shared types and a distribution with no per-platform builds or code signing.
- Libraries: the official TypeScript MCP SDK (`@modelcontextprotocol/sdk`, stdio transport), `ws` (Origin, Host and token checked in
  `verifyClient` / the `upgrade` handler before the websocket opens). Roughly 500–800 lines: MCP pass-through of `tools/list` / `tools/call`
  with progress and cancel, the port range, the request map with timeouts, the tool-list cache, file access under the root (`realpath`,
  symlink escapes refused), opening the pairing link, relaying a second session through the first.
- **Protocol** types (`bridge/src/protocol.ts`) imported directly by the Studio's pairing client; `hello` carries the protocol version. The
  tool list itself comes from the tab, so the bridge never changes when tools do. Tested in vitest with the tab side in the same test.
- Bundled to one JS file (esbuild) with no runtime dependencies to install. The MCPB spec says nothing about network access or
  opening a browser, so the localhost websocket and the pairing link need checking in Claude Desktop during the spike.

**Distribution**

- **Claude Desktop: a `.mcpb` bundle** (preferred, lowest friction; spec: `github.com/modelcontextprotocol/mcpb`, formerly DXT, checked
  2026-12-12). Node ships with Claude for macOS and Windows, so a `node` bundle works there with nothing installed: download `pysees.mcpb`
  from the "Connect an AI" page, open it, confirm. The spec does not say Linux Claude Desktop ships Node; Linux users take the `npx` path.
  Manifest:
  ```json
  { "manifest_version": "0.3", "name": "pysees", "display_name": "PySees", "version": "…", "description": "…", "author": { "name": "…" },
    "server": { "type": "node", "entry_point": "server/index.js",
      "mcp_config": { "command": "node", "args": ["${__dirname}/server/index.js", "--root", "${user_config.root}"] } },
    "user_config": { "root": { "type": "directory", "title": "Project folder", "description": "Where PySees may save and read files",
      "default": "${DOCUMENTS}/PySees", "required": true } },
    "tools": [{ "name": "status", "description": "…" }, { "name": "guide", "description": "…" }], "tools_generated": true,
    "compatibility": { "platforms": ["darwin", "win32"], "runtimes": { "node": ">=18.0.0" } } }
  ```
  - `tools` lists only what the bridge answers itself with no tab paired (`status`, `guide`); `tools_generated: true` declares that the
    rest come from the server at run time, which is how the tab-supplied tool list works. Static `prompts` may be listed for the
    workflows in "MCP resources and prompts"; resources are not declared (the spec treats them as dynamic).
  - Dependencies must be inside the bundle (the spec requires bundled `node_modules`); the esbuild single file satisfies this with
    nothing left to install. The bridge creates the root folder if missing.
  - `privacy_policies` is required only for extensions that connect to external services processing user data; the bridge talks only to
    localhost. Link the site's privacy page anyway (the directory will likely want one).
  - Built with the `mcpb` CLI (`npm i -g @anthropic-ai/mcpb`; `mcpb validate`, `mcpb pack`) in CI. Signing (`mcpb sign`, an X.509 code
    signing certificate; self-signed for development) is optional: an unsigned bundle is a valid ZIP. What Claude Desktop shows for an
    unsigned bundle, and the extension directory's submission rules, are not documented in the spec repo; check before release.
- **Other clients (Claude Code, Cursor, VS Code, Cline, Windsurf, Zed, ...): npm**, `npx -y pysees-mcp`. Needs Node, which these users
  nearly always have.
- No native binaries, so no per-platform builds, macOS notarisation or Windows certificates: Node runs the script. A standalone binary
  (`bun build --compile` / `deno compile`) stays possible later for users with neither Claude Desktop nor Node.

**Install**

```
claude mcp add pysees -- npx -y pysees-mcp
```

Claude Desktop: open `pysees.mcpb`. Cursor, VS Code and others: their MCP config with the same `npx` command. The marketing site has a
"Connect an AI" page with each.

### C. In-app assistant (user's own key)

A chat panel in the Studio running the same adapter in-process. The browser calls the provider directly with the user's key, kept in
local storage only, never in saved projects: Anthropic (direct-browser-access header), OpenRouter, OpenAI-compatible endpoints, a local
Ollama with CORS enabled. A thin provider layer maps the tool schemas to each provider's tool-calling format. Screenshots go in as images
where the provider accepts them.

### D. WebMCP

Register the same tools with `document.modelContext` (feature-detected; `navigator.modelContext` was the earlier name) so a browser
agent can drive the tab with no key in PySees. A few lines once the adapter exists; costs nothing where the API is absent.

### MCP resources and prompts (B)

- Resources: `pysees://guide/{topic}`, `pysees://model/summary`, `pysees://schemas/{fn}`. Clients that ignore resources get the same
  through `guide` and `command`.
- Prompts: `build-from-description`, `check-model`, `run-and-summarize`, `write-report`: short workflows that tell the model the order of
  tools (describe → define → draw → check → run → summary → equilibrium).

## 4. Trust and review

Engineering mistakes from an LLM are quiet. In the tab:

- **Activity log** (a panel beside the model panel): every call, its arguments, result summary and diagnostics; created objects
  clickable to select them; screenshots inline.
- One labelled undo step per assistant turn; Undo in the log reverts a turn.
- After each turn, the changed objects are highlighted briefly in the viewport.
- `check()` diagnostics are shown to the user as well as returned.
- No silent unit guessing; replies and reports state units.
- Results answers cite case/combo, step, member id and station.
- Long runs and project-replacing calls need confirmation in the tab.
- The report separates computed values from LLM prose.

## 5. Implementation order

1. **Result readers out of hooks**: plain async readers over the results store (frames, layout, scene index), the hooks rebuilt on them.
2. **Adapter core** (`lib/llm/`): selectors, unit boundary, refs/revision, turn grouping, the read and build tools. Test in Node
   (`llm.test.ts`) by rebuilding a verification case and a template purely through tools.
3. **Analysis, run, results and debugging tools**, `screenshot` (off-screen render of the scene at a view), `check` lint.
4. **Bridge**: `bridge/` TypeScript package (stdio MCP + websocket + files), shared protocol types, Studio pairing (fragment, prompt, indicator, reconnect), activity log.
   Spike first: two tools over the bridge in Chrome, Firefox and Safari, including Chrome's Local Network Access prompt.
5. **Evaluate** with real prompts in two or three clients: portal frame pushover, 3-storey stud box, flat slab modal, a failing model to
   debug. Fix the tool surface, not the prompts.
6. **Reporting**: `report`, exports, saved plots.
7. Distribution: `.mcpb` bundle (tested by installing in Claude Desktop on macOS and Windows), npm package, "Connect an AI" page.
8. In-app assistant (C), WebMCP (D), generated spec (A).

## 6. Docs to update when implemented

- `AGENTS.md`: replace "No local-agent / websocket … connectivity anywhere in the UI" with the narrower rule: the UI may pair with the
  user-run `pysees-mcp` bridge over localhost for LLM tools only; analysis stays in the browser on Carapace; no OpenSees process and no
  PySees server compute. Add the adapter and bridge to the architecture notes.
- Marketing site: "Connect an AI" page (install per client, pairing, what the agent can and can't do, privacy: nothing goes through
  pysees.app; for batch analysis without a person watching, export to OpenSees or use Carapace's CLI or Python package).

## Open questions

- Should `run` start automatically after edits when results are stale, or only when asked? (Default: only when asked; small static runs
  without confirmation, transient and large runs with.)
- Screenshot budget: size and how many per turn before they crowd the context.
- How much of the tool list can be generated from the registry before tool choice degrades? Start curated; generate only thin wrappers.
- Whether to sign the `.mcpb` (`mcpb sign`) and what Claude Desktop shows for an unsigned bundle.
- Whether the report should also produce a PDF in the tab (print stylesheet) or leave that to the user.
