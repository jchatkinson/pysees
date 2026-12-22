---
paths:
  - "src/app/generated/**"
  - "src/app/lib/commandSchemas.ts"
  - "src/app/types/schema.ts"
  - "src/app/lib/commands/**"
  - "src/app/components/SchemaFormField.tsx"
  - "scripts/*schema*"
  - "scripts/uniaxial-material-defaults.json"
---

# Schema system

Paths are relative to `src/app` unless they start with `src/`, `scripts/`, `docs/`, `bridge/` or `public/`.

Forms and OpenSeesPy codegen derive from declarative `ArgDef` schemas (`types/schema.ts`,
`lib/commandSchemas.ts`); there is no per-command UI code. `SchemaFormField` renders the tree
(int/float/str, vec, flag, choice, idlist); fields with no schema default start blank.

- `src/app/generated/commandSchemas.generated.ts` is generated from the OpenSeesPyDoc RST:
  `npm run schema:extract` then `npm run schema:build` (see README). Curated uniaxial defaults and
  optional-arg overrides live in `scripts/uniaxial-material-defaults.json`. Prefer fixing the generator
  inputs over hand-editing generated output (if you must patch it, mirror the change in the generator). `npm run schema:check` fails if the
  committed file differs from what the generator produces.
- `scripts/schema-patches.json` holds corrections the docs can't express, applied at build time (`command` or `command/Type` → wholesale `args`,
  vec `length` (number, `ndm`, `ndf`, or `{ref, times}` = counted by an earlier arg), `kind`, `word`, and per-arg `ndm: 2|3`). Each carries a `_why`. The build also merges a
  command's several doc signatures into one ordered list and renames repeated arg names (`eleOnlyEles`) so a values bag can hold them all.
- `lib/templates.ts` provides starter models; their material `args` must use schema names.

### ndm-specific layouts

Some commands take different arguments in 2D and 3D (`section Elastic`: `E A Iz [G alphaY]` vs `E A Iz Iy G J [alphaY alphaZ]`). An `ArgDef`
may carry `ndm: 2 | 3`, and `getAvailableSchemas(ndm)` returns schemas resolved to that dimension (memoized), so forms, decode and encode only
ever see a plain list. Elements get their layout from `lib/commands/tables.ts` (`elementArgs(spec, ndm)`), checked in `ndmLayouts.test.ts`.
Tag the arg, don't branch on `ndm` in UI or codec code.
