# Perform-3D import plan

Goal: open a Perform-3D model in PySees and analyse it in Carapace with the same behaviour, starting with the
tall-building models we build in Perform: fiber shear walls, coupling beams (elastic + shear hinge), elastic
columns, elastic slabs and diaphragms, embedded beams, lumped nodal masses, gravity patterns and ground motions.

Sample: `docs/perform/30993-230208-run-on-p3d11.zip` (Perform-3D 11.0.0.1017, a 35-storey core-wall tower with
podium, 7,069 nodes, kip / in). `docs/perform/30993-230208.zip` is the same model saved by v7, without an ECHO.

Status: phases 1–3 and parts of 4–5 are implemented (§10). Items marked **verify** are assumptions about Perform-3D that
must be checked against the Perform-3D *Components and Elements* manual or a Perform run.

---

## 1. What a Perform-3D model folder holds

| File | Content | Readable |
|---|---|---|
| `PF3DS` | Structure (nodes, components, elements, groups). Binary, little-endian, float64. | Partly decoded by hand (nodes only, §1.2) |
| `PF3DL` | Load patterns, load cases, analysis series (ground-motion names). Binary with fixed-width text. | Names readable |
| `PF3DA`, `PF3DPO*`, `PF3DULS`, `PF3DBACKUP` | Analysis list, plot options, limit states, backup. | Not needed |
| `Input.txt` | Text input for the analysis run: `*RESTART`, `*NODALOAD` patterns, `*BUILD` (remove/restore elements), `*SGRAV`, `*STOP`. | Yes |
| `<SERIES>/ECHO.txt` | Text echo of the whole structure, written when an analysis series runs. | **Yes: the importer's source** |
| `<SERIES>/ECHO001.txt` | Echo of analysis no. 1 (load patterns, BUILD, gravity case, applied loads). | Yes |
| `<SERIES>/M000.txt` | Mode-shape analysis results (periods). | Yes; our first check |
| `<SERIES>/Z*`, `S000`, `ZK000`, … | Binary results. | Not needed |

### 1.1 ECHO.txt sections (sample line numbers)

`*UNITS` (kip, in, g = 386.4) · `*NODES` (H1, H2, V) · `*RESTRAINTS` (T1 T2 TV R1 R2 RV, ranges First/Last/Diff)
· `*CONSTRAINTS` (per-DOF slaving to a parent node, ranges) · `*DRIFTS` · `*COMPONENTS : <type>` (property sets by
number and name) · `*COMPOUND` (FRAM compounds, then WALL compounds) · `*ELEMENTS : ELEMENT GROUP NO. n`
(type WALL / FRAM / SLAB; P-delta key, Beta-K factor, description; one or two lines per element) · `*MASSES`
(six per node) · `*SECTION` (structure sections: cut elements by group/element/end).

All the tables are fixed-format with headers, so the parser reads them by section and column header, not by
byte offset.

### 1.2 Precision

The ECHO prints coordinates to 5 significant figures (`5.4362E+02`): 0.1 in resolution at 5,000 in. That is
acceptable for analysis, and nodes stay coincident because both copies print the same way, but it is lossy. `PF3DS` holds
full float64 coordinates in 84-byte node records (bytes 0–13 restraint/flag bytes, 14–17 sequence, 18–21 node
number or −1, 22–45 X Y Z, 46–83 extra data, probably slaving). The record count (13,517) is larger than the ECHO's
7,069 nodes and the numbering scheme is not understood yet. v1 reads the ECHO only; a later step may refine
coordinates from `PF3DS` once its numbering is mapped (**verify**).

---

## 2. Component inventory of the sample

| Perform type | Sets | Meaning | Maps to |
|---|---|---|---|
| `SWIN` | 212 | Inelastic fiber section for a shear wall (fibers: y, area, material; out-of-plane: bending thickness, E, torsion thickness, ν) | New wall element (§4), fiber part |
| `SWEL` | 5 | Elastic fiber section, "auto size" (thickness + EM1A) | New wall element, elastic fibers |
| `VM1E` | 7 | Elastic shear material for a wall (G) | Wall element shear |
| WALL compound | 217 | Axis-2 bending section (SWIN/SWEL) + concrete shear (VM1E, shear thickness) + transverse thickness and modulus | One wall element property |
| `SM1A` | 1 | Inelastic steel fiber material: trilinear YUX, energy dissipation factors vs deformation | `HystereticSM` (§5) |
| `CM1A` | 14 | Inelastic concrete fiber material: E-P-P with strength loss (L, R points), no tension | `HystereticSM` (§5) |
| `EM1A` | 7 | Elastic fiber material (tension/compression moduli) | `Elastic` |
| `SLME` / `ESLB` | 9 / 9 | Elastic slab/shell material (E, ν) and section (membrane and bending effective thicknesses) | `ElasticMembranePlateSection` with stiffness modifiers |
| `BEAM` / `COLM` | 161 / 139 | Uniform elastic segment: E, G, J, I2, I3, A, As2, As3 | `elasticBeamColumn` / Timoshenko (shear areas) |
| `VH1A` | 28 | Inelastic shear hinge: trilinear YULRX, strength loss, energy factors, hysteresis params; initial stiffness 0 | Zero-length + `HystereticSM` (§5) |
| `MH1A` | 128 | Inelastic moment hinge: E-P-P + strength loss | Zero-length rotational + `HystereticSM` (§5) |
| `EC3D` | 9 | Release / elastic connection (per-DOF code and stiffness) | Releases or zero-length elastic |
| `ZF3D` | 1 | End zone (bending and axial stiffness multiples) | Rigid offsets / stiff segments; all end-zone lengths are 0 in the sample |
| `CBFM`, `EBGH`, `GAGE` | 3, 1, 1 | FEMA concrete beam, gap-hook bar, strain gauge | Diagnostics in v1 (check whether any element uses them) |
| FRAM compound | 282 | Ordered basic components with length type and length | See §3.3 |

FRAM compound patterns in the sample: `COLM+COLM` (138), `MH1A+BEAM+BEAM+MH1A+EC3D` (64, outriggers),
`BEAM+VH1A+BEAM` (36, coupling beams), `EC3D+BEAM+BEAM` / `BEAM+BEAM+EC3D` (33), `BEAM+BEAM` (9), with
`EC3D` columns (2).

Element groups: 68 (5 WALL: CORE 728, BWs 295, PodiumWalls 304, CWs 34, RampWalls 8; 15 SLAB: floors B2–L08 and
ramps; 48 FRAM: gravity columns, coupling-beam lines H1–H6, embedded beams, wall transfer, ramp columns, 32
outrigger groups).

---

## 3. Importer (PySees)

### 3.1 Shape

```
ECHO.txt (+ ECHO001.txt or Input.txt) ─► lib/perform3d/parse.ts ─► P3dModel ─► lib/perform3d/build.ts ─► ModelWrite + diagnostics ─► initModel
```

- `parse.ts`: section splitter plus one table reader per section; returns a typed `P3dModel` (units, nodes,
  restraints, constraints, components by type and number, compounds, groups with elements, masses, structure
  sections, load patterns, gravity cases, BUILD lists). Pure and headless, tested against the sample (counts in
  §2, M000 periods).
- `build.ts`: maps `P3dModel` to entities the way `scriptImport/build.ts` does, with a diagnostic for every
  component it cannot express (project rule: nothing degrades silently).
- UI: `File > Import` accepts a Perform-3D ECHO (and optionally the matching `ECHO001.txt` / `Input.txt` for
  loads), sets ndm 3 / ndf 6 and kip/in units, and replaces the model. A model folder or zip is a later step.
- Groups become PySees regions or named element sets (keep the Perform group name and number so results can
  be compared group by group).

### 3.2 Direct mappings

- **Axes.** Perform H1, H2, V → X, Y, Z (PySees 3D is Z-up). No transformation.
- **Restraints** → `fix` (ranges expanded).
- **Constraints.** Rows slave one DOF (H1, H2 or RV) of a node to a parent node. When a node's H1, H2 and RV are
  all slaved to the same parent, that is a rigid diaphragm about the parent → `rigidDiaphragm` with the parent as
  retained node (Carapace `rigid_diaphragm_about`). Partial sets → `equalDOF_Mixed` or a diagnostic (**verify**
  Perform's slaving is rigid-body about the parent, not plain equal DOF).
- **Masses** → `mass` per node (all six components).
- **Slabs** (`ESLB`) → ShellMITC4 + `ElasticMembranePlateSection`. Perform quads are numbered I J K L in
  Z-order (I–J one edge, K–L the opposite, checked on the sample), so the shell gets I, J, L, K. Membrane and
  bending thickness differ → membrane/bending modifiers. "Angle to Sec Axis" is a stress-output axis only.
- **Elastic frames.** `COLM`/`BEAM` with As2/As3 → `ElasticTimoshenkoBeamColumn` (or `elasticBeamColumn` when
  shear deformation is to be ignored). Beta angle and reference axis (2 or 3) → `vecxz` (**verify** Perform's
  local-axis rule for vertical and horizontal members).
- **Compound lengths.** Length type 2 = proportion of the clear length, 1 = fixed length (0 for a hinge)
  (**verify**). A compound becomes a chain of members with intermediate nodes at the component boundaries.
- **EC3D** → member end releases when stiffness is 0, else a zero-length with elastic materials.
- **Embedded beams** import as ordinary elastic beams. They exist because Perform's wall element has no in-plane
  rotation at its nodes (§4), and they are what makes the coupling beams fixed. They must stay.
- **Load patterns** (`*NODALOAD`, nodal forces) → Plain patterns with `load`s; `*SGRAV` (gravity case
  `1.0D+0.25L`: NL1 + NL3 + 0.25 NL2 + 0.25 NL4) → a gravity block with those factors.
- **Structure sections** (`*SECTION`, cut elements with ends) → PySees section cuts, so storey shears and wall
  forces can be compared.

### 3.3 Coupling beams and hinges

`BEAM(0.5 L) + VH1A + BEAM(0.5 L)` (your proposal):

```
I ── ElasticTimoshenko (L/2) ── a ═ zeroLength (shear in local 2, HystereticSM) ═ b ── ElasticTimoshenko (L/2) ── J
```

- a and b coincident. The zero-length is oriented by the beam frame. Its local-2 shear DOF carries the VH1A
  hinge as `HystereticSM` (§5), and the other five DOFs are rigid: an `equalDOF` on those DOFs or a stiff elastic material.
  `equalDOF` is better conditioned.
- VH1A has initial stiffness 0, which in Perform means rigid until yield (rigid-plastic, **verify**). Carapace has
  no rigid-plastic material, so the hinge gets a penalty elastic branch (§5).
- `MH1A + BEAM + BEAM + MH1A + EC3D` (outriggers): rotational zero-lengths about local 3 (or 2, from the
  hinge's axis, **verify**) at each end, with the same treatment.

### 3.4 Analysis series

- Modal (`MODAL` series): eigen, 50 modes → a modal block. M000 gives T₁ = 4.6077 s, T₂ = 3.7693 s,
  T₃ = 2.7235 s for the first check.
- `*BUILD` with `'D'` removes elements for the gravity analysis (in the sample: all 28 elements of each
  outrigger group, 36–67) so the outriggers carry no gravity load, and later analyses restore them (**verify**). Carapace cannot activate or remove elements between stages. Options:
  (a) a Carapace stage action that installs elements stress-free, as stud walls' `InstallSheathing` does (preferred);
  (b) import without them and warn. 
- Ground motions: `PF3DL` names 11 pairs (EQ1–EQ11, FN/FP, RSN …). The records themselves are not in the folder;
  the importer asks for them or leaves the series as empty transient blocks.
- Damping: Perform uses modal damping (here 50 modes) plus a small Rayleigh β per group (Beta-K factor).
  Carapace has Rayleigh and Rayleigh-from-two-modes only. Needs true modal damping (§6). The EQ series' ECHO
  will give the damping values; the sample only ran MODAL.
- P-Δ: groups carry a P-delta key. Carapace has P-Δ on elastic beams only (§6).

---

## 4. Carapace: a Perform-style fiber wall element

A 4-node, 6-DOF-per-node wall panel that is fiber in plane (vertical axial and bending), elastic in shear,
elastic in the horizontal direction and elastic out of plane. Working name `FiberWall` (OpenSees has no such
element; see §7 for export).

### 4.1 Behaviour, as Perform defines it

From the ECHO and your description:

| Action | Source in the ECHO | Behaviour |
|---|---|---|
| Vertical axial + in-plane bending (axis 2) | `SWIN` / `SWEL` fibers: position across the panel, area, material | Fiber section, nonlinear |
| In-plane shear | `VM1E` G × shear thickness | Elastic, constant shear strain |
| Horizontal axial (axis 1, "transverse") | Transverse thickness and modulus in the wall compound | Elastic |
| Out-of-plane bending and torsion | Bending thickness, E, torsion thickness, ν in the section | Elastic plate |
| In-plane rotation at nodes (drilling) | — | **None** (hence embedded beams) |
| Mass | — | None; masses are lumped to nodes (**verify**) |

Geometry: nodes I J K L in Z-order, axis 2 from I to K ("2=IK", every wall in the sample), axis 1 from I to J,
axis 3 normal. The ECHO gives "Dimension along axis 2 / axis 3" per element (height and length).

Kinematics to settle (**verify** with single-panel Perform runs, §4.3):
- Vertical strain at a fiber = relative vertical displacement of the top and bottom edges at that fiber's
  position ÷ height (plane sections across the length, constant along the height), or does Perform use a
  curvature that varies over the height?
- Shear strain = (relative horizontal displacement of the edges − rotation term) ÷ height: which rotation
  term (the edges' average rotation from the vertical displacements)?
- Horizontal axial strain from the I–J and K–L edge lengths.
- Out-of-plane: a standard 4-node plate (DKQ or MITC4 bending part) with the given thickness and E. Which
  plate theory does Perform use, and with what torsion stiffness?
- Non-rectangular panels: the sample is rectangular (I–J and K–L horizontal). v1 rejects others with a
  diagnostic.
- Fiber y-coordinates: measured from the panel centre along axis 1 (the sample's SWIN sets have fibers at
  −6 and +8 on 1,064 in² of concrete; **verify** whether area is total or per unit thickness: the column header
  says "Area/Thckns").

### 4.2 Implementation in Carapace

- `core/src/model/elements/fiber_wall.rs`: `ElementOps` impl (pure `assemble_tangent` from committed state,
  `commit` after convergence, like `DispBeamColumn3`). Reuse `FiberSection` and fiber kernels for the vertical
  fibers; elastic matrices for the shear, transverse and plate parts.
- Drilling DOF: the element gives no stiffness. A node framed only by walls then has a free rotation about the
  wall normal. Either Carapace's solver tolerates it with a tiny penalty (as Shell4 does) or the importer fixes
  that DOF where nothing else frames in. Decide by testing; Perform's own rule is **verify**.
- P-Δ: a geometric stiffness from the panel's vertical force (leaning-column form), since walls carry most of
  the gravity load in these towers.
- Wire: `FiberWallSpec` and `ElementKind::FiberWall` in `input/src/input_v1/tables.rs`, decode in
  `decode/elements_3d.rs` (reject in 2D), recorder columns (fiber strains/stresses at gauges, panel forces:
  axial, moment, shear per panel), following JoistFloor's commits (0cbb138 …) as the template.
- Tests: one panel in each action against hand calculations; then the Perform benchmarks below.

### 4.3 Benchmarks to run in Perform-3D (needed from you)

Small models, each with an ECHO and its results, to pin down the open points in §4.1 and §5:
1. One elastic panel (SWEL), base fixed: vertical load, in-plane shear at the top, in-plane moment, out-of-plane
   load, torsion. Gives the stiffness terms.
2. A stack of 4 panels as a cantilever (elastic): bending vs shear deflection split.
3. The same with SWIN fibers (steel + concrete), cyclic in-plane push to a few drifts: hysteresis.
4. One coupling beam (BEAM + VH1A + BEAM) between two fixed walls, cyclic.
5. One SM1A and one CM1A material on a single fiber (or a truss-like inelastic bar) through a cyclic strain
   history. Optional: only for tuning the §5 mapping.

---

## 5. Materials: map to what Carapace has

The aim is fast runs to iterate on, finalised with a real Perform run, not a 1:1 response. So no new material:
every Perform component maps to an existing Carapace material (all OpenSees ports, so the export writes the
same ones). The backbone is matched point for point where the target allows. The cyclic behaviour
(energy dissipation, degradation) is approximate. Every mapping adds an info diagnostic saying what was
dropped or approximated, grouped per component type so a model with 212 wall sections doesn't print 212 lines.

Perform backbones are YULRX: Y yield, U ultimate, L start of strength loss, R residual (given as an R/U
ratio), X deformation limit.

| Perform | Carapace | Backbone | Cyclic |
|---|---|---|---|
| `SM1A` steel fiber (trilinear Y–U–X, energy factors vs deformation) | `HystereticSM` | (εy, Fy), (εu, Fu), (εx, Fu), symmetric | `pinchY` fitted to one energy factor (below), `pinchX` 1; damage and β = 0 |
| `CM1A` concrete fiber (E-P-P, strength loss, no tension) | `HystereticSM` | compression (εy, Fy), (εL, Fy), (εR, r·Fy); tension a token 1% of Fy, flat (HystereticSM needs a tension envelope) | as SM1A |
| `EM1A` elastic fiber | `Elastic` | compression modulus; a different tension modulus is a diagnostic | — |
| `VH1A` shear hinge (trilinear YULRX, strength loss, energy factors, unloading / energy / strength-loss parameters) | `HystereticSM` | Y, U, L, R per side | as SM1A |
| `MH1A` moment hinge (E-P-P, strength loss) | `HystereticSM` | (θy, My), (θL, My), (θR, r·My) | as SM1A |
| `EC3D` connection | releases, or `Elastic` on a zero-length | — | — |

Details:
- **Rigid-plastic hinges** (initial stiffness 0, every VH1A and MH1A in the sample): the elastic branch gets a
  penalty stiffness, k = factor × the adjoining beam's stiffness in that action (default factor 100; a setting
  in the import dialog). The hinge deformations Perform gives are plastic, so each backbone point's deformation
  becomes its plastic deformation plus action ÷ k.
- **Energy factor → pinching.** A Perform energy factor is the ratio of the degraded loop's area to the
  undegraded loop's (**verify** the reference loop). Fit it once per property set with Carapace's material
  probe (`createMaterialProbe`, as Material Preview uses): run one full cycle to a reference deformation and
  bisect the pinch factor until the loop-area ratio matches. Perform varies the factor with deformation
  (SM1A in the sample: 0.70 at Y down to 0.60 at X). HystereticSM has one value, so the fit uses the factor at a
  reference deformation (default the U point, settable), and the diagnostic gives the range. The fitted values
  are stored on the material, so the fit runs once at import, not per analysis.
- **The X limit.** Perform's X is a deformation limit, not a backbone point (**verify** whether it stops the
  analysis or only flags the component). It is not mapped. The import records it on the material so a results
  check can flag fibers or hinges past X.
- **Past the last point** HystereticSM stays at the last strength when the last segment falls (Perform's
  residual beyond R) and extrapolates it otherwise, so a side without strength loss ends with a flat point at X
  (or at twice the last deformation when there is no X).
- **Why HystereticSM.** It was added (Carapace port of OpenSees 3.8.0, verified as `cyclic-hystereticsm`) for
  Perform's backbones: up to seven points per side, so Y, U, L and R all fit, where Hysteretic's three points
  dropped L (strength loss began at U) and Pinching4 needed a made-up point for a trilinear side. OpenSees
  before 3.8 refused a backbone whose second segment is not rising (an E-P-P with strength loss).
- **Fallbacks.** Steel02 for steel fibers if HystereticSM is slow with many fibers (not yet an import option).
- **Calibration (optional).** With Perform loops for one steel fiber, one concrete fiber and one shear hinge
  (benchmarks 3–5), compare and tune the defaults (reference deformation, penalty factor, damage off or on).
  Not required for phase 3.

## 6. Other Carapace gaps this needs

| Gap | Today | Needed for |
|---|---|---|
| Fiber wall element | none | §4 |
| Element install/remove between stages | stud-wall sheathing install only | `*BUILD` (outriggers out of gravity) |
| Modal damping (per-mode ratio over n modes) | Rayleigh, Rayleigh from two modes | EQ analyses; a low-rank term C = M Φ diag(2ξω) Φᵀ M kept out of the sparse matrix (Woodbury in the Newmark solve) |
| P-Δ beyond elastic beams | elastic beams only | walls, columns with P-delta key 1 |
| Event-to-event or robust stepping | Newton / Krylov-Newton with Newmark | Perform's strength-loss components; may need smaller steps and a fallback |

---

## 7. OpenSees export

The materials are OpenSees materials (§5), so frames, coupling beams, hinges and their materials export as
they are, and Carapace-vs-OpenSees verification cases can cover a coupling beam or an outrigger. Only the wall
is approximated: OpenSees has no Perform wall, so the export writes `MVLEM_3D` (fiber in plane, elastic out of
plane; its shear spring and centre of rotation differ from Perform's) with a warning, and wall models are not
compared, as for stud walls today.

---

## 8. Phases

1. **Parser and elastic import.** `parse.ts` on the sample (all sections, counts in §2), `build.ts` for nodes,
   restraints, constraints, masses, slabs, elastic frames, embedded beams, releases, loads, gravity case,
   section cuts. Walls come in as ShellMITC4 with the wall's elastic properties and a diagnostic. Coupling beams
   come in as elastic beams with a diagnostic. Check: gravity reactions against ECHO001's applied loads.
2. **Elastic fiber wall in Carapace** (§4, elastic fibers only) and the importer using it. Check: M000
   periods.
3. **Inelastic components** (§3.3, §5): SWIN fibers, coupling-beam and outrigger hinges on HystereticSM,
   with the energy-factor fit. Check: the model runs a cyclic pushover; loops look sensible next to benchmarks 3–4
   when we have them.
4. **Stages, damping, ground motions** (§6): element install, modal damping, wall P-Δ, transient from the
   imported series. Check: one EQ against Perform's results (roof drift, base shear, CB rotations).
5. **OpenSees export** (§7), and model-folder/zip import.

---

## 9. Open questions

- Is there a Perform-3D text export with full-precision coordinates, or should we decode `PF3DS` (§1.2)?
- An ECHO from an EQ series (damping, time step, record scaling) and the ground-motion records.
- The Perform benchmark models of §4.3.
- Which Perform-3D version(s) the importer must read (sample: 11.0; the earlier zip: 7.0).

---

## 10. Implementation status

Branches: PySees `perform3d-import`, Carapace `fiber-wall`. The bundled wasm is a local build of `fiber-wall` (`npm run wasm`,
`release: null`); a Carapace release must be tagged before the verification page can be regenerated.

| Item | Where | Status |
|---|---|---|
| ECHO parser, elastic import | `lib/perform3d/parse.ts`, `build.ts` | done (phase 1) |
| Fiber wall element | Carapace `core::FiberWall`, wire `fiberWalls`; PySees `FiberWall` (`lib/fiberWalls.ts`) | done: rectangles and trapezoids (ramp walls, sides parallel), elastic shear and transverse, MITC4 plate out of plane, optional P-Δ |
| Inelastic fibers | `lib/perform3d/materials.ts` | SM1A / CM1A → HystereticSM on every backbone point, EM1A → Elastic, `opts.elasticFibers` for a linear model |
| Hinges | `build.ts` `hinge` | VH1A → HystereticSM along axis 2, MH1A → HystereticSM about axis 3 (**verify** both axes and the sign of asymmetric MH1A); rigid-plastic at 100 × the adjoining segment's stiffness |
| Energy factors | `materials.ts` `fitPinch` | HystereticSM `pinchY` (with `pinchX` 1 the loop area scales almost in proportion; pinching both barely changes it), bisected through Carapace's material probe at one deformation. No cyclic degradation |
| `*BUILD` | Carapace `Element3::Staged`, wire `stagedElements` / `installStaged`; PySees `args.staged`, *Install Staged Elements* block | done: staged elements join stress-free after gravity. Without it the outrigger MH1A hinges yield under gravity and the step does not converge |
| OpenSees export of walls | `mvlemCalls` | `MVLEM_3D`: macro-fibers tiled on the fiber positions, ρ the steel share (its axial stiffness is `Ec A (1−ρ) + Es A ρ`), shear spring `G t b / h`, `-ThickMod` for Perform's out-of-plane `E t³`; each checked against closed form in OpenSeesPy 3.7.1 (the run test uses the pinned 3.8.0). Staged elements export from the start, with a warning |
| Modal damping, EQ series | — | not started: needs an EQ analysis echo |
| Structure sections, model-folder / zip import | — | not started |

Sample model (13,136 nodes after import), gravity + eigen in Carapace in about 5 s:

| | T1 (H2) | T2 (H1) | T3 (torsion) |
|---|---|---|---|
| Perform-3D (M000) | 4.61 s | 3.77 s | 2.72 s |
| Interim elastic shells (phase 1) | 2.91 s | 2.71 s | 1.91 s |
| Fiber walls, hinges, staged outriggers (I22/I33 swapped) | 4.27 s | 3.43 s | 3.01 s |
| Same, I22 → `Iy`, I33 → `Iz` (2026-12-19) | 4.73 s | 3.71 s | 2.60 s |

Frames had Perform's I22 and I33 swapped (a slab equivalent beam's lateral inertia was its vertical bending stiffness), which made
the slab-column frames 7–9% too stiff and torsion 10% too flexible. With it fixed the periods are within 3% translationally (+2.7%,
−1.7%) and 4.4% short in torsion. Remaining candidates: slab and diaphragm stiffness (ESLB through `Ep_modifier`), the hinge-axis
assumptions, and end-zone stiffness.

On the 11-node fixture, Carapace's `FiberWall` and OpenSees' `MVLEM_3D` export differ by a factor of about 2 in the first
eigenvalue: one coarse panel per wall, constant curvature at mid-height against MVLEM's rotation centre at 0.4 h, and
MVLEM's in-plane nodal rotations. Each property maps exactly on a single panel, so the export is a starting point, not a
check of Carapace.
