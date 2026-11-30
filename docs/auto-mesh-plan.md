# Mesh at compile (object model vs analysis model)

Status: implemented (steps 1–5) except the general Delaunay mesher, which is still open. Code: `lib/autoMesh.ts`, `lib/areas.ts`, `lib/areaEdit.ts`, `lib/analysisModel.ts`. ETABS-style: the user draws and edits **objects** (a slab or wall as one area, a beam as one member). An object
marked *auto mesh* is meshed when the model compiles, into the **analysis model** that Carapace runs, the export writes and results draw
on. The analysis model is derived, never stored, like joist elements (`withJoistElements`) and wall base stations.

## Pipeline

```
Model (objects) ─► withAutoMesh ─► withJoistElements ─► withSoilSprings ─► compileInputV1 / export / useResultsModel
```

`withAutoMesh(model)` (`lib/autoMesh.ts`, WeakMap cache) returns `{ model, problems, parent: Map<derivedId, objectId> }`. Soil
springs run after it, so tributary weights are computed on the analysis mesh (see `soil-springs-plan.md`), and a node accumulates
∫N_i dA from every attached shell with the same spring property.

## Area objects (polygons from the start)

A new `area` element: corner nodes = the outline, counter-clockwise seen from its local +z (like `joistFloor`), args
`{ secTag, shellType: 'quad' | 'tri', autoMesh: { size, lines: 'auto' | 'global' | angle }, openings?: number[][] }` (openings are node
loops, so Move / Mirror / Copy carry them). It always meshes at compile: quads become `ShellMITC4`, triangles `ShellDKGT`, on the same
`ElasticMembranePlateSection`. It is drawn as one filled polygon (slab at `h` in the extruded view), picked, loaded and assigned as
one object. Area loads (pressure, self-weight) and `springProp` sit on the object and go to every piece.

Existing 3- and 4-node shells stay as they are (explicit elements). Edit › Mesh still works on them. A later "Merge into area" turns a
patch of shells into one object.

### Mesher: mesh lines, then clip (ETABS / SAFE style)

Pure TypeScript, synchronous (the scene's "Show analysis mesh" and the compile both call it), no dependency.

1. **Plane groups.** Coplanar area objects (a floor, a wall line) are meshed together, in a plane frame (u, v): global X/Y for a
   level slab, horizontal/vertical for a wall, or the object's `lines` angle.
2. **Mesh lines.** u- and v-lines through: every outline and opening vertex, every node lying in the plane (columns, beam ends, wall
   ends), every member lying in the plane (aligned beams give lines; skew beams and skew edges are kept as **cut lines**), and points
   imposed by other planes that meet this one (step 5). Lines closer than a fraction of `size` merge, so a vertex near a gridline
   doesn't leave a sliver. Each interval is then divided so no cell side exceeds `size`.
3. **Clip.** Every cell of the line grid is clipped by the outline, the openings and the cut lines. A cell fully inside → one quad.
   A cut cell → its polygon piece: kept as a quad if it has four corners and is not too distorted, else split into triangles (or quads
   + triangles) by ear clipping with a minimum-angle choice. Pieces below a minimum area merge into their neighbour.
4. **Nodes.** Mesh points are merged with existing model nodes at the merge tolerance (`mergeTolerance`), so outline corners,
   columns and beam nodes are reused. Members crossing the area are split at its mesh nodes along them.
5. **Conformity between planes.** Where two planes meet (slab on a wall top, two walls at a corner), the nodes each one puts on the
   shared line are added to the other's lines, and both are meshed again; two passes settle it (the second only adds the first's
   points). Objects in one plane conform automatically, because they share the plane's lines.

Because the lines are global to the plane, a regular slab gets a regular quad mesh aligned with its beams, which is what results,
strips and section cuts want. A "general" mesher (constrained Delaunay + quad recombination) can be added later for very irregular
shapes, behind the same `autoMesh` option.

## Frame objects

`args.autoMesh = { atIntersections: boolean; maxLength?: number }` on beam-columns and trusses. At compile the member is split at:
nodes lying on it, crossing members, area-object mesh nodes along it (from `connect`), and then into pieces ≤ `maxLength`. Member
loads move to the parts (as `meshShells` and `edit.divide` already do). Releases and joint offsets stay at the object's ends only.

## Ids, results and UI

- **Derived ids** come from a copy of `model.nextIds` and are deterministic for a given model. Any edit invalidates results anyway.
  Object corner nodes keep their ids, so supports, nodal loads, constraints and node springs on them carry over. The first piece keeps
  the object's id (as `meshShells` does). The other pieces carry `args.meshOf = objectId`.
- **Results** draw on the analysis model (`useResultsModel`). Hover and pick on a piece resolve to its object, so the object is
  selected. The member detail panel stitches an auto-meshed frame's pieces into one diagram along the whole object. Contours and section
  cuts work on the pieces unchanged.
- **View:** a "Show analysis mesh" toggle (View tab) draws the derived mesh in the model view, thin lines over the objects, so the user
  can check it before running.
- **Draw tools:** the Shell tool draws `area` objects; the Beam tool gets an "Auto mesh" option (size, type). Default on for new slabs and walls? (open question)
- **Edit:** Edit › Mesh on an auto object "explodes" it into explicit shells (clears `autoMesh`), the way to hand-edit single
  elements. Edit › Auto mesh assigns or clears `autoMesh` on the selection (`assign.autoMesh` op, one undo step).

## Export and save

The OpenSees export writes the analysis model: the derived nodes and elements go in a `# @pysees begin generated` block whose header is
the object, so Open restores the object and skips the lines. The export is exact, so `carapaceVsOpenSees` covers it. Add a
verification case that runs a slab meshed at compile against the same slab meshed by hand.

## Order of work

1. `area` element: model type, draw tool (polygon, reusing the Floor tool's polygon input, and a grid-cell click), scene (fill,
   extruded slab, outline pick), selection, area loads, save. Mesher steps 1–4 for one plane, `withAutoMesh`, compile / results /
   export, "Show analysis mesh". Tests: mesher unit tests (rectangle → regular grid, L-shape, skew edge, coincident beam lines, no
   slivers, total area preserved); a rectangular `area` gives the same results as the same slab meshed by hand.
2. Openings, conformity between planes (slabs on walls, wall corners), members split at mesh nodes.
3. Frame auto-division at intersections and max length. Stitched member detail.
4. Soil springs phase 1 on top (springs on the analysis mesh).
5. "Merge into area", general (Delaunay) mesher, auto mesh on the tower template.

## Open questions

- Auto mesh on by default for newly drawn slabs/walls and beams?
- Should auto-meshing frames be per member (`args.autoMesh`) or a model-wide setting with per-member override?
