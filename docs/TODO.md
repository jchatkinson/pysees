# TODO

## Results
- [x] Results tab: Run (F5, cancels while running) and Clear in an Analysis group.

## Joist floors
- [x] Angled joists / skewed walls: a wall or beam that crosses the joists at any angle (not within 5° of them) now bears each strip where its centre line crosses it (`floorTransferRows`; test T15, trapezoid room). The rowhouse roof at 45° carries every strip.
- [x] Strips (and, in Elements mode, joist line pieces or floor area beyond the joists' ends) that bear on fewer than two supports are an error: their load would be lost.
- [ ] Skewed-support strips are solved in PySees and sent as wall top-line loads, not Carapace floor rows (Carapace rows take square supports only). Fine for statics; move into Carapace if its floor transfer grows (e.g. flexible supports).
- [x] Joist floors: Static (default) or Elements (`joists` arg, `FloorCard`). Elements generates beam-columns per joist line at compile time (`lib/joistElements.ts`), tied in Z to the wall tops / beam nodes; walls can stand on them (T16, wall on cantilevered joists).
- [x] Elements mode hardened: joists at any angle (a skewed joist chain's twist held by a short arm across it, tied to its first support); a beam crossed between its nodes is split there (`meshOf` pieces); lines through only an outline vertex are dropped; at a skew each band's area is scaled onto the joist so the load total is exact; plain `.py` export writes the joists (OpenSees matches Carapace, test); FloorCard shows the joist model's problems and labels its takedown a static estimate.
- [ ] Elements mode, still: joist nodes are held in plan without a rigid diaphragm, so a wall standing on joists sends its lateral load to ground there (warning); a wall whose plate has no EI ties to the nearest node (warning); a saved project's script writes the static reactions.
- [x] Custom joist sections (`joist.size = 'custom'`, `joist.custom`: depth, width, EI, EA per ply, `joistSection`), e.g. I-joists and LVL.
- [x] TJI® 110/210/230/360/560 joists in the joist size list (`IJOISTS` in `lib/lumber.ts`): EI from ICC-ES ESR-1153 Table 3, flanges from Table 1, EA from the flanges. Not yet: shear deflection (Table 3's K) in the joist elements, other I-joist brands, the Forte product ids for the `.4te` export.
- [ ] Joist floor as its own diaphragm (rigid / flexible, Ga from sheathing and nailing, chords from the rim); separate setting from Static/Elements.

## Stud-wall scenarios (from the Discord list)
- [x] "X" walls with a common post: four walls radiating from the junction, their top corners tied in Z by `equalDOF` (T21). Not tried yet: a storey above, where an upper wall's corner bears on two coincident lower corners.
- [x] Full-height opening and double-height void: modelled as separate walls, not needed.
- [x] Wall partly on a beam (T17), transfer beam with a point load (T18), shorter wall in the stack with wind (T19), opening mid-stack (T20); a wall drawn off the edge gives the "stands on nothing" error (test only, `studWallTakedown.test.ts`).
- [x] Stud wall, joist floor and their draw-tool inputs show their display unit inside the field (`UnitInput`).

## ETABS-style UI (from `docs/etabs/ui-comparison.md`, in priority order)
- [x] Right-click context menu in the viewport (`SceneContextMenu`: Properties, Select similar, Member detail after a run, Isolate, Assign load / Move / Copy, Delete; selection commands on empty space; a right-drag pans and opens nothing).
- [ ] Hover readout in `ActionBar` (id, type, section) outside results (hover handlers raycast on every move, so only while results show today).
- [x] Load combinations (factor × static case) and envelopes (max/min), combined from stored results by superposition; NBC 2020 generator; the ribbon's case list picks a case, combination or envelope side. Not yet: envelope diagrams drawn as two curves at once, ASCE 7 generator, combinations in the plot.
- [x] Select by property, material, element type or story (Select by menu; Shift adds), similar to the selected element, in view (the current plan or elevation), previous selection, invert (`lib/editor/selectBy.ts`).
- [ ] Named groups saved in the project (`entity` directive).
- [x] Member detail window (`MemberDetailPanel`, `lib/memberDetail.ts`): N/V/M (T, Vz/My in 3D) and deflection along a beam-column at the step or combination, draggable or typed station cursor, max/min. Deflection is exact for elastic members (Hermite + load bulge); fiber members get the Hermite cubic only.
- [ ] Precise drawing: type a length or a dx,dy offset while drawing a frame; snap to intersections, perpendicular, element ends and nearest point; a snap toggle bar in `DrawOptions`; quick braces (X/V/Λ/diagonal) in elevations.
- [ ] Warn before an edit deletes results ("Editing will delete results", with an option to stop warning). Run (F5) and Clear are in the Results tab.
- [x] Editable model tables (Model › Tables, `ModelTablesDialog`, `lib/modelTables.ts`): nodes (coordinates, restraint, mass), members (nodes, transformation, integration / material, elastic properties, releases), nodal and uniform member loads, materials and sections (their numeric schema args); sort, filter, edit in the cell, paste from Excel (by id, or down from the cell; adds rows), add / delete rows, selection both ways, CSV. Not yet: shells, areas, stud walls and other element types; renumbering ids; changing a member's type or a load's pattern in the table; editing fibers.
- [x] Frame end releases and rigid end offsets (Edit › Releases / End offsets; Carapace and OpenSees agree, verification cases `releases-offsets-frame-2d/3d`).
- [x] Response spectrum analysis (`run-response-spectrum`: a Path series as the T/Sa table, direction, modes, scale): Carapace's `responseSpectrum` stage gives each mode's peak response (one step per mode, matches OpenSees `responseSpectrumAnalysis` mode by mode, verification cases `response-spectrum-cantilever-2d` / `-frame-3d`); PySees combines the modes by CQC or SRSS (`lib/spectrum.ts`), shows a modal participation table, and uses the case in combinations as ± (NBC 100/30 directional groups). Not yet: code spectrum generators (NBC/ASCE), a T/Sa table paste dialog, signed (dominant-mode) combined diagrams, base-shear scaling to the static method, OpenSees' own CQC (`-damp` is parsed but unused there).
- [x] Mass source (Model › Define › Mass source, `lib/massSource.ts`): mass from load patterns × factors over g, toggles for each kind of mass the model carries (nodal, beam, truss, shell), horizontal only for all mass, applied in the analysis model (`withAnalysisModel`), so compile, export and saved projects all see it (verification cases `mass-source-frame-2d/3d`, `mass-source-kinds-3d`). Not yet: lumping at story levels, mass from floor and stud-wall loads, rotational (diaphragm) mass, a per-node mass table in the results.
- [ ] Fuller Assign menu: shell area loads on selected shells, local axis rotation (`vecxz`), diaphragms on selected nodes or a story.
- [ ] Colour elements by section, material, type, story or group, with a legend; overlays for local axes, releases and diaphragms.

## Shell design and reporting
- [x] Mesh selected shells (Edit > Mesh, `lib/editor/meshShells.ts`): n × n or a target size, quads or triangles, connected to nodes and members meeting the shells (members split there); selected neighbours conform.
- [x] Mesh at compile (`docs/auto-mesh-plan.md`): area objects of any polygon with openings, members auto-meshed at intersections and a max length, conforming across planes; merge shells into an area, explode an area.
- [ ] Meshing, next: a general (constrained Delaunay + quad recombination) option for very irregular areas; mesh-at-compile timing on large models (about 0.5 s for the default tower with areas).
- [ ] Pier and spandrel assignment (label the selected shells/frames) and reporting: integrated forces (P, V2, V3, T, M2, M3) at the top and bottom of each pier and at the ends of each spandrel, per step/case.
- [x] Section cuts (`lib/sectionCuts.ts`, `SectionCutsPanel` in the Results panel): a horizontal, x/y-constant or vertical-through-a-line plane, optionally limited to the selected elements; frames and trusses cut where they cross, shells along their edges by centroid side (nodal forces, exact equilibrium); P, V2, V3, T, M2, M3 or global, at the step or combination.
- [x] Section cuts completed: drawn in the viewport (`SectionCutsLayer`) and with the Section cut tool (plan polyline, Draw in the panel); polyline cuts (a vertical plane per segment); shells through their interior from the stress resultants (`shells: 'interior'`; exact for membrane force and plate bending/shear in a cantilever, in-plane bending of coarse meshes approximate); stud walls cut across their height by their pier forces; a cut's components over the steps as a plot channel (`planCut`, `type: 'cut'`).
- [x] Section cuts drawn as a two-click line in a plan, an elevation (square to it, that grid's slab only) or a 2D model; the panel's plane/coordinate entry removed.
- [ ] Section cuts, still: flexible diaphragms and stud walls cut vertically (listed as not included); polylines can't be drawn any more (two-click lines only), though saved ones still evaluate.
- [ ] Slab strips (SAFE style): drawn strips with a width in layer A/B directions; the moments and shears in each strip are integrated from shell results and shown as strip diagrams.
- [x] Soil springs (`docs/soil-springs-plan.md`): subgrade modulus on areas and shells, per-length on members, linear or compression-only, made at the analysis mesh nodes; node springs.
- [x] Bearing pressure contour (Contour › Bearing pressure): spring force over tributary area, zero where the soil lets go.
- [ ] Soil springs, next: springs grouped in the reactions table, nonlinear curves (a multilinear material in Carapace), edge stiffening, depth-varying k.
