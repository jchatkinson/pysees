# Member design and ForteWEB export (plan)

Phase 1 of the Forte work (`docs/forte-integration/README.md` covers the API, now phase 2): PySees designs the timber gravity members it
already models, to CSA O86:19, and exports them as a ForteWEB job (`.4te`) so the engineer can check them independently in Forte. No
network, no credentials.

## Scope

In:
- **Joists** of joist floors (`joistFloor`, `lib/floors.ts`).
- **Headers** over stud-wall openings (`framing.openings[i]`, `lib/lumber.ts`).
- **Floor beams**: 2-node beam-columns a floor bears on (`isFloorBeam`), once given a timber design property.
- Sawn lumber, single or built-up (O86 clause 6). Engineered products (LVL, LSL, PSL, I-joists) through a product table with
  manufacturer values (clause 15), see Products.
- Checks: bending, shear, bearing, deflection. Load combinations NBC 2020.
- `.4te` export of the same members, with their loads by class.

Out (later phases): studs and posts (compression 6.5.5, combined 6.5.10), rafters and roofs, glulam (clause 7), floor vibration
(O86 Annex A.5.4.5), notches, connections and hangers, NDS / IBC design (the structure below leaves room for it), ForteWEB API.

## The central record: `DesignBeam`

Forte needs exactly what a design check needs: a member's spans, supports, loads by class, product and criteria. So one intermediate
record feeds both, and the checks and the export can't disagree about what the member is.

```ts
// lib/design/types.ts
interface DesignBeam {
  key: string                      // stable: 'joist:<floor>:<group>', 'header:<wall>:<opening>', 'beam:<element>'
  kind: 'joist' | 'header' | 'beam'
  name: string                     // ≤ 50 chars (4TE `StringValue50`)
  level: { name: string; z: number }   // story, for grouping (4TE ProblemContainer)
  supports: { x: number; bearing: number; on: 'wall' | 'beam' | 'jack' | 'foundation'; material?: string }[]  // centrelines, model units
  ends: [number, number]           // member ends (overhangs where they pass the end supports)
  loads: { kind: 'uniform' | 'point'; x0: number; x1?: number; w: Partial<Record<LoadType, number>>; trib?: number; source: string }[]
  product: BeamProduct             // what PySees has: lumber grade + size + plies, or a product-table entry
  criteria: { liveDefl: number; totalDefl: number; kh: 'none' | 'case1' | 'case2' | 'builtUp'; lateral: LateralSupport; service: 'dry' | 'wet' }
  spacing?: number                 // joists: on-centre spacing
  notes: string[]                  // assumptions made while building it (shown in the card and exported as Forte notes)
}
```

Loads are kept **by load type** (`LoadType` from `types/combos.ts`), never pre-combined: the checks combine them (with KD per combination)
and Forte receives them by class.

## 1. Building design beams (`lib/design/members.ts`)

Pure functions of the model (and, for headers, results). Each returns `{ beams, problems }`; a member that can't be built is a problem
row, not a silent skip.

**Load type of a load.** A pattern's type is its stage's case type: `comboCases` + `caseType(comboSet, …)` (the same guess and override the
Combinations dialog uses). Patterns of type `-` are reported and left out. A pattern in no static stage is reported.

**Joists** (no analysis needed):
- From Carapace's framing of the floor (wasm `joistFloorFraming`, as `lib/joistElements.ts` reads it): each joist piece's stations,
  which are supports (`bears`) and its load per unit pressure per segment; spans are between supports, overhangs past the end ones.
  (PySees' own strip statics, `floorTransferRows` / `stripReactions`, are gone.)
- Group strips with the same span pattern (within a tolerance, e.g. 10 mm) into one design beam: the governing strip of a group is the
  longest. The card shows how many strips each group covers.
- Loads: each `floorLoad` child's area loads × spacing, as uniform line loads by type; `trib = spacing` for the 4TE area load.
- Bearing length: the wall's plate width (stud depth `sizeOf(framing.stud).d`), or the beam's width; on a wall, `on: 'wall'`.
- `joists: 'elements'` floors: same design beam (the statics model); when results exist, compare its reactions with the analysis and add a
  note if they differ by more than 10% (settling supports).

**Headers** (need a run):
- Span: opening edges `x0..x1`; supports at the jacks, bearing length = jack plies × stud thickness, `on: 'jack'`.
- Loads per static case from the recorded wall members (`readWallMembers`): each cripple's bottom force over the opening is a point load
  at its x. Without a cripple (an opening right under the top plate), the header's own recorded shear and moment points
  (`readWallHeaders`) are used to back out an equivalent uniform load, with a note.
- Before a run: the header card says "Run the analysis to design headers".

**Floor beams**:
- Supports: nodes along the beam's member chain (`memberDetailOf` stitching) that have a support, a wall or a post under them.
- Loads from the model by pattern: the floor's `FloorTransfer.nodal` point loads on its nodes, its own `eleLoad`s (uniform, point).
- When results exist, compare the design-beam moments with Carapace's member forces at the same combination and note a difference over
  10% (frame action, a support that settles).

## 2. Beam statics (`lib/design/beam.ts`)

A small 1D solver independent of Carapace: Euler–Bernoulli continuous beam by the stiffness method (nodes at supports, load points and
overhang ends), shear deformation optional (I-joists, where the product table gives K). Per load type it returns, at stations along the
member: V, M, deflection, and each support's reaction. Superposition gives any combination.

- **Pattern live loading:** NBC 2020 4.1.5.3.(1) requires the uniformly distributed live load over the whole area *or on any portions of
  it*, whichever is most critical. For multi-span members, live (and snow) load each span on or off (2ⁿ patterns for n ≤ 6 spans, else
  adjacent pairs and alternates) and envelope.
- Tested against closed-form cases (simple span, cantilever, two equal spans, point loads) and against Carapace's joist results.

## 3. Load combinations (`lib/design/combos.ts`)

- **Strength:** reuse `nbc2020Combos` (Table 4.1.3.2.-A, with 1.25D / 0.9D), run on the design beam's load types instead of stages.
- **KD per combination** (O86 5.3.2, Table 5.1): 1.15 if the combination includes W or E, else 1.00 if it includes L or S, else 0.65.
  When the specified long-term load exceeds the standard-term load, KD = 1.0 − 0.50 log(PL/PS) ≥ 0.65 (5.3.2.2). Every combination is
  checked with its own KD (5.3.2.3: the most severe combination counts the resistance too), so 1.4D at 0.65 can govern.
- **Serviceability** (NBC 2020 Table 4.1.3.4., materials not subject to creep for phase 1): 1.0D + 1.0L, 1.0D + 1.0S, with companions
  0.35L or 0.35S (0.5L for storage). Live deflection from L (or S) alone against L/`liveDefl`; total against L/`totalDefl`.

## 4. Checks (`lib/design/o86.ts`)

One function per check returning a `CheckRow` with the demand, the resistance, the ratio, the governing combination and location, and
every factor with its clause, so the card can show the calculation line by line.

| Check | Clause | Notes |
|---|---|---|
| Bending | O86 6.5.3.1: Mr = φ Fb S KZb KL, φ = 0.9, Fb = fb (KD KH KSb KT) | negative moment over interior supports and at cantilever roots too |
| Lateral stability KL | 6.5.3.2.1 (d/b ≤ 2.5: 1.0); 6.5.3.2.3 prescriptive ratios 4 / 5 / 6.5 / 7.5 / 9; 6.5.3.2.4 built-up | otherwise 7.5.6.4 (phase 1: report "needs KL by 7.5.6.4" as a failed check rather than compute it) |
| Shear | 6.5.4.3: Vr = φ Fv (2An/3) KZv, φ = 0.9, Fv = fv (KD KH KSv KT) | loads within d of a support may be omitted (6.5.4.2.1); the solver reports V at d from each support face |
| Bearing | 6.5.6.2: Qr = φ Fcp Ab KB KZcp, φ = 0.8 | on the member (joist/header/beam) and on what it bears on (top plate); reuse `bearingQr` (already 6.5.6.2) |
| Deflection | 5.4.2 (1/180 minimum, and limit damage); 5.4.1 Es = E (KSE KT) | criteria from the member (defaults: floor L/360 live, L/240 total) |
| System factor KH | 6.4.4.1 (case 1), 6.4.4.2 (case 2: sheathed joists), 6.4.4.3 (built-up), Table 6.12 | joists default case 2, built-up headers and beams `builtUp`, single members none |
| Size factor | 6.4.5, Table 6.10 | |
| Service, treatment | KS Table 6.11 area, KT Table 6.11 | phase 1: dry, untreated (factors 1.0) with the setting stored for later |

**Data** (`lib/lumber.ts` grows a table): fb, fv, fcp, ft, fc, E, E05 per species group and grade from O86:19 Table 6.4 (dimension
lumber; Tables 6.5–6.9 for other categories later), and KZ from Table 6.10. Values are read from the code page images when this is
implemented (the building-codes tools), and each table row carries its table reference. NDS grades in `GRADES` stay analysis-only
(no strengths) until NDS design is added.

Built-up members: plies × single section (S and An scale with plies), KH from Table 6.12 for built-up beams.

## 5. Products

- **Sawn lumber:** grade (existing `GRADES` keys, O86 only) + size (`SIZES`) + plies. Joists already carry `joist: { grade, size, plies }`;
  headers `framing.openings[i].header / headerPlies` with `framing.headerGrade`; beams get the same through their design property.
- **Engineered (LVL, LSL, PSL, I-joists):** the Forte catalogue (`productsData.json`) has ids, labels and depths but no design values. O86
  clause 15 takes them from the manufacturer's evaluation report (I-joists: Mr', Vr', EI, K, reactions, 15.2.3; SCL: specified strengths,
  15.3). Phase 1: a user product table (`designProducts` in the project, saved in the `report` directive) where the engineer enters
  the published values for the products they use; PySees ships none by default. This is also exactly where the Forte check earns its
  place: Forte has the real values.
- The analysis keeps using EI / EA from the same product (as `applyFraming` and `joistEi` do now), so a size change in design changes
  the model: one op, one undo step, results cleared.

## 6. Where the settings live

- Design settings that belong to a member (criteria, lateral support, KH case, product) are model data on the element, beside what is
  already there: `joistFloor` args `design`, `framing.openings[i].design`, a beam's `args.design` (a PySees-only arg kept in the entity
  annotation, like `autoMesh`). Changed only through ops (`design.assign`, `design.setProduct`; headless tests in `ops.test.ts`).
- Project-wide defaults (code edition, service condition, deflection criteria, live-load patterning on/off) in the `report` directive
  beside `comboSet`.
- Check results are derived, never stored, recomputed on demand (cached per model + results like `withAnalysisModel`). Headers' and
  beams' cross-checks follow results invalidation.

## 7. UI

- **Design tab** in the ribbon: Check all, Check selection, Design table, Export to ForteWEB, Settings.
- **Design table** (right panel, TanStack Table): member, level, product, governing check, ratio (coloured), combination, KD. Filter by
  kind, level, failing. Click selects the member in the viewport.
- **Member design card** (selecting a member with design data): spans and loads diagram, V / M / deflection charts (reusing the
  `MemberDetailPanel` chart pieces), the check rows with every factor and its clause, notes. "Try sizes" lists the sizes from the grade's
  table that pass, smallest first; picking one runs `design.setProduct`.
- **Viewport:** Results › Design ratio colours members by their governing ratio (same heat scale as the member forces); members not
  designed are grey.
- Report: a printable page of the table plus each member's card (browser print, like the verification pages); PDF later.

## 8. ForteWEB export (`lib/forte/`)

Pure functions, `writeForte(beams, settings) → string`, one op `forte.export` (history `none`, like `project.export`), download through
`fileActions` (File › Export › ForteWEB job… and Design › Export to ForteWEB). Codes below are from `ForteSchema.xsd` v5.5
(`docs/forte-integration/README.md`).

- **File:** XML with BOM, `Version 5.5`. Units: inches and pounds (lb, lb/in, psi) whatever the model's units, through `lib/units`.
  `UOMSetting` 3 (metric display) when the model is metric, else 1.
- **ForteSettings:** `BuildingCode` 18 (NBCC2010, the only Canadian code in v5.5) for an O86 project, with a note in the file and a
  dialog warning that the code must be checked in ForteWEB. Other settings from the sample's values. NBCC location ids left at the sample's
  until Weyerhaeuser gives the table (a warning says to set the location in Forte; it affects only Forte's own snow/wind loads, which
  PySees doesn't use since it sends its own).
- **ProblemContainer** per level (story name), **Problem** per design beam:
  - `MemberType` 1 joist / 4 dropbeam (flushbeam 2 if the beam's top is at the joists' top) / 31 header; `StructuralSystem` 1 floor,
    3 wall for headers.
  - Spans: `DimensionerTemplate` 1 (clear span); span lengths between bearing faces, overhangs as `HasLeft/RightOverHang`.
  - Supports: `SupportType` 6 stud wall, 0 beam, 10 trimmer (header jacks), 2 plate on concrete (a support on a fixed node with no wall);
    `Material` from the grade's species (5 DF, 4 Hem-Fir, 6 SPF, 11 Northern); `Length` = bearing length clamped to the schema's 1.5–14 in,
    with a note when clamped.
  - Loads: one `LoadDef` per load: joists `LoadType` 3 (uniform area, trib = spacing, magnitudes in psi), headers and beams 0 (point) or 2
    (uniform linear). Each `Load` is a class: D → 5, L → 4 (floor), S → 0, W → 1, E → 2. (Forte's class 3, roof live, has no PySees type
    yet.)
  - `ConsideredProducts`: the series/depth/plies matching the PySees product when the catalogue has it (sawn lumber group 4 has DF-L and
    others by grade; mapped in a small table), plus the product groups the user ticks in the export dialog (e.g. let Forte also try TJI,
    LVL) so Forte can propose alternatives.
  - `LiveDeflectionRatio` / `TotalDeflectionRatio` from the member's criteria, `DeflectionCriteriaSetting` 1 (code minimum) unless set.
  - `Notes`: the design beam's notes plus "Exported from PySees; loads by class from PySees' load takedown".
  - `MemberReactionLinks` empty: PySees has already carried the loads down.
- **Export dialog:** which members (all designed, selection, failing only), product groups to consider, and a summary of warnings
  (clamped bearings, members skipped and why).
- **Tests:** `forte.test.ts` checks the XML for the sample's three members built by hand (joist, drop beam, header) against the values in
  `forteFile4TEData.4te`, and a stud-building template export. When the XSD is available locally (`FORTE_XSD=path`, it can't be committed),
  the test validates the output against it with `xmllint --schema` or lxml (neither is installed now; add lxml to the dev requirements);
  otherwise it skips that step.

## 9. Order of work

1. `beam.ts` statics + tests (closed forms, agreement with Carapace's joist results).
2. Lumber strength tables (O86 Table 6.4, 6.10, 6.12) and `o86.ts` checks + tests against Wood Design Manual 2020 examples (in the code
   library: `cwc-wood-design-manual-20`).
3. `members.ts` for joists, design combinations with KD; the design table and card for joists.
4. `.4te` export for joists; open it in ForteWEB by hand and compare (the first real independent check).
5. Headers (from results), then floor beams; their export.
6. Engineered product table; "Try sizes"; design-ratio colours; printable report.

## Open questions

- Does ForteWEB accept a hand-uploaded `.4te` (File › Import) in the current version? If not, the user needs Forte desktop to open it.
- v5.5 lists only NBCC 2010 for Canada: does ForteWEB upgrade the code on import, or is there a newer 4TE version (asked in the README)?
- Should the design defaults be per level (roof vs floor criteria) from the start, or project-wide first?
- Lateral support for floor beams and headers: default to "compression edge held by joists ≤ 610 mm" (6.5.3.2.3 c) for beams the floor
  bears on, and "no intermediate support" (a) for headers?
