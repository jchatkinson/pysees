# View filter

A display filter on what the viewport shows, on top of the view mode (3D, plan, elevation) and Isolate. It is
presentation state, like the Show toggles: it never changes the model, it is not an operation and has no undo, and
it is saved with the project's display settings.

## What it filters

| Filter | Keeps | Notes |
|---|---|---|
| **Categories** | elements of the shown categories: Columns, Beams, Braces, Walls, Floors, Springs, Other | Line elements by their angle to the up axis (Z in 3D, Y in 2D): within 10° of it a column, within 10° of level a beam, else a brace. Area elements (shells, walls, floors, areas) by their normal: within 45° of level a wall, else a floor. Stud walls and fiber walls are walls; diaphragms and joist floors are floors. Zero-length elements and links are springs. |
| **Element types** | elements of the shown `eleType`s | Finer than categories, for one element type. Both must pass. |
| **Stories** | elements in the shown stories | A 3D model's story is what its plan shows (ETABS): the elements whose top lies in (level below, level]; Base is the elements whose top is at or below 0. Any set of stories, not only a range. |
| **Section box** | elements with every node inside the box | x, y, z min and max, each optional (so "z max" alone is a cutting plane). Can be set from the selection's extent. |

A node is shown when a shown element uses it, or when no element uses it and it passes the stories and box.
Supports, loads and constraints follow their nodes and elements, as they do for plans and Isolate.

## Where it applies

`viewSlice` (plan, elevation) → **view filter** → Isolate → scene index. Drawing, picking, labels, results,
**Fit** and **Select › In view** all see the filtered set, so what is hidden can't be clicked or selected by
accident. A plan's ghosts of the story above follow the category and type filters.

## UI

- View tab › **Filter** group: a **Filter** menu (category check items with counts; Element types and Stories
  submenus; **Section box…**; **Clear filter**), a **Springs** toggle (the Springs category: hinges and springs
  draw a glyph each and crowd an imported model) and **Clear filter**.
- **Section box…** opens a small dialog: six optional fields in display length units, **From selection**, **Clear box**.
- While a filter is on, the viewport's corner label says so ("· filtered: …"), so a hidden object is never a mystery.

## Code

- `lib/editor/viewFilter.ts`: `ViewFilter`, `elementCategory`, `filterView` (pure; tested in `viewFilter.test.ts`).
- Store `viewFilter` / `setViewFilter`; reset with a new project; saved in the `display` directive.
- `ViewportScene` applies it; `Ribbon` `ViewFilterControl`; `SectionBoxDialog`.
