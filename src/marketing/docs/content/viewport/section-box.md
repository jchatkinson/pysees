---
title: Section box
description: Cut the view with a box you drag in the model.
order: 4
keywords: section box cutting plane clip crop slice drag arrows handles filter hide inside building revit limits
---

A section box shows only the part of the model inside it, and cuts whatever crosses its faces. Use it to look inside a building, or to work on one story or one bay. It changes only the view, never the model or the analysis.

![A section box cutting a five-story building, with an arrow on each face](/docs/section-box.png)

## Cutting the view

1. Click **Box** in the View tab. A box appears around the model with an arrow on each face.
2. Drag an arrow to move that face. The model is cut as you drag, and a label shows the coordinate.
3. Click **Box** again to remove it.

| While dragging | Effect |
|---|---|
| <kbd>Shift</kbd> | Moves the opposite face along too, so the whole box slides. Make the box thin first to move a slice through the building |
| <kbd>Esc</kbd> | Puts the box back where it was |

In a very large model the view is cut when you let go rather than as you drag.

In a plan or elevation, the arrows are on the faces you see edge-on. They work while the Select tool is active.

## More options

The **Filter** menu in the View tab has the rest:

- **Section box around the selection** fits the box to the selected objects.
- **Show the box and its arrows**: clear it to hide the box and keep the cut.
- **Section box limits…** takes typed x, y and z limits. Each is optional, so one limit alone is a cutting plane.

## What it affects

- Parts that are cut away can't be clicked, and **Fit** frames what is left.
- Grids, levels and PDF underlays are not cut.
- Results are cut along with the model, so force diagrams and contours show only inside the box.
- It works together with the other [view filters](/docs/viewport/view-menu#filtering-the-view) and with Isolate, and is saved with the project.
