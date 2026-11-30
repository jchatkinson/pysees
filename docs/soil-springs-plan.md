# Soil springs plan (Winkler, tributary-area zeroLengths)

Status: phase 1 and most of phase 2 implemented (`lib/soilSprings.ts`), with one change from §1: there is no separate spring-property
entity. The spring is stored on what it is assigned to (`args.soil = { k, behavior, dir, front }` on areas, shells and members, set by
Edit › Soil springs), and node springs (Edit › Node springs) are ordinary zero-length elements to a new fixed node. Results (§6),
nonlinear curves (§5), edge stiffening and depth-varying k are still open. Goal: assign soil springs to nodes, frames and shells as a **modulus** (node k in F/L, line k in F/L², area
subgrade modulus k_s in F/L³, e.g. kPa/m or pci), and let PySees turn it into `zeroLength` springs at the mesh nodes, always
consistent with the current mesh. Same idea SAFE / RAM Concept use (lumped Winkler springs at mesh nodes).

## 1. Model

**Spring property** (new entity map `springProps`, ids app-managed, edited like a frame property):

```ts
interface SpringPropEntity {
  id: number; name: string
  on: 'node' | 'line' | 'area'                 // what it is assigned to; sets the modulus units (F/L, F/L², F/L³)
  behavior: 'linear' | 'compressionOnly' | 'curve'
  k: number                                     // modulus: node k, line k, or subgrade k_s
  curve?: [number, number][]                    // 'curve': (deformation, pressure | line force | force) points, compression negative
  dir: 'normal' | 'z' | 'x' | 'y'               // area: shell normal (default); line/node: a global axis
  lateral?: { factor: number }                  // area/line: optional in-plane springs, factor × k (friction/passive approximation), linear
}
```

**Assignments.** Elements carry `args.springProp = id` (shells for area springs; beam-columns and trusses for line springs).
Element args already survive Edit > Mesh, Divide, Copy and Mirror (`meshShells.ts` copies `{ ...src.args }`), so a re-meshed slab
keeps its springs with no extra work. Nodes have no args, so node springs go in `nodeSprings: Map<nodeId, propId>`; move/merge/delete
of a node updates it (`edit.ts`). The encoder must leave `springProp` out of the element command, the same way it already skips other
PySees-only args.

**Derived, never stored** (like `withJoistElements` and a wall's base stations): `withSoilSprings(model)` in `lib/soilSprings.ts`
(cached by WeakMap) returns a model with, per sprung node and property:

- a **ground node** at the same coordinates, fixed in every DOF;
- one `zeroLength` (ground → structure node, `-dir` 1..3, `-orient` along the shell normal when `dir: 'normal'` and it isn't a
  global axis) tagged `args.springOf = { prop, node }`;
- a **uniaxial material per distinct stiffness** (rounded to 9 significant digits and deduplicated): `Elastic` (linear), `ENT`
  (compression only), or a curve material (§5) scaled by the node's tributary measure.

It runs after `withAutoMesh` (`auto-mesh-plan.md`), so weights are computed on the analysis mesh and a node sums the
contributions of every attached shell. Consumers: `compileInputV1` (next to `withJoistElements`), `useResultsModel` (results draw on the derived model), and the export /
save (§4).

## 2. Tributary measure

Per node, summed over every element assigned to the same property:

- **Area:** w_i = ∫ N_i dA over the shell (2×2 Gauss on the bilinear quad, exact for triangles: A/3). This is the row sum of the
  consistent matrix k_s∫NᵀN dA, so it equals A/4 on a parallelogram and stays correct on distorted quads. A ShellDKGT uses its
  three corner nodes. A `ShellMITC4` split into triangles is handled the same way.
- **Line:** w_i = L/2 at each end of a two-node member. The member needs intermediate nodes to act as a beam on elastic foundation.
  The Assign dialog offers "Divide into n" / "max length" (runs `edit.divide` first, so it stays one undo step) and warns if a
  member's L exceeds a fraction of the characteristic length 1/λ, λ = (k/4EI)^¼ (Hetényi), e.g. L > 0.5/λ.
- **Node:** w = 1.

Spring stiffness = k × w. For a curve, the force axis is scaled by w and the deformation axis is unchanged.
A node shared by two properties gets two springs (parallel). That's simpler than merging curves and gives the same result.

Optional helper (later): **edge stiffening**: multiply k_s by a factor within a band along the slab boundary, a common practice
correction for Winkler's uniform settlement.

## 3. UI and ops

- `spring.define` / `spring.edit` / `spring.delete` (Model ribbon › Springs, a dialog like frame properties). The modulus field is
  unit-aware.
- `assign.springs` (Assign group, also the context menu): assigns a property to the selection, filtered to what matches its `on`
  (shells / members / nodes). A mixed selection with one property per kind assigns several in one undo step. `springs.remove` clears
  them. All are pure ops with headless tests in `ops.test.ts` and ribbon commands with key tips (`keyboard.test.ts`).
- Viewport: sprung shells get a hatch / tint, members a dashed underline, nodes the existing zeroLength glyph. Derived ground nodes and
  zeroLengths are not drawn as model objects (an optional "Show generated springs" toggle draws them as glyphs).
  `SelectionPanel` / the element card show the assigned property and, per node, the computed stiffness (a "Spring table" with
  node, w, k·w).
- **Units:** subgrade modulus is F/L³, the same dimension as `unitWeight`. Add categories `subgradeModulus` (F/L³; aliases kPa/m =
  kN/m³, pci = psi/in, kcf), `lineSpring` (F/L²: kN/m/m, ksi) and reuse `forcePerLength` for node springs. Check that two categories
  with one dimension pick their own display aliases (`units.ts` names "auto" units by exact alias match).

## 4. Analysis, export, save

- **Carapace:** no engine change for linear and compression-only: the derived zeroLengths go through the existing `zeroLengths`
  table with `Elastic` / `ENT`. Compression-only makes the analysis nonlinear. A gravity stage with uplift needs Newton iterations
  (already the case for any nonlinear material). Add a diagnostic if a stage is `Linear` with compression-only springs.
- **OpenSees export:** the springs are real zeroLengths, so the export just writes the derived ground nodes, materials, `fix` and
  `zeroLength`s. They go inside a `# @pysees begin generated` block whose header is the property and assignments, so Open restores
  the assignment and skips the lines (like shell pressure). Unlike stud walls, the export is exact, so **`carapaceVsOpenSees`
  covers it**.
- **Save:** `springProps` in an `entity` directive, `nodeSprings` with them; element `springProp` rides in the element's entity
  directive.

## 5. Nonlinear curve

Carapace accepts Elastic, ElasticPP, ENT, Anchorage, Steel01/02, Concrete01/02, Hysteretic, Pinching4, Parallel, Series, MinMax.
None is a general multilinear compression-only backbone:

- Short term: `Hysteretic` gives a 3-point backbone per side (set the tension side to ~0). It's enough for an elastic–plastic bearing
  curve. Compression-only elastic–perfectly-plastic = `ElasticPP` with a tiny tension yield.
- Proper: add `ElasticMultiLinear` (or `MultiLinear`) to Carapace (OpenSees has both, so the export stays valid), plus a
  verification case.

## 6. Results

- **Soil pressure:** spring force / w per node, contoured on the sprung shells (`lib/shellContour.ts` path, a new `soilPressure`
  result type). Line springs show force per length along the member. A legend gives max bearing pressure.
- **Uplift:** nodes whose spring is in the zero-force branch are shaded and counted ("uplift over 12% of area").
- Reactions: ground-node reactions are the spring forces. The reactions table groups them under "Soil" with their totals, so ΣR is
  still checkable against applied load.
- Combos work as for any static case (superposition is approximate with compression-only springs, already noted for nonlinear cases).

## 7. Tests and verification

- Unit: tributary weights (regular n × n mesh: corner, edge and interior nodes get 1, 2, 4 × A_e/4; distorted quad sums to its area; triangles A/3), property scaling with
  units, mesh carry-over (mesh a sprung slab, Σ k·w unchanged), node move/merge/delete keeps `nodeSprings` consistent.
- Verification cases (Carapace vs OpenSees plus closed form in the write-up):
  1. Rigid-ish plate under uniform pressure q: settlement q / k_s everywhere.
  2. Infinite beam on elastic foundation under a point load (Hetényi): w₀ = Pλ / 2k, M₀ = P / 4λ; checks line springs and the
     discretisation guidance.
  3. Mat with an eccentric load and compression-only springs: partial uplift, equilibrium check.

## Phasing

1. Model + `withSoilSprings` + tributary weights + compile/export/save, linear and compression-only, all three kinds. Tests and
   verification cases 1–2.
2. UI: property dialog, `assign.springs`, viewport marks, spring table, units categories.
3. Results: soil pressure contour, uplift, grouped reactions. Verification case 3.
4. Nonlinear curve: Hysteretic stopgap, then a multilinear material in Carapace.
5. Extras: edge stiffening, lateral springs on basement walls/piles (line springs with depth-varying k).

## Open questions

- ~~Derived at compile vs materialized zeroLengths in the model.~~ Decided: **derived at compile** (keeps springs in step with the
  mesh and the model clean; single springs are not hand-editable, use a node spring property for a one-off).
- Area spring direction: shell normal only, or also in-plane (lateral) springs in phase 1?
- Depth-varying k (piles, basement walls: k = n_h · z) in phase 1 or later?
