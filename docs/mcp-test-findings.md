# MCP test findings (pysees-mcp 0.1.0, Claude Desktop extension)

Tested 2026-12-20 through the `.mcpb` extension against a paired pysees.app tab. Covered:
- **Models:** 2D and 3D, templates, script import.
- **Building:** frames on grids and levels with copyTo; areas with openings; stud walls with openings; joist floors.
- **Constraints, mass and edits:** rigid and flexible diaphragms, mass source, springs, releases, offsets, frame meshing, edit, undo.
- **Analysis:** static, modal, response spectrum, pushover, time-history from an AT2 file; browser and native runs; cancel.
- **Results:** reactions, displacements, member forces, modes, history, combos (NBC 2020), section cuts, report, screenshots.
- **Output and drawings:** export (py, tcl) and PDF underlays.

Grouped by how badly an agent gets misled. ✱ = gives wrong numbers with no error.

## A. Wrong results or silent failures

1. ✱ **Unit strings in `draw_members` args are stored raw.** The arg descriptions invite them (`E: "25 GPa"`), but they are stored as text. Every run then fails with `failedToConverge` and `check` passes.
2. **Rigid diaphragm with a mass source fails.** Lateral mass lands on the diaphragm's constrained DOFs and Carapace rejects the model (`massOnConstrainedDof`). OpenSees accepts this; Carapace or the compiler must move the mass to the retained node. `check` passes; the run fails.
3. ✱ **Patterns no block lists are applied in the first stage.** They are defined before the first analysis, as in OpenSees. With the frame3d template's pushover block deleted, its 27 kN push silently appears in the gravity case. The lint text "no analysis block uses them" is wrong: they are applied.
4. ✱ **Response-spectrum cases default to the last mode.** Results tools pick the last mode's step (values of order 1e-17), not the CQC/SRSS combination; `results_summary` does the same.
5. ✱ **A response-spectrum case adds ~0 to combinations.** NBC 5 `D ± E` returned dx = 1e-18, so the ± spectrum part is not combined in the agent tools.
6. ✱ **Area pressure direction follows the outline's winding.** +5 kPa on a slab drawn counter-clockwise pushes up. The convention is undocumented, and there is no gravity option.
7. ✱ **Supports on an area only fix its corner nodes.** A wall "fixed at the base" with a box selector got 2 supports, not the mesh nodes along the edge. There is no way to support an area edge.
8. ✱ **Coincident nodes duplicate loads.** Wall tops and floor nodes share points, so a box nodal load at a corner hit 6 nodes: 30 kN applied instead of 10 kN.
9. ✱ **The local axes `draw_members` chooses are never stated.** In-plane bending of a frame in the XZ plane uses `Iy`, and a beam's gravity direction is `wz`. An agent that assumes `Iz` is strong and `wy` is gravity gets a weak-axis frame and loads pointing sideways.
10. **Deleting members leaves their element loads behind.** The loads keep pointing at the deleted ids; `check` does flag them.
11. **Replacing the model can't be undone.** `import_script` with mostly failing lines still replaced the model, leaving one load and no nodes. `new_model`, `apply_template` and `import_script` all reset undo (`undo` returns `[]`).

## B. Missing capabilities

12. **No PDF underlay tool.** The user asked for this to be in the MCP. Agents can see an underlay in a plan screenshot, but not list, place, scale or align it. The screenshot also frames the model, so an unaligned drawing is cropped. Proposal: one `underlay` tool with these actions:
    - `list`: id, name, level, page, scale ratio, origin, rotation, opacity, visible.
    - `add`: from a file path the MCP server reads, as `ground_motion` does; bytes go to the tab's IndexedDB store.
    - `page_text`: the PDF's text items with page coordinates (pdf.js `getTextContent`). This lets the agent find grid bubbles ("A", "1") and scale bars, which it cannot measure from an image.
    - `place`, using the existing helpers in `lib/underlays/transform.ts`:
      - scale `"1:100"` (`parseDrawingScale`, `scaleFromRatio`);
      - calibrate from two page points and a distance (`calibrated`);
      - align one or two page points to world points or grid intersections (`aligned`, `fromTwoPoints`);
      - crop (`cropFrom`).
    - `update`: opacity, knockout, visible, level.
    - `remove`.
    - Also: `status`/`describe_model` should list underlays, and `screenshot` should be able to frame one.
13. **Frame properties can't be edited after drawing.** Changing `Iy`/`Iz`, A or E means deleting and redrawing the members.
14. **No wood-frame results tool.** The Wood frame mode's wall pier forces and takedown are not exposed.
15. **No "level" selector.** There is no target for the nodes at an elevation. `story` is ambiguous (the story below, base nodes included) and matches nothing in 2D models.
16. **No peaks for time-history cases.** `results_summary` gives the last step, and `history` thins by sampling every n-th step, missing peaks. It needs min/max per bucket and a peaks summary.

## C. Misleading or noisy replies

17. **Run errors are unreadable.**
    - The browser gives `Error: [object Object]`.
    - Others are raw JSON, e.g. `{"kind":"failedToConverge","step":1}`.
    - `massOnConstrainedDof` reports a node *index*, not its tag.
    - The run `stage` stays "eigen" when a later stage fails.
18. **`check` misses what Carapace rejects.** It doesn't run Carapace's model validation, so it passes models that fail at decode (item 2) or have NaN properties (item 1).
19. **`results_summary` on shell models is huge.** It lists per-corner resultants (`Nx#1..#4`) and global corner forces (`Fx1..Mz4`). It also lists element loads (`wx`, `wy`, `wz`) among the "max member forces".
20. **`member_forces` on an area object is unusable.** It returns its mesh pieces' global corner forces: 4419 rows, using piece ids that `list` never shows. The guide says shells give resultants per unit length.
21. **Contour screenshots have no legend.** No component or range is shown, and the 3D view is cluttered with mesh lines.
22. **Screenshot defaults are poor.**
    - `moment` defaults to `Mz` even when it is zero (in-plane frames bend about `My`).
    - A deformed shape at a time-history step is invisible, with no scale factor shown.
    - 2D models open in a 3D perspective view, not the elevation.
23. **Case ids ignore pattern names.** They are `static-load`, `static-load-2` even when the patterns are named Dead and Live. NBC combo names read `1.4Pattern 1`.
24. **`describe_model`'s `nodalLoadTotal` is 0 for element or pressure loads.** It reads as the pattern's total load.
25. **`commands(fn, type)` defaults aren't converted to model units.** Steel02 `fy` defaults to 50 "ksf" in a ft/kip model.
26. **`commands()` lists commands `define` skips:** `block2D`, `mesh`, `remesh`, `frictionModel`, `DiscretizeMember`, `fixX`.
27. **Unit strings are accepted inconsistently.**
    - Accepted: `loads`, `assign`, `set_layout`, `edit_wall`.
    - Refused: `define` (`'200 GPa'` → "E is required"), `section_cuts.at` (description says they're accepted) and `draw_members` args (accepted but stored raw, item 1).
28. **`define` accepts a load on a missing node.** It refuses an element with missing nodes; `check` catches the load later.
29. **`mass_source` requires `g`** even though the model's units define it.
30. **`flexibleDiaphragm` gives no defaults.** It requires `chordEa` and `interiorEa`, and the error names only the first one missing.
31. **`undo` groups by agent turn (20 s).** `undo(2)` reverted about 8 calls; the description should say so.
32. **Templates are under-documented.**
    - Their parameters have no units: beam `E 200`, `I 300`, `A 9500`; precastWall is in N and m.
    - Several templates list no parameters.
    - The BC Rowhouse template is missing.
    - frame and frame3d include `wipe-analysis` blocks, so every check and run warns.
33. **`ground_motion` misses a step.** Its `next` hint doesn't say a UniformExcitation pattern is needed, and the guide has no recipe. `peak` is in g without saying so.
34. **`history` component names differ by kind.** `disp` uses dx but `accel` uses ax (the error is clear; aliases would help).
35. **The guide is missing topics:** areas/shells (pressure sign, edge supports, mesh), loads (local axes), wood frame, combos/spectrum, underlays.
36. **Small reply-text issues.**
    - Plurals read `"timeSeriess"`, `"masss"`.
    - Frame property names show one I (`I=0.0000184`, which is Iz) with no axis.
    - `cancel` replies `"running"`.
    - `edit`'s error "Select nodes or elements first" means the target matched nothing.
    - `assign releases` says "Select elastic beam-columns first".
37. **`import_script` misses common styles.** It doesn't read Python `;`-separated statements on one line.

## D. Client and environment

38. **(Unconfirmed) Repeated permission prompt.** Claude Desktop asked for permission again after the user set the PySees tools to allow-all and reloaded the MCP. It may be stale config; retest in a new chat.
39. **The extension has no setting for the run folder.** It is always `%USERPROFILE%\Documents\PySees`, which ignores OneDrive's redirected Documents.

## Worked as expected

- **Pairing and native runs:**
  - `open_studio` pairing;
  - native runs: 200k steps in 14 s against 2.5k steps/s in the browser; cancel works.
- **Geometry from grids and levels:**
  - grid and level points; `copyTo`; unit strings in `set_layout`;
  - wall openings in ft/mm; joist floors and floor loads (gravity totals check: 230.4 kN).
- **Analyses and their results:**
  - the 2D frame template's modal, transient and pushover sequence;
  - the pushover curve saved as a plot;
  - modal periods and mass ratios; per-mode spectrum reactions (base shear 1152 kN matches the mass times Sa);
  - NBC 2020 combo generation and static combos; envelopes;
  - section cuts (level and x).
- **Files on the user's machine:**
  - `ground_motion` from an AT2 file on a `\\wsl.localhost` path;
  - `export_script` `saveTo`; Tcl export;
  - `report`; `show`.
- **Checks and errors:**
  - `check` flags dangling loads and missing mass;
  - error messages for unknown materials and missing nodes;
  - `define` is all-or-nothing on errors.
