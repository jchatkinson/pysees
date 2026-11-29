# Operations Registry Plan

**Status:** implemented (2026-11-29), steps 0–9. See *Implementation notes* at the end for where the code differs from the plan below; the plan text is kept as the design record. Reviewed against the code before implementation (Codex, 2026-11-29).

## Goal

Every action that changes the project is a **named, typed, pure operation**, reachable the same way from the ribbon, a hotkey, the command palette, the context menu, a dialog, a viewport tool, and later scripting and LLM tools. The UI gathers input; operations do the work.

## Where the code is today

What already works:

- **Pure kernels.** Most model changes exist as pure functions: `applyModelWrites` / `deleteEntity` (`lib/modelWrite.ts`); move, copy, mirror, divide, merge, nodal/member loads, rigid diaphragms (`lib/editor/edit.ts`); flexible diaphragms (`lib/diaphragms.ts`); `meshShells`; `DrawBatch` (`lib/editor/draw.ts`); `drawStudWall`, `rebuildStudWall` (`lib/studWalls.ts`); `lib/floors.ts`; selection queries (`lib/editor/selectBy.ts`); templates.
- **One command table.** `components/ribbon/commands.ts` (`COMMANDS`, `RIBBON_TABS`, `runCommand`) drives the ribbon, the hotkeys and the Ctrl/⌘+K palette (`CommandPalette.tsx`); the context menu reuses it (`SceneContextMenu.tsx`).
- **One project contract.** `ProjectDocument` (`lib/project/types.ts`) already describes everything a saved project holds.

What is missing:

1. **Commands take no arguments.** `RibbonCommand.run(s)` opens a dialog (`setEditDialog`, grids/levels, units, combos), switches a tool, toggles a setting, or, for a few (Merge), calls a kernel and commits inline. Opening a dialog is in the table; the change the dialog makes is not. Nothing can call "copy these ids by (dx, dy, dz), 3 times".
2. **The change logic lives in components**: `EditDialog`, `r3f/ToolLayer` (draw tools, including inline floor creation), `StudWallCard`, `FloorCard`, `SelectionPanel` (property, supports, diaphragms), `r3f/OpeningGrips`, `MaterialDialog`, `sections/SectionDialog`, `LoadsTable`, `DrawOptions` (creates sections), `CommandForm`, `CombosDialog`, `SectionCutsPanel`, `FileGroup`, `InitModal` (templates, including the rowhouse's underlay fetch). The context menu's own inline items mostly change selection or panels, not the model.
3. **Some logic lives in store actions**: `deleteSelection`, `initModel`, `newModel`, `loadProject` (also resets results, selection and view state), `assignUnits`, grid/level/underlay CRUD, `applyUnderlayPick` (writes calibrated underlay transforms), analysis history edits.
4. **History is inconsistent.**
   - Model: snapshot stack (`modelPast` / `modelFuture`, `pushModelPast`), unlabelled.
   - Analysis: undo/redo only move the execution **cursor**; edits, deletes and reorders are not undoable.
   - Layout (grids, levels, underlays) and report state (combos, section cuts): no undo.
   - `assignUnits` changes the model without a snapshot.
5. **Ids come from several counters**: `model.nextIds`, the grid/level/underlay counters in the store, the combo set's own `nextId`. Fixes and masses are keyed by node id; pattern and section children by parent and index.

## Design

Three kinds of thing, kept apart:

| Kind | What it is | Examples |
|---|---|---|
| **Operation** | Pure change of project state | copy, draw a wall, add a level, set combos |
| **Query** | Read of project state or results, may be async | select-by, section-cut forces, member detail |
| **Effect** | Side effect, store/UI only | run/cancel analysis, clear stored results, file picking and download, PDF storage, camera |

Commands (ribbon, hotkeys, palette, context menu) can trigger any of them.

### Project state

Operations read and write a typed `ProjectState`, shaped after `ProjectDocument` so save/open map onto it directly:

```ts
interface ProjectState {
  model: Model
  analysis: AnalysisHistory
  layout: { gridlines; levels; underlays; nextGridId; nextLevelId; nextUnderlayId }
  report: { comboSet: ComboSet; sectionCuts: SectionCut[]; savedPlots: SavedPlot[] }
  unitPrefs: UnitPrefs          // display only; base units live in model.config
}
```

Display state (view mode, visibility toggles, results view, panels, camera) is not project state and never goes through ops.

### Operations (`lib/ops/`)

```ts
interface OpContext {
  project: ProjectState
  selection: Selection          // see Selection below
  view: ViewMode                // for defaults (current story / elevation)
}

interface OpDef<P, O = void> {
  id: OpId
  label: string
  tip?: string
  history: 'snapshot' | 'cursor' | 'replace' | 'none'
  validate: (ctx: OpContext, params: unknown) => { params: P } | { diagnostics: Diagnostic[] }
  defaults?: (ctx: OpContext) => Partial<P>
  enabled?: (ctx: OpContext) => true | string           // string = why not
  apply: (ctx: OpContext, params: P) => OpResult<O>
}

interface OpResult<O> {
  project?: Partial<ProjectState>     // slices that changed
  selection?: SelectionIntent         // applied through the existing selection actions
  refs?: { created: EntityRef[]; reused: EntityRef[] }  // DrawBatch can reuse nodes
  output?: O                          // typed: save/export text, created ids, counts
  diagnostics: Diagnostic[]           // any error = nothing applied
  message?: string                    // status line
}
```

- **Pure**: no store, React, DOM, IndexedDB, worker or fetch access. Runs headless.
- **Typed by id**: an `OpRegistry` type map (`{ 'edit.copy': OpDef<CopyParams, CopyOut>; ... }`) so `runOp('edit.copy', params)` checks params and output at compile time.
- **Params are TypeScript types with an explicit `validate`**, not a new schema language. Where a param list maps onto `ArgDef` cleanly (move offsets, divide count), a form can be generated from it; nested inputs (framing, point lists, selections) keep their existing specialized UI.
- **Units**: params are numbers in **model units**. Text parsing and display conversion (`makeUnitContext`) happen once, at the input boundary (forms, palette, scripting, LLM adapter), never inside `apply`. Per-DOF vectors keep their force/moment (`dofForce`) tagging, and 2D/3D layouts stay as they are.
- **Ids**: each domain allocates from its own counter, all in `ProjectState` (`model.nextIds`, layout counters, `comboSet.nextId`). Results report `EntityRef`s (`{ kind, id }`, or `{ kind, parent, index }` for children, node id for fixes/masses), split into created and reused.

### Selection

```ts
interface Selection {
  scene: { nodes: number[]; elements: number[] }
  entity: { kind: ModelDeletableKind; id: number } | null    // left-panel selection
  analysis: { index: number | null; insertAt: number | null }
  previous: { nodes: number[]; elements: number[] } | null
}
```

Ops return a `SelectionIntent` (select created, clear, keep); the store applies it through `setSceneSelection` and the existing synchronization (`selectedModelEntity`, pattern-child editing, the `previousSelection` subscription), rather than assigning arrays directly. Selection-only actions (`select.*`) are queries returning a selection, with `history: 'none'`.

### History policies

Decided per op, not one rule:

- `snapshot`: model change, one undo step (most ops).
- `cursor`: analysis cursor move (as today's analysis undo/redo).
- `replace`: new/open/import/template; replaces the project and resets results, selection and view, as `loadProject` / `initModel` do now.
- `none`: selection, report and layout edits until their undo is decided.

Labelled undo ("Undo Copy") is added by changing `pushModelPast` to carry a label, with a generic label for writers not yet migrated, so every existing writer and both stacks change in one commit. Analysis, layout and report undo stay as they are until step 7.

### The runner

- `executeOp(ctx, id, params)`: pure; `validate`, `enabled`, `apply`.
- Store `runOp(id, params)`: builds the context, calls `executeOp`, applies the result per the op's history policy, applies the selection intent and status. Results invalidation stays the existing store subscription.

### Queries and effects

- **Queries** (`lib/queries/`): pure where they can be (`select.by`, `select.inView`, `select.similar`); result queries take resolved data (a results frame source, the derived results model from `useResultsModel`) as input, so `sectionCuts.evaluate`, member detail and wall takedown stay pure calculations behind an async loader. Section-cut **definitions** are report state changed by an op; their **forces** are a query.
- **Effects** stay store actions: `runCarapace`, `cancelCarapaceRun`, `clearResults` (deletes stored results), file pick/download, PDF bytes in IndexedDB, the rowhouse template's sheet fetch. A command may chain an effect and an op (fetch sheets → `template.apply` → `underlay.add`).

### Commands (UI)

- UI-only commands stay as they are: view, toggles, zoom, fly, panels, results display.
- Op commands reference an op (`{ op: 'edit.merge' }`). With complete defaults they run directly; otherwise they open the existing dialog/form. Generated forms inside the palette come later, once representative ops have proven the boundary.
- **Interactive tools keep their own previews.** Draw previews today render points, lines, bays and outlines without building a model; opening drags move a box and rebuild the wall only on release. That stays: previews use shared lightweight geometry and validation helpers, and the tool commits **once**, through one op, on completion. `apply` is never called per pointer move.
- Hotkeys bind command ids (see Hotkeys).

### Hotkeys

**Rule: every ribbon and menu item is reachable from the keyboard.** That includes the File group and the custom ribbon controls (story picker, load patterns, case list, select-by, playback), not only `COMMANDS` entries. Two mechanisms cover it, since ~100 items can't all have a single-chord shortcut:

1. **Key tips (every item).** Office-style ribbon sequences: press and release `Alt` (or `/`), badges appear on the tabs; a tab letter shows badges on that tab's items; one or two letters run the item (`Alt E C` = Edit › Copy). Generated from `RIBBON_TABS`, so a new ribbon item gets one with no extra work:
   - letters derived from labels, first free letter, deterministic; an optional `keytip` on a command or group pins one;
   - custom controls expose their parts as items (`Alt R C` opens the case list, then arrows/type-ahead; playback has first/prev/play/next/last items);
   - `Esc` backs out one level; badges are drawn in the ribbon, not the viewport;
   - the context menu gets the same letter accelerators (underlined), and dialogs keep normal focus/tab order.
2. **Direct shortcuts (frequent items).** Single chords bound to command ids, as today's 11 (`mod+z`, `f5`, `f`, `delete`, `pageup`, ...). A default keymap in `commands.ts` covers at least: save, open, new, import/export; the draw tools; move, copy, mirror, divide, merge; select all/invert/previous/clear; views (3D, plan, elevation, next/prev story); run, clear results; result types; isolate/show all; palette. Mnemonic single letters only where the viewport has focus and no tool claims them.

Also:

- **Palette** (Ctrl/⌘+K) lists every command and op, showing its shortcut, or its key tip when it has none.
- **Ops without a ribbon item** get a generated command (from the op's label/tip), so they are in the palette and bindable; nothing reachable only by mouse.
- **Actions that need input**: the hotkey opens the op's dialog prefilled from `defaults(ctx)` and the op's last params for this session; `mod+shift+r` repeats the last op with the same params on the current selection (`Repeat Copy`).
- **Scopes**: each binding has a scope, `global`, `viewport` (canvas focused, no tool claiming the key), or `tool` (the active tool's own keys: `Esc`, `Shift`, `Alt`, `Enter`; fly mode's WASD/QE). Form fields ignore hotkeys as now (`shouldIgnoreHotkeys`); the dispatcher checks scope before `enabled`.
- **Platforms**: `mod` = Ctrl or ⌘ for every binding; avoid chords the browser or OS reserves (`mod+w`, `mod+t`, `mod+n`, `mod+shift+…` in some browsers) or `preventDefault` them where allowed (`mod+s`, `mod+o`).
- **User keymap**: overrides saved with display prefs (`display` directive and local storage); a Keyboard shortcuts dialog (from the palette and Help) lists every command with scope, default and current binding, edits by pressing the chord, and warns on conflicts.
- **One dispatcher**: `lib/hotkeys.ts` reads the effective keymap (defaults + user overrides) and the key-tip state; components register no ad-hoc key listeners except tool/gesture keys.

## Operation catalogue (first pass)

| Group | Ops | Moves logic from |
|---|---|---|
| Project (`replace`) | `project.new(ndm, ndf, units)`, `project.open(doc)`, `project.import(text, lang)`, `template.apply(name, params)` | `initModel`, `newModel`, `loadProject`, `FileGroup`, `InitModal`, `ImportScriptDialog` |
| Project output (`none`) | `project.save` → text, `project.export(lang)` → text | `serializeProject`, `exportScript` (download stays an effect) |
| Units | `units.assign(base)` (`snapshot`, fixes today's missing undo) | `assignUnits` |
| Entities | `entity.write(writes[])`, `entity.delete(refs[])`, `entity.removeChild` | `CommandForm`, `MaterialDialog`, `SectionDialog`, `LoadsTable`, `DrawOptions`, `modelWrite.ts` |
| Edit | `edit.move/copy/mirror/divide/mesh/merge`, `edit.deleteSelection` | `EditDialog`, `commands.ts` (merge), `deleteSelection` |
| Assign | `assign.nodalLoad/memberLoad`, `assign.support` / `support.remove`, `assign.property`, `diaphragm.rigid/flexible/remove` | `edit.ts`, `diaphragms.ts`, `SelectionPanel`, support tool |
| Draw | `draw.frame/quickBeam/quickColumn/shell/studWall/floor` | `ToolLayer`, `DrawBatch`, `drawStudWall`, `floors.ts` |
| Walls / floors | `wall.update`, `wall.opening.add/update/delete`, `floor.update` | `StudWallCard`, `OpeningGrips`, `studWallOpenings.ts`, `FloorCard` |
| Layout | `grid.*`, `level.*`, `underlay.add/update/remove/setTransform` | grids/levels dialog, store layout actions, `applyUnderlayPick` |
| Analysis (`snapshot` of history / `cursor`) | `analysis.add/insert/update/move/delete/toggle`, `analysis.undo/redo` | store analysis actions, `AnalysisPanel` |
| Report | `combos.set`, `sectionCuts.set`, `plots.save/update/rename/delete` | `CombosDialog`, `SectionCutsPanel`, saved-plot actions |

**Not ops:** presentation state, underlay pick gestures (only their committed transform is an op), material preview, results display, and the effects above.

## Migration order

Each step lands on its own, keeps behaviour identical, and adds headless tests for its ops.

0. **Keyboard access** (independent of ops; can land first): key tips generated from `RIBBON_TABS`, custom controls and the File group exposed as key-tip items, binding scopes in `lib/hotkeys.ts`, the default keymap. Every later step adds its new commands to the keymap; the coverage test (below) keeps it honest.
1. **Scaffold**: `ProjectState` (plus `toProjectState` / store apply), `OpRegistry` types, `executeOp`, store `runOp`, history policies, labelled `pushModelPast` (all writers at once). Port `edit.merge` and `edit.deleteSelection` (no params).
2. **Edit dialog and assign**: `edit.move/copy/mirror/divide/mesh`, `assign.nodalLoad/memberLoad`. `EditDialog` keeps its fields and calls the ops; check units and mixed force/moment DOFs match today.
3. **Selection queries**: `select.*`; the select-by control and context menu call them.
4. **Project and templates**: `project.*`, `template.apply`, `units.assign`. Keep `loadProject`'s resets and the rowhouse underlay workflow (effect chain) intact.
5. **Entity forms**: `CommandForm`, `MaterialDialog`, `SectionDialog`, `LoadsTable`, `DrawOptions` section creation, `SelectionPanel` (property, supports, diaphragms).
6. **Draw tools and wall/floor editing**, tool by tool: each tool commits through one `draw.*` op; previews unchanged. Then `wall.*`, `floor.*`, opening grips (commit on release).
7. **Layout, analysis, report**: grid/level/underlay ops, analysis history ops, combos, section cuts, saved plots. Decide here whether layout, report and analysis edits join a labelled undo stack.
8. **Repeat and keymap UI**: repeat-last-op, user keymap overrides and the Keyboard shortcuts dialog.
9. **Enforce**: the store stops exposing model-mutating actions (`editModel`, `writeModelEntity(ies)`, `deleteModelEntity`, `removeModelEntityChild`, `deleteSelection`, layout/analysis/report setters) to components; they become internal to `runOp`. TypeScript then catches any direct mutation, which an import-ban test would miss.

## Tests

- Per op: headless `executeOp` on a small project (resulting state, created/reused refs, diagnostics, disabled cases), next to the existing kernel tests.
- Registry: ids unique, every op command references an existing op, every op has a history policy.
- Keyboard coverage: every item in `RIBBON_TABS` (including custom controls and File) has a key tip, and every op has a command; no two key tips collide within a tab; no two bindings collide within a scope (defaults, and defaults + a sample user keymap); no default uses a reserved browser chord.
- Store: `snapshot` ops make exactly one labelled undo step; error results change nothing; `replace` ops reset what `loadProject` resets today.
- A smoke test that builds a template, edits it, adds combos and saves it using only ops; the saved text equals the UI path's.

## What this enables

- Every ribbon/menu item and project action reachable from the keyboard (key tips, shortcuts, palette), user-remappable, plus labelled undo and repeat-last.
- `docs/SCRIPTINGPLAN.md`: script calls map to ops.
- `docs/llm-integration-plan.md`: LLM tools are adapters over ops and queries.
- Repeat last op and macros, later.

## Open questions

- Layout, report and analysis undo: one labelled stack for everything, or keep them separate? (Step 7.)
- Should analysis undo restore edits (snapshot) instead of moving the cursor?
- Generated param forms in the palette: worth it, or are the existing dialogs enough?

## Implementation notes (2026-11-29)

Where the code ended up differing from the plan above:

- **Files**: `lib/ops/{types,registry,edit,draw,entity,layout,analysis,report,project,select}.ts`; store `runOp`, `projectState`, `opContext`, `applyOpResult` in `store/useAppStore.ts`; keyboard in `lib/hotkeys.ts`, `components/ribbon/{commands,keymap,keyTipsState}.ts`, `KeyTips.tsx`, `ShortcutsDialog.tsx`, `FileDialogs.tsx`; file effects in `lib/fileActions.ts`.
- **Enforcement** is complete: the store no longer has `editModel`, `writeModelEntit(y|ies)`, `deleteModelEntity`, `removeModelEntityChild`, `deleteSelection`, `initModel`, `newModel`, `loadProject`, `assignUnits`, the grid/level/underlay CRUD, the analysis edits or the combo/section-cut setters. `savePlot` / `updateSavedPlot` and `applyUnderlayPick` / `startUnderlayPick` remain as store actions that read display state and then run an op.
- **`enabled` gates context runs only.** `executeOp` checks `enabled` when it runs on `defaults` (a command or hotkey); explicit params are checked by `validate`, so a tool can run `assign.support` on the clicked node while nothing is selected.
- **Draw ops**: one `draw.member` serves the frame, quick beam and quick column tools; `draw.shell`, `draw.studWall`, `draw.floor`. "All stories" is a `story: { from, to }` param, so a multi-story draw is one op and one undo step.
- **Templates**: `template.apply` covers every starter (including `grid` and `rowhouse` with its stored sheets as underlays) through `templateInit`; `project.init` is the plain new model; the rowhouse PDF fetch stays an effect in `InitModal` before the op.
- **`project.save`** takes the display state as a param (`captureProject(...).display`) because display is not project state; `project.export` returns the plain script text.
- **Report state** includes saved plots (`plots.save/update/rename/delete`); `activeSavedPlotId` stays display state, cleared by the store when its plot goes.
- **Undo**: model ops are labelled (`modelPast: { label, model }[]`, status "Undid Move."). Layout, report and analysis edits keep their earlier behaviour (no undo; analysis undo moves the cursor). The open questions below are still open.
- **Generated commands**: `opCommand(op, icon)` builds a command from an op (label, tip, enabled, run on defaults) for ops with no ribbon button (`assign.support`, `support.remove`, `diaphragm.rigid`, `diaphragm.remove`, `analysis.undo/redo`); the Edit tab gained a Supports group with them. Ops reached only through their own form or tool are marked `internal`; the test requires a command for every other op.
- **Scopes follow the chord** instead of a per-binding field: a bare or Shift/Alt + printable key is a viewport key (off while a dialog, menu or key tips are open), anything with `mod` or a named key is global. Tool and fly keys are consumed by their own capture listeners first, as before.
- **Key tips**: a tab of up to 26 items gets one letter per item; a longer tab gives its first 25 items one letter and the rest two (the one letter left over, then a letter of the item). Copy and Move pin `C` and `M` on the Edit tab. Alt is a tap (released without another key); `/` also opens them.
- **Repeat last** is `mod+.` (`mod+shift+r` is the browser's hard reload). It reruns the last model op with its params, the selection swapped in (`reselect`, default: `nodes` / `elements` become the current selection).
- **User keymap** is kept in local storage only, not in the project file: shortcuts belong to the person, not the model.
- **Default keymap**: File `mod+alt+n` / `mod+o` / `mod+s` / `mod+i` / `mod+e` / `mod+shift+e`; tools `v l b c h w j t` (`shift+a` all stories); edit `m`, `shift+c/m/d/h/j`, loads `shift+n` / `shift+l`; select `mod+a`, `alt+i/p/v`, `escape`, `delete`; isolate `i` / `shift+i`; views `alt+1/2/3`, `o`, `x`, `shift+f`, `pageup/pagedown`, zoom `=`, `-`, `f`; run `f5`, clear `shift+f5`; results `0`–`9`, `r n u`, `alt+f`, `alt+m`, `p`, combos `alt+c`; palette `mod+k`, shortcuts `mod+/`, repeat `mod+.`. Display toggles and the Define dialogs are reached by key tips and the palette.
- **Not verified in a browser** at the time of writing: key-tip badges and focus behaviour of the Select / dropdown pickers opened from key tips.
