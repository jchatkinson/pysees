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

With a member force shown, each wall also draws its own P, V2, V3, T, M2 or M3 up its centreline. **Walls, at size** in this panel turns those diagrams off or makes them larger or smaller (1 is automatic), and **Each wall's reactions as one** draws a supported wall's reactions as a single resultant. See [Wall forces](/docs/results/wall-forces).

Playback controls are described in [Step playback](/docs/results/playback).
