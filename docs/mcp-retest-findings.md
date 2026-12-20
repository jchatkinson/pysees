# MCP retest (branch mcp-test-fixes, 45c4360)

Retested 2026-12-20 against [mcp-test-findings.md](mcp-test-findings.md).

**Setup.** pysees-mcp 0.1.0 from `bridge/src/main.ts` (`--dev`, dev Carapace binary) was paired with a fresh Studio tab on the
dev server (bundled wasm v0.1.5). Tool calls went over stdio as an MCP client ("retest"), the same path Claude Desktop uses. The
extension itself was not used, so D38 and D39 could not be exercised.

**Models.**
- A 3D portal frame (m, kN).
- A 6 × 6 × 3 m shell box: 4 walls and a slab.
- The frame3d template, with rigid diaphragms and a mass source, then without them.
- The 2D frame template with an AT2 time history.
- The studBuilding template.
- A 3D 5 m grid model, for the PDF underlay test.

Legend: ✅ fixed · 🟡 partly fixed · ❌ not fixed · ⚪ not exercised.

## A. Wrong results or silent failures

| # | Result | What the retest showed |
|---|---|---|
| 1 | ✅ | `draw_members` `E: "25 GPa"` is stored as 25000000 (kPa); `A: "0.16 m^2"` and `Iy: "0.00213 m^4"` are converted too. The runs converge. |
| 2 | ✅ (new bug below) | Rigid diaphragms plus a lateral mass source run. Mass is gathered at the diaphragm masters (38–40), which the export confirms. **But see N1:** the modal results with diaphragms are wrong. |
| 3 | ✅ | Both the `check` warning and the lint now say the unclaimed pattern *is applied* in the first static stage. |
| 4 | ✅ | Without a step, a spectrum case gives "CQC of 6 modes, unsigned". `step: k` gives mode k+1 alone. Base shear Fx = 2.448 MN matches 0.85 × 366,981 kg × 0.8 g. |
| 5 | ✅ | NBC 5 `D ± E`: dx = 0.0636 m, and the envelope's max and min are ±0.0636. |
| 6 | ✅ | +5 kPa on a CCW slab: the reply says `acts along 0,0,-1 (down)`. ΣFz = 180 kN = 5 × 36. |
| 7 | ✅ | `edgeSupport` along 4 base lines fixes 24 mesh nodes (7 per edge, corners shared). The error without `from`/`to` is clear. |
| 8 | ✅ | A box nodal load at a wall/slab corner reports "Loaded 1 node". ΣFx = −10.0 kN. |
| 9 | ✅ | `draw_members` returns `localAxes` per member group plus an `axesNote`. Global member loads `[0,0,-10]` map to wz = −10. |
| 10 | ✅ | Deleting the beam removed its member loads from the pattern. |
| 11 | ✅ | An import that is all errors is refused, and the model is untouched. `undo` after `import_script` restores the replaced project. Minor: the restored project's own undo history is gone (the next undo returns `[]`). |

## B. Missing capabilities

| # | Result | What the retest showed |
|---|---|---|
| 12 | ✅ (issues below) | The `underlay` tool works end to end; see the PDF alignment test below. `status` and `describe_model` list underlays, and plan screenshots frame the sheet. |
| 13 | ✅ | `assign propertyArgs` with `Iy: "0.0081 m^4"` updated the beam. |
| 14 | ✅ | `wall_forces` gives whole-wall P/V/M, segments (q, chords) and, with `takedown: true`, the takedown. Minor: takedown entries are strings with undocumented `J` / `C` suffixes (`"8031.74 J"`). |
| 15 | 🟡 | `{ level: "L1" }` works. But a layout from `set_layout` has no base level label, so `{ level: "Base" }` fails ("Levels: L1"), and `level: 0` means L1. The base nodes can't be targeted by level; `{ supports: true }` only works once supports exist. |
| 16 | 🟡 | `results_summary` on a time-history case now has `overCase`: peak \|disp\|, accel, forces and the base-shear extremes with their times. ❌ **`history` still decimates.** At 12 points (every 167th step) the largest dx is 0.0090 m, but the real peak is 0.0244 m. There is still no min/max per bucket. |

## C. Misleading or noisy replies

| # | Result | What the retest showed |
|---|---|---|
| 17 | ✅ | Run errors are readable now: "Failed to converge (step 1). Check supports and units…". The `massOnConstrainedDof` case no longer occurs (item 2). The run `stage` follows the stages. |
| 18 | 🟡 | `check` decodes in Carapace, and there is lint for non-numeric args (in the code; not triggered, since unit strings now convert). **New false positive:** a model supported only by `edgeSupport` gets "No supports: the structure is a mechanism" from `check`, yet it runs fine. |
| 19 | ✅ | The shell `results_summary` gives `maxShellResultant` with 8 components. |
| 20 | ✅ | `member_forces` on an area gives one row: the largest resultant per length of each component and the shell where it occurs. Minor: `at` in `results_summary` is the area id, but in `member_forces` it is a mesh piece id. |
| 21 | 🟡 | The reply now gives component and range. Still: no legend in the image, and mesh lines are drawn over the contour. **New:** without `component` it reports `"component":"default"` with a range mixed across components (min −12.57 is Nx, max 9.12 is Qx). With `component: "M11"` (the tool's own example) it draws no contour and returns `range: null`, with no error; the components are named Mx/My/…. |
| 22 | 🟡 | `moment` picks My for the in-plane frame. A deformed shape at a time-history step carries a note about `scale`. ❌ **A 2D model still opens in 3D perspective.** The cause: `view.ts:16` sets `view: a.view ?? '3d'`, so storeHost's face-on test (`ndm === 2 && view.view !== '3d'`) never fires. An explicit `view: "elevation"` gives the face-on image. |
| 23 | 🟡 | Case ids are still `static-load` and `static-load-2`. But results list `loads: "Dead"`, `case` accepts the pattern name, and the combo names read `NBC 2: 1.25 × Dead Load + 1.5 × Live`. A pattern is named only by a `# Name` comment above it in `define` (works, but `define`'s description doesn't say so). The pattern that `ground_motion` makes has no name. |
| 24 | ✅ | `describe_model` adds `notInNodalTotal: { eleLoad: 1 }`, and the loads guide says reactions give the whole load. |
| 25 | ✅ | Steel02 `fy` shows `example 50, note: "placeholder, not in model units"`. |
| 26 | ✅ | `commands()` lists only the 16 commands `define` accepts. |
| 27 | ✅ | `define` converts `'200 GPa'` and `'0.2 m'` and reports the conversions. `section_cuts` `at: "5 m"` gives 5. |
| 28 | ✅ | A load on a missing node is refused: "no node 99 … Nothing was applied". |
| 29 | ✅ | `mass_source` without `g` uses 9.80665 m/s². |
| 30 | 🟡 | Still no defaults, but the error names both `ga` and `chordEa`, explains each, and says `interiorEa` defaults to `chordEa`. |
| 31 | 🟡 | Documented in `undo`'s description. But the window slides (20 s after the *last* call), so an agent working steadily never closes a group. `undo(1)` after about 25 changes over several minutes (draw, supports, loads, runs, deletes) reverted all of them, back to the empty `new_model`. A cap on group length or age would stop one step swallowing a whole session. |
| 32 | 🟡 | Template list gives units per template; `rowhouse` is listed. frame and frame3d no longer warn about `wipe-analysis` (`check` is clean). Still 10 templates (flatPlate … rowhouse) list no parameters. |
| 33 | ✅ | `ground_motion` without `direction` gives a `next` that names the UniformExcitation step. `peak` reads `"0.20502 g"`. **New:** see N3, AT2 parsing. |
| 34 | ✅ | `history` accepts `kind: accel, component: dx`. |
| 35 | ✅ | `areas`, `loads`, `wood`, `combos`, `dynamics` and `underlays` topics exist and are accurate. |
| 36 | ✅ | `pluralKey` handles timeSeries. Property names show `Iy= Iz=`. `cancel` with no run says "No run in progress". `edit`'s error is "The target has no nodes or elements". |
| 37 | ✅ | `ops.wipe(); ops.model(...)` and `ops.node(1,…); ops.node(2,…)` on one line import correctly. |

## D. Client and environment

| # | Result | What the retest showed |
|---|---|---|
| 38 | ⚪ | Needs Claude Desktop. |
| 39 | ⚪ | `bridge/release/manifest.json` has a `runs` directory setting mapped to `PYSEES_ROOT`, and `main.ts` reads it. Not exercised in the extension. |

## PDF underlay alignment test (pysees-test-plan-L2.pdf)

**The drawing.** A 1:100 L2 framing plan: grids 1–3 and A–C at 5 m, 9 columns, perimeter beams and a 0–5 m scale bar. The page is
1191 × 842 pt (A3 landscape). The PDF content stream puts A1 at page (300, 250) and C3 at (583.46, 533.46), and the scale bar
runs from x = 300 to 441.73 at y = 130.

**The model.** 3D, m/kN, with `set_layout x [5,5], y [5,5], stories [3.5,3.5]`, so the grids carry the same labels as the drawing.

| Step | Result |
|---|---|
| `add` (file path, level L2, scale "1:100") | ✅ Scale 0.0352778 m/pt; reports the covered rectangle. |
| `page_text` | ✅ Grid bubbles 1/2/3 at 141.73 pt spacing (= 5.00 m at 1:100), A/B/C, the title block and the scale bar text, with their model positions. |
| `screenshot view plan` before aligning | ✅ Frames both the model and the sheet (the sheet sat 10 m up and right). |
| `place align` with 2 points estimated from `page_text` ((299.9, 250) → A1, (583.4, 533.5) → C3) | ✅ `alignCheck` lands at (0, 0) and (10, 10). The derived scale is 1:99.99. The true intersections land within 3.5 mm. In the plan screenshot the drawing's column squares sit on the model's grid intersections. |
| `place align` with the exact points | ✅ Rotation 1e-14°, scale 1:100.002. |
| `place calibrate` on the scale bar ("5 m") | ✅ 1:100.002. |
| `place scale "1:200"`, `rotationDeg: 30`, then realign | ✅ The realign recovers rotation 0. |
| `update crop` / opacity / `crop: null` | ✅ `covers` follows the crop. |
| Two underlays, `place` without `id` | ✅ "Give id: there are 2 underlays (…)". |
| `remove` by name; `list` | ✅ |
| `status` / `describe_model` | ✅ List the underlay. |

Problems found:
- **U1. `page_text` gives only each text run's baseline-left point, with no width.** To find a bubble's centre (the grid line), the
  agent has to guess the glyph width and cap height (here +3.9 pt in x, +5 pt in y). A misjudged guess shifts the sheet: 4 pt is
  14 cm at 1:100. Returning each item's width (pdf.js gives it) or its centre would remove the guess. Better still, return the
  drawing's line segments, so the agent can align on the grid lines themselves.
- **U2. With `knockout: false` the sheet is solid black in screenshots,** at both opacity 1 and 0.6, and the drawing's lines can't be
  seen. With knockout on it renders correctly. `renderPage` passes `background: 'white'` to pdf.js v6. Either that option is
  ignored, or the capture loses it. Not yet checked in the live viewport: the view picker was disabled in the Results tab.
- **U3. The `page_text` `text` filter is a plain substring match.** `"A"` also matches "LEVEL 2 FRAMING PLAN", and `^[123ABC]$`
  returns nothing. Say so in the description, or accept a regex.
- **U4. `keepScale: true` keeps the *current* scale, not the declared drawing scale.** After a two-point align at 1:99.99, it stays
  at 1:99.99. That's reasonable; the description could say so.

## New findings

- **N1. ✱ Modal analysis with rigid diaphragms misses repeated modes.** frame3d (square, symmetric) with rigid diaphragms on B–D:
  - Carapace periods: 0.7009, 0.6252, 0.2120, 0.1920, 0.1180, 0.1089 s. Mode 1 is diagonal (0.4255 X and 0.4255 Y), and the cumulative
    mass after 6 modes is only 50%.
  - OpenSees on the exported script (`eigen -fullGenLapack 6`): 0.7009, **0.7009**, 0.6252, 0.2120, **0.2120**, 0.1920 s, with 85% X
    in one mode and 85% Y in the other. Carapace drops the second mode of every degenerate pair.
  - Without diaphragms, Carapace finds both modes of each pair (0.49686 s × 2, 85% each).
  - So the X spectrum through diaphragms gives equal Fx and Fy (−2.08 MN each), which is wrong.
  - Probably in Carapace's eigensolver on the constraint-transformed system, where only 9 DOFs have mass.
  - Note: OpenSees' default ARPACK *fails* on this export ("Could not build an Arnoldi factorization"), so the exported script
    doesn't run as is either.
- **N2. The reaction sum of a spectrum case or ± combo adds per-node unsigned values.** The X spectrum reports ΣFz = 2.47 MN (net
  should be about 0). The NBC 5 combo reports ΣFz = 6.07 MN against 3.6 MN of dead load. The note "reactionSum should balance the
  applied loads" makes this misleading. Combine the summed reaction mode by mode instead, or flag the sum as not meaningful.
- **N3. `ground_motion` rejects PySees's own `LOS000.AT2` and `LOS270.AT2`.** They use the older PEER header, `1999    0.0100    NPTS, DT`
  (numbers before the labels). The regex in `motion.ts` expects `NPTS= …, DT= …`. A copy with the NGA-West2 header read fine.
- **N4. `delete` reports ids that don't exist as deleted.** `timeSeries 1/2` and `mass 1/2`, which were never created, came back as
  `"deleted": [...]` and moved the revision.
- **N5. `set_analysis` accepts a pattern id that doesn't exist.** Pattern 6 was taken silently; `check` and `run` then report it clearly.
- **N6. `assign`'s `from` / `to` have no schema description** (only the main description mentions them, for edgeSupport).

## Fixes after the retest (same day)

Fixed on `mcp-test-fixes` and checked live against the dev server (same harness), with headless tests in `llm.test.ts`:

| Item | Fix | Checked |
|---|---|---|
| 16 history | Thinning keeps each bucket's lowest and highest y1 step. The reply adds `extremes` (each y channel's max and min over every step, with x there). | 12 points over the LOS000 record now include the −0.0244 m peak. |
| 22 2D screenshot | `screenshot` no longer defaults `view` to `'3d'`, so storeHost's face-on rule applies. | 2D frame without `view` → `"view":"elevation"`. |
| 21 contour | The component is checked against the real quantities. M11/F22/V13… are read as Mx/Ny/Qx… An unknown name is an error that lists the choices. With no component it picks the largest bending moment (membrane force if nothing bends). The range uses the exact component, not a prefix. | `M11` → Mx with range; `S11` → clear error. |
| 31 undo | A group also closes 60 s after it started, however busy the agent is. The `undo` description says so. | Not exercised live (time-based). |
| 15 base level | `"base"` is accepted wherever a level is: `{ level: "base" }`, a point's level, plan screenshots, underlays. | `find { level: "base" }` gives the base nodes. |
| 18 lint | "No supports" now looks at the analysis model, so edge supports count. | Shell box with edge supports: lint is clean. |
| N2 reaction sums | For a spectrum case or a ± combination, each mode's reactions are summed over the supports first and then combined, giving the net force (base shear). The combo adds its static sum ± the spectrum part. An envelope gets no sum, with a note. | X spectrum: ΣFz 0.09 N (was 2.47 MN), ΣFx 2.448 MN. NBC 5: ΣFz 3.6 MN (was 6.07 MN). |
| N3 AT2 | `ground_motion` reads PEER files through the app's `parseGroundMotion`, which takes both header styles. | `LOS000.AT2` reads directly. |
| 23 names | `ground_motion` names its pattern as the templates do ("LOS000 · X ground motion (0.5×)"). `define`'s description says a `# Name` comment names a pattern. | ✓ |
| N4 delete | Ids the model doesn't have are refused, and nothing is deleted. | ✓ |
| N5 set_analysis | `set_analysis` / `analysis_edit` replies carry a `warning` for patterns the model doesn't have. | ✓ |
| N6 | `assign`'s `from` / `to` have descriptions. | ✓ |
| 14 takedown | `forces` are numbers, and a separate `members` marks jack (J) and cripple (C) positions. | Type-checked only. |
| U1 page_text | Each item has `width` and `center` (half the width along the text, 0.35 × font size up). `model` is where the centre lies. | Bubble centres land within 0.1 pt of the true grid lines (x 299.89 vs 300, y 249.90 vs 250). Aligning on them is within 4 mm at 1:100. |
| U2 knockout off | Cause: the textured material reuses the placeholder's material instance, and the dropped `color` prop reset it to black, so the texture was multiplied by black. It now sets `color="#ffffff"`. | Live: white sheet with the drawing, aligned. |

Not fixed here (Carapace):
- **N1 / modal.** `core/src/analysis/modal.rs` runs a single-vector Lanczos from an all-ones seed and stops at the first breakdown
  (`beta < 1e-10`) without restarting. When few DOFs carry mass (rigid diaphragms), the symmetric seed has no component along the second
  mode of a repeated X/Y pair, so those modes are never found. The run can also return *fewer modes than asked*.
- **New: spectrum panic.** A response-spectrum stage then indexes modes it doesn't have. A portal with masses at its 2 top nodes and
  `modes: 4` panics with `index out of bounds: the len is 3 but the index is 3` at `input/src/input_v1/session.rs:1902`. In the
  browser this shows as `run failed: unreachable`.
- **Fix.** Restart Lanczos with a fresh M-orthogonal vector on breakdown (and use a non-symmetric seed). Report, rather than panic on,
  fewer modes than requested.

Still open: 30 (flexibleDiaphragm defaults), 32 (templates that list no parameters), 11 (a restored project's own undo history).
