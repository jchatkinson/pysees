# TODO

## Results
- [x] Results tab: Run (F5, cancels while running) and Clear in an Analysis group.

## Joist floors
- [x] Angled joists / skewed walls: a wall or beam that crosses the joists at any angle (not within 5° of them) now bears each strip where its centre line crosses it (`floorTransferRows`; test T15, trapezoid room). The rowhouse roof at 45° carries every strip.
- [ ] Strips that end at an edge with no wall (e.g. the rowhouse stair side at 45°, against the void) still drop their load with a warning; should that be an error?
- [ ] Skewed-support strips are solved in PySees and sent as wall top-line loads, not Carapace floor rows (Carapace rows take square supports only). Fine for statics; move into Carapace if its floor transfer grows (e.g. flexible supports).
- [x] Joist floors: Static (default) or Elements (`joists` arg, `FloorCard`). Elements generates beam-columns per joist line at compile time (`lib/joistElements.ts`), tied in Z to the wall tops / beam nodes; walls can stand on them (T16, wall on cantilevered joists).
- [ ] Elements mode, first pass limits: joists along X or Y only; a joist between studs gets a top station on the wall (Carapace attach point, T22; a wall whose plate has no EI still ties to the nearest node with a warning); a beam crossed away from its nodes is an error (split it); joist nodes are held in plan, so a wall standing on joists sends its lateral load to ground there (warning) until the floor's diaphragm holds them; OpenSees export still uses the static transfer; the FloorCard takedown table is the static estimate.
- [ ] Joist floor as its own diaphragm (rigid / flexible, Ga from sheathing and nailing, chords from the rim); separate setting from Static/Elements.

## Stud-wall scenarios (from the Discord list)
- [x] "X" walls with a common post: four walls radiating from the junction, their top corners tied in Z by `equalDOF` (T21). Not tried yet: a storey above, where an upper wall's corner bears on two coincident lower corners.
- [x] Full-height opening and double-height void: modelled as separate walls, not needed.
- [x] Wall partly on a beam (T17), transfer beam with a point load (T18), shorter wall in the stack with wind (T19), opening mid-stack (T20); a wall drawn off the edge gives the "stands on nothing" error (test only, `studWallTakedown.test.ts`).
- [ ] Joist floor inputs (`FloorCard`) should show units.

## ETABS-style UI (from `docs/etabs/ui-comparison.md`, in priority order)
- [x] Right-click context menu in the viewport (`SceneContextMenu`: Properties, Select similar, Member detail after a run, Isolate, Assign load / Move / Copy, Delete; selection commands on empty space; a right-drag pans and opens nothing).
- [ ] Hover readout in `ActionBar` (id, type, section) outside results (hover handlers raycast on every move, so only while results show today).
- [x] Load combinations (factor × static case) and envelopes (max/min), combined from stored results by superposition; NBC 2020 generator; the ribbon's case list picks a case, combination or envelope side. Not yet: envelope diagrams drawn as two curves at once, ASCE 7 generator, combinations in the plot.
- [x] Select by property, material, element type or story (Select by menu; Shift adds), similar to the selected element, in view (the current plan or elevation), previous selection, invert (`lib/editor/selectBy.ts`).
- [ ] Named groups saved in the project (`entity` directive).
- [x] Member detail window (`MemberDetailPanel`, `lib/memberDetail.ts`): N/V/M (T, Vz/My in 3D) and deflection along a beam-column at the step or combination, draggable or typed station cursor, max/min. Deflection is exact for elastic members (Hermite + load bulge); fiber members get the Hermite cubic only.
- [ ] Precise drawing: type a length or a dx,dy offset while drawing a frame; snap to intersections, perpendicular, element ends and nearest point; a snap toggle bar in `DrawOptions`; quick braces (X/V/Λ/diagonal) in elevations.
- [ ] Warn before an edit deletes results ("Editing will delete results", with an option to stop warning). Run (F5) and Clear are in the Results tab.
- [ ] Editable model tables (nodes, elements, supports, loads, sections): sort, filter, edit in the cell, paste from Excel, CSV export; edits go through `applyModelWrite`.
- [ ] Fuller Assign menu: shell area loads on selected shells, frame end releases (diagnostic where OpenSees/Carapace can't express them), local axis rotation (`vecxz`), diaphragms on selected nodes or a story.
- [ ] Colour elements by section, material, type, story or group, with a legend; overlays for local axes, releases and diaphragms.

## Shell design and reporting
- [x] Mesh selected shells (Edit > Mesh, `lib/editor/meshShells.ts`): n × n or a target size, quads or triangles, connected to nodes and members meeting the shells (members split there); selected neighbours conform.
- [x] Mesh at compile (`docs/auto-mesh-plan.md`): area objects of any polygon with openings, members auto-meshed at intersections and a max length, conforming across planes; merge shells into an area, explode an area.
- [ ] Meshing, next: a general (constrained Delaunay + quad recombination) option for very irregular areas; mesh-at-compile timing on large models (about 0.5 s for the default tower with areas).
- [ ] Pier and spandrel assignment (label the selected shells/frames) and reporting: integrated forces (P, V2, V3, T, M2, M3) at the top and bottom of each pier and at the ends of each spandrel, per step/case.
- [x] Section cuts (`lib/sectionCuts.ts`, `SectionCutsPanel` in the Results panel): a horizontal, x/y-constant or vertical-through-a-line plane, optionally limited to the selected elements; frames and trusses cut where they cross, shells along their edges by centroid side (nodal forces, exact equilibrium); P, V2, V3, T, M2, M3 or global, at the step or combination.
- [ ] Section cuts, next: draw the cut in the viewport, polyline cuts, shells cut through their interior (from resultants), stud walls and diaphragms (listed as not included), a cut's value over the steps in the plot.
- [ ] Slab strips (SAFE style): drawn strips with a width in layer A/B directions; the moments and shears in each strip are integrated from shell results and shown as strip diagrams.
- [x] Soil springs (`docs/soil-springs-plan.md`): subgrade modulus on areas and shells, per-length on members, linear or compression-only, made at the analysis mesh nodes; node springs.
- [x] Bearing pressure contour (Contour › Bearing pressure): spring force over tributary area, zero where the soil lets go.
- [ ] Soil springs, next: springs grouped in the reactions table, nonlinear curves (a multilinear material in Carapace), edge stiffening, depth-varying k.
