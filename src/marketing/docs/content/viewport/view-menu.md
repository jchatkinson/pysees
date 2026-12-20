---
title: View tab and display
description: Toggle what is drawn in the viewport, and how labels are shown.
order: 3
keywords: view tab section cuts show hide node ids element ids supports loads grid levels sheets labels extrude isolate filter section box cutting plane stories springs columns beams walls floors
---

The ribbon's **View** tab holds the view commands and display toggles. Defaults are in brackets.

| Group | Commands |
|---|---|
| **View** | 3D, Plan, Elevation, Ortho, Fly. See [Views](/docs/viewport/views) |
| **Stories** | The story or grid picker, Up / next, Down / prev, Above |
| **Zoom** | Zoom in, Zoom out, Fit (<kbd>F</kbd>) |
| **Show** | Extrude (off), Nodes (on), Elements (on), Supports (on) |
| **Filter** | Springs, Box, Clear, and the Filter menu. See [Filtering the view](#filtering-the-view) |
| **Isolate** | Isolate, Show all. See [Selecting and editing](/docs/model/editing#select-isolate-and-delete) |
| **Loads** | Nodal (on) and Element (on) loads, load Values (off), and a picker to show or hide each pattern |
| **Labels** | Node IDs (off), Element IDs (off) |
| **Reference** | Ground grid (on), Grids (on), Levels (on), Sheets (on), Sheets 3D (off, 3D models), [section cuts](/docs/results/section-cuts) (on). See [PDF underlays](/docs/viewport/underlays) |

View settings and the view filter are saved with the project.

## Filtering the view

The **Filter** menu narrows what the viewport shows, in any view (3D, plan or elevation) and together with Isolate:

- **Categories**, each with its count: Columns, Beams and Braces (line elements within 10° of vertical, within 10° of level, or between), Walls and Floors (panels by how steep they are; stud walls and fiber walls are walls, diaphragms and joist floors are floors), Springs (zero-length elements and links) and Other.
- **Element types**: one `eleType` at a time, for finer control.
- **Stories**: any set of stories, each the elements its plan shows (those whose top lies between the level below and the level).
- **Section box…**: x, y and z limits, each optional, so one limit alone is a cutting plane. **From selection** fills them from the selected objects.

**Springs** in the ribbon hides or shows the Springs category in one click: each spring draws a glyph, which crowds a model with many hinges. While a filter is on, the view's name in the corner says what it hides, with a **clear** link; **Clear** in the ribbon does the same.

Hidden objects can't be clicked, and **Fit** and **Select › In view** take only what is shown. A filter changes nothing in the model or the analysis.

## Labels

Grid bubbles, level names, IDs, load values and result values are drawn in the 3D scene at a fixed size on screen, so the model hides the ones behind it. ID and value labels show through a little of the member they sit on, so a node inside an extruded member keeps its label.

Above 5,000 nodes or elements in the view, ID and result value labels are not drawn; the view's name in the corner lists the labels hidden this way. Loads are drawn without values above 500 load arrows.
