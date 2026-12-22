---
paths:
  - "src/app/lib/units/**"
  - "src/app/components/**"
  - "src/app/lib/{commandSchemas,combos}*"
  - "src/app/types/{schema,model}.ts"
---

# Units

Paths are relative to `src/app` unless they start with `src/`, `scripts/`, `docs/`, `bridge/` or `public/`.

Carapace and OpenSees are unitless; the **model is stored in one consistent system** (`ModelConfig.units`: a length, force and time unit, chosen at init and fixed; absent = unitless model). Display units are presentation only (`unitPrefs` in the store, saved in the `display` directive; base units in the `project` directive): values convert at the UI boundary and are never stored converted.

- `lib/units/units.ts`: categories are dimensions as exponents of [L, F, T]; a category follows the displayed length/force/time until set explicitly. `makeUnitContext(base, prefs)` gives `toDisplay` / `fromDisplay` / `parse` (typed `4 ft`); `useUnits()` is the hook. Inactive (unitless) contexts convert and label nothing. Result values: `lib/units/resultUnits.ts`.
- `lib/units/quantities.ts`: `ArgDef.qty` tags, applied from `QTY_RULES` (keyed `fn` or `fn/Type`, then arg name) by `tagQuantities` inside `getAvailableSchemas`. An untagged arg is dimensionless and shows no unit. `units.test.ts` fails if a rule names an arg that no schema has. The fiber section editor sets its own column units (`sections/ChildRowList.tsx`).
- Per-DOF vecs use `dofForce` / `dofMass` (translational for the first ndm entries); `sp` uses `dofValue`.
- A uniaxial material has a `usage`, `stress-strain` (default; fibers, trusses) or `force-deformation` (springs), fixed at creation (form-only key `__usage`, saved in an `entity` directive). Its args are tagged by role (`mStress`, `mStrain`, `mModulus`) that the usage resolves to units. `MaterialPicker` filters by usage and `validateSchemaResult` rejects a mismatch.
- Field edits write back only when the text changed (no float drift), snapped to 12 significant digits.
- Not yet converted: script export (no unit prelude), plot axes, templates/AISC/ground-motion data.
