---
paths:
  - "src/app/components/**"
  - "src/app/lib/editor/**"
  - "src/app/lib/underlays/**"
  - "src/app/lib/{hotkeys,sceneStyle,combos,sectionCuts,memberDetail,shellContour,modelTables}*"
---

# UI

Paths are relative to `src/app` unless they start with `src/`, `scripts/`, `docs/`, `bridge/` or `public/`.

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
The section box (`SectionBoxLayer.tsx`, dragged by its face arrows) keeps what it partly holds and `ClipGroup.tsx` cuts it: model layers go inside that
group, and a new `ShaderMaterial` there needs three's clipping chunks and `clipping: true`.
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
Walls' integrated forces (`lib/wallPiers.ts`; diagrams `lib/wallDiagrams.ts`, `r3f/WallDiagrams.tsx`; outlines and mesh lines told apart by `r3f/meshEdges.ts`),
section cuts (`lib/sectionCuts.ts`, `planCut`, `SectionCutsPanel`, `r3f/SectionCutsLayer.tsx`), member detail (`MemberDetailPanel`,
`lib/memberDetail.ts`), result hover (`r3f/ResultHover.tsx`) and shell contours (`lib/shellContour.ts`, `ContourLinesLayer`) read through it.
