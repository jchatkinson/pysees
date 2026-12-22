# ETABS .e2k import plan

Status: first version implemented and merged; see Findings for what is checked and Open for what is not.

File › Import reads an ETABS text model (`.e2k`, File › Export › ETABS .e2k in ETABS) into a new PySees project: the model, its grids
and levels, load patterns, mass source, analysis (modal, response spectrum, linear static cases) and load combinations. Like the
Perform-3D import, it is a static reader: what PySees cannot represent is approximated with a warning or skipped with a diagnostic,
never dropped silently.

The binary `.EDB` is not read. It is a gzip stream of CSI's serialized .NET objects (positional fields, no names, versioned per class);
the `.e2k` is the documented, stable route.

## Samples

The importer was surveyed and tested against a private set of real project models (ETABS 16 to 23), kept out of the repo. This plan
covers every section and line shape that appears in more than one of them, and names what is skipped. `E2K_SAMPLES=<folder> npx vitest
run src/app/lib/etabs` imports every `.e2k` in a folder and checks it opens without errors; the committed tests use small hand-written
fixtures.

## The format

Line based, `$ SECTION` headers, `KEYWORD "name" KEY value …` records; a record's fields may continue on further lines with the same
head (`MATERIAL "x" …` several times). Strings are double-quoted with `""` for a quote (`"PC Wall 10"""`). Units come from
`UNITS "KIP" "IN" "F"` (force, length, temperature); every value in the file is in them, time in seconds.

Geometry is by **plan point and story**:

- `POINT "p" x y [dz]`: a plan point. `dz` (some samples) lowers the point below the story it is used at. **Verify** against ETABS.
- `STORY` lines run from the top: `HEIGHT` above the story below, `ELEV` for the base.
- `LINE "B1" BEAM "i" "j" n`, `COLUMN`, `BRACE`: `n` is how many stories below the assigned story end i sits (a column `"p" "p" 1`
  runs from the story below up to the story). An object exists at every story it has a `LINEASSIGN` at.
- `AREA "W1" PANEL k p1 … pk d1 … dk`: `FLOOR`, `PANEL` (wall) or `AREA` (other: openings, ramps), with a stories-below count per point
  (`PANEL 4 "2" "4" "4" "2" 1 1 0 0`: the first two corners one story down). Exists at each story with an `AREAASSIGN`.
- Assigns carry the section, modifiers, releases, cardinal point, local angle, pier/spandrel labels, diaphragm, opening flag.

## Mapping

| ETABS | PySees |
|---|---|
| `UNITS` | model base units (`lb`/`kip`/`kN`/`N` × `in`/`ft`/`m`/`mm`, `s`) |
| stories | levels (names, heights); the base story is the first level |
| grids (Cartesian) | gridlines spanning the grid extents; cylindrical grids skipped with a warning |
| points at a story | nodes (merged within `MERGETOL`) |
| `RESTRAINT` | `fix` |
| `MASSUXUY`, `MASSRZ` | nodal mass |
| `SPRING` point springs | skipped (warning) |
| concrete / steel / other isotropic material | E, ν, unit weight (`WEIGHTPERVOLUME`, mass density = weight / g) |
| frame sections: concrete rectangle / circle, steel I, tube, pipe, angle, channel, `General` | `ElasticBeamColumn` properties (A, Iy, Iz, J, shear areas off); named library shapes (`W14X22`, `HSS6X6X1/2`) from PySees' AISC table |
| frame modifiers (`AMOD`… on the section, `PROPMOD*` on the assign) | multiplied into A, I22, I33, J; mass / weight modifiers into the unit weight |
| `LINE` beams, columns, braces | `ElasticBeamColumn` members, auto-meshed where areas meet them (as drawn members are) |
| `ANG` | member local axes (`vecxz` from the angle, ETABS' default axes) |
| `RELEASE` `M2I M3J …` | `releasey` / `releasez` codes; `TI`/`TJ` (torsion, at either end): `J` × 1e-6, since such a member carries no torsion; shear and axial releases skipped (warning) |
| `CARDINALPT`, `OFFSETX/Y/Z…` | rigid end offsets (`-jntOffset`) moving the member's axis, only with `TRANSFORMSTIFF "Yes"`: without it (ETABS' default) they place the drawn section and leave the stiffness node to node, so they are not imported |
| wall / slab shell properties (`ShellThin`, `ShellThick`, `Membrane`) | `ElasticMembranePlateSection` (E, ν, h, ρ); `Membrane` keeps bending and transverse shear at 1e-6 with a note, see one-way floors, and its floors are meshed `free` |
| deck properties | slab of the equivalent concrete thickness (slab depth + half the rib depth) with a warning |
| area modifiers `PROPMODF11` … `PROPMODV23`, `MMOD`, `WMOD` | shell `modifiers` (`f11` … `v23`); mass/weight modifiers on ρ |
| `PANEL` / `FLOOR` / `AREA` objects | `area` objects (auto-meshed at the `AUTOMESHOPTIONS`/`AUTORECTMESH` wall and floor sizes); an `OPENING` area becomes an opening of the floor it lies in |
| pier and spandrel labels | area `label`: the pier's, else the spandrel's (walls with one label on a story act as one, `lib/wallPiers.ts`) |
| diaphragms (rigid) on floors and points | **floor diaphragm** (new, below); semi-rigid: no constraint (the floor shells carry it) |
| load patterns | named Plain patterns; `SELFWEIGHT f` → shell and member self-weight at f·g |
| `POINTLOAD` (`FORCE`) | nodal loads; ground displacement skipped |
| `LINELOAD` `UNIFF`/`TRAPF` (`GRAVITY`, global, local) | member uniform / partial loads |
| `AREALOAD` `UNIFF`, `UNIFLOADSET` | shell pressure; on a one-way floor, **tributary loads** (new, below); on a two-way membrane floor with a rigid diaphragm, to the nearest walls and beams |
| `SEISMIC`/`WIND` user loads at a diaphragm | **story loads** at the floor diaphragm's centre of mass (new, below); with `XLOC YLOC`, at that point; code-generated (auto) lateral loads skipped with a warning naming the pattern |
| `MASSSOURCE` | mass source: from loads (patterns × factors), lateral only, elements included or not |
| `Linear Static` case | a static load block per case (patterns × factors), named after the case, its loads held; the results and combinations take each case's own change (the model is linear) |
| `Modal - Eigen` / `Modal - Ritz` | an eigen block (`MAXMODES`); Ritz as eigen with a note |
| `Response Spectrum` | a response spectrum block per direction (`U1`/`U2`/`U3`), the function as a Path series, `SF` as scale, constant damping, CQC/SRSS; `ECCENRATIOTYPICAL` skipped with a warning (accidental torsion not modelled) |
| P-Delta, nonlinear static, staged construction, time history | skipped with a warning |
| `COMBO` `Linear Add` (of cases and combos) | load combinations (nested combos expanded) |
| `Envelope` | envelopes |
| `Absolute Add`, `Range Add` | skipped with a warning |
| design preferences, design strips, section cuts, table sets, log, tendons, footings, soil profiles | ignored (info) |

## New PySees features

### 1. Floor diaphragm

An ETABS diaphragm constrains every joint of the floor, mesh joints included, and the points assigned to it. In PySees today a rigid
diaphragm is an `mpConstraint` over authored nodes, so mesh nodes made at run time are outside it.

A floor area gets `args.diaphragm: 'rigid'`. `withFloorDiaphragms` (in `analysisModel`, after `withAutoMesh`, before the mass source):
for each such area, one rigid diaphragm over every node of its mesh pieces plus every node at the floor's elevation on a piece that shares
a node with it (walls and members framing in), plus the authored nodes the import lists (`args.diaphragmNodes`, from point
assigns). Several areas of one level and one ETABS diaphragm name (`args.diaphragmName`) form one diaphragm. Nodes already in another
constraint or restrained in plane are left out, as `diaphragm.rigid` does. `withDiaphragmMass` then moves its retained node to the
centre of mass. Drawn: the floor's outline marked as a diaphragm. Export: the resolved `rigidDiaphragm` commands (generated).

### 2. Story loads at the centre of mass

A pattern child `{ kind: 'diaphragmLoad', args: { area, fx, fy, mz } }`: a force on a floor diaphragm (by one of its areas), applied
when the model runs (`withDiaphragmLoads`, last) at the diaphragm's retained node, which `withDiaphragmMass` puts at the centre of mass.
With no mass the retained node is the centroid of the nodes (a warning says so). The resolved load rides on the child (`args.nodal`);
export: a `load` on that node (generated). A user load with `XLOC YLOC` is a `diaphragmLoad` with `at: [x, y]`: the force moved to the
retained node with the moment of its lever arm.

### 3. One-way floors: tributary loads

An ETABS floor with `ONEWAYLOADDIST "Yes"` does not carry its area loads by plate action: each load runs along the floor's local axis 1
(the span direction; **verify**: the axis-1 default and `ANG`) to the nearest support on either side, as a simply supported strip.

At import, for each one-way floor and each of its area loads: cut the floor (openings out) into strips across the span, each strip
`δ` wide (a twentieth of the shortest span, at most the mesh size). Supports at the floor's level are walls (their top or bottom edges
at that elevation) and members. Along each strip's centre line, between two consecutive supports the strip's load is split equally;
a cantilever end goes wholly to its one support. The pieces are summed into a piecewise-linear line load per support segment, stored
as a new pattern child `{ kind: 'lineLoad', args: { from, to, w: [[s, w], …], dir } }` (force per length along a straight segment in
space, global direction). When the model runs (`withLineLoads`, after meshing) it becomes nodal loads on the analysis-model nodes lying
on the segment (wall mesh nodes along the wall's edge, member piece ends), shared linearly between neighbouring nodes; the resolved loads
ride on the child (`args.nodal`), which the compiler, the export (per-node `load` commands, generated) and the mass source read. A
member between two nodes loses its fixed-end moments this way; members are split at the floor mesh nodes, so the error is small.

The floor itself is imported as a slab with its area loads removed: bending and transverse shear at `1e-6` of their stiffness (an ETABS
membrane floor has none; a little keeps the mesh stable out of plane) and its membrane stiffness as given. On a rigid diaphragm a membrane floor needs no shells at all: it is imported as "diaphragm and mass only"
(`args.diaphragmOnly`, `lib/diaphragmFloors.ts`), its pressures kept on the area and shared out when the model runs, one way as above or, without
`ONEWAYLOADDIST`, each bit of floor to the nearest wall or beam (`twoWayLineLoads`; ETABS' own two-way rule for membranes isn't verified). Any other membrane
floor is meshed `free`: the
grid method runs a line from every wall corner across the whole floor, thousands of slivers for shells that only tie nodes in plane. Loads that find no support along a strip are
reported (count and total).

## Diagnostics

Each skipped or approximated item is one diagnostic with a count and the first line it occurs on (as `Notes` in the Perform builder):
unsupported section shapes, releases, auto lateral loads, eccentricities, P-Delta, nonlinear cases, combos, curved edges
(`AREACURVEDATA`, straightened), towers (multi-tower files: each tower's stories become levels named `Tower/Story`).

## Implementation

- `src/app/lib/etabs/parse.ts`: tokenizer and record reader → `E2kModel` (typed tables per section, line numbers).
- `src/app/lib/etabs/build.ts`: `E2kModel` → project parts (`writes`, levels, gridlines, analysis commands, mass source, combo set).
- `src/app/lib/etabs/tributary.ts`: one-way and two-way load distribution.
- `src/app/lib/floorDiaphragms.ts` (`withFloorDiaphragms`, `withDiaphragmLoads`) and `src/app/lib/lineLoads.ts` (`withLineLoads`) in the
  analysis model; `lineLoad` / `diaphragmLoad` children in the compiler, the export, the mass source and the assignment list.
- `ImportResult` gains `gridlines`, `levels`, `massSource`, `comboSet`; `project.init` takes them; `ImportScriptDialog` accepts `.e2k`.
- Tests: `etabs.test.ts` (fixtures: a two-story wall-and-floor building with a rigid diaphragm, story loads, a one-way floor; a frame
  with releases, cardinal points and modifiers), the new features' own tests, `E2K_SAMPLES` for the sample set.

## To verify against ETABS

- point `dz`, and line/area stories-below counts on `BRACE` and sloped objects;
- default local axes of members (ANG = 0) and floors (axis 1, the one-way span);
- the cardinal point numbering (1–11) as offsets from the centroid;
- a sample model's base reactions and story shears against ETABS' own results (periods: see Findings).

## Open

- The items to verify above.
- Not imported (each with a warning): absolute and range combinations, accidental eccentricity, code spectra, auto lateral loads, P-Delta.
- Localized meshing in Carapace for large buildings.

## Findings (2026-12-21)

- **Samples**: every sample imports, with no errors other than data the file lacks (a file with no geometry, a `General` section with no
  properties). Multi-tower files name a story `T1-L06`; `TOWER` is written on each tower's first story only.
- **Seismic weight**: on a mid-rise shear-wall sample with one-way floors, the imported mass source's weight is within 0.5% of ETABS'. All
  the floor load reaches a wall or beam with the span along local axis 1; along axis 2 most of it would be lost, which supports the
  axis-1 assumption.
- **Periods**: that sample first came out too stiff (first mode 0.495 s against 0.686 s in ETABS). Its walls stop 8 in short of each
  other, and the floor tied them across the gap as if they were one flanged wall: the membrane slab had kept its full transverse shear (only
  bending was reduced), and pinned beams kept the torsion ETABS releases and a cardinal point offset ETABS leaves out of the stiffness.
  With those three fixed: 0.671 s (Y and torsion 0.264 / 0.243 s against 0.247 s for the pair). The rest is wall mesh size: with 24 in
  instead of ETABS' 48 in the first mode is 0.681 s (`ShellMITC4`'s bilinear membrane is stiffer in plane than ETABS' at one size). The
  reference values are from a report on the ETABS model, not from a run made for this comparison.
- **Large runs**: the same sample's ten spectrum cases ran the browser out of memory (40k mesh nodes). Its floors as "diaphragm
  and mass only" bring 41k elements to under 4k with the same periods, and Carapace now reuses the modes between cases.
- **Mesh size**: the auto mesh (Carapace `meshAreas`) runs every corner's mesh line across its whole plane, so real buildings grow large
  (one sample: about 750 authored nodes became 204k mesh nodes, 73 s). Not an importer problem; Carapace needs localized meshing (merging
  lines closer than a fraction of the mesh size, or meshing each area on its own boundary points) for ETABS-sized models.
- Fixed on the way: a saved project with shell stiffness modifiers and a mass source wrote a section's `entity` directive inside its
  generated block, which opening rejected; `withDiaphragmMass` took `Math.max(...ids)`, which overflows the call stack above ~200k nodes.
