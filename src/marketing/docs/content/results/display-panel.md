---
title: Results display panel
description: Choose what the viewport shows after a run.
order: 1
keywords: case result type scale undeformed values fill display
---

![Switching between the eigen, pushover and earthquake cases and their results in the Display Results panel](/docs/results-display.gif)

After a run, the **Display Results** panel opens over the viewport. Its header has a plot button and a close button.

![The Display Results panel and a bending moment diagram on a 2D frame](/docs/results-moment-diagram.png)

The panel contains:

| Control | Meaning |
|---|---|
| Case | The analysis stage to show |
| Result | None, Deformed shape, Axial force, Shear, Torsion (3D), Bending moment, Shell stress resultants (3D, shells only) or Mode shape (modal cases) |
| Scale | Per result type, with an **Auto** checkbox |
| Show undeformed wireframe | Draws the original shape behind the deformed one |
| Fill diagrams | Fills force diagrams |
| Show values | Labels diagram values |

Diagram types apply to non-modal cases. In 3D the member forces are P, V2, V3, T, M2 and M3, in the beam's [local axes](/docs/getting-started/concepts-glossary): 1 along the member, 2 and 3 its local y and z.

## Walls

**Walls** in the Results tab lists each wall's integrated forces, one P, V2, V3, T, M2 and M3 per wall, at the bottom or top of a story. Each is the force the part above applies to the part below (P tension positive), about the centroid of the wall's edge. Axis 1 is up, 2 along the wall and 3 square to it. Walls with the same label on a story act as one, such as the panels of a core or an imported ETABS pier. Click a row to select the wall.

**Reactions** draws a supported wall's reactions as the same single resultant. Clear **Each wall's reactions as one** in the display settings to see them at each mesh node.

Playback controls are described in [Step playback](/docs/results/playback).
