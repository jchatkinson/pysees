---
title: Wall forces
description: See each wall's P, V2, V3, T, M2 and M3, in the model and in a table.
order: 7
keywords: wall pier forces integrated resultant shear overturning moment axial torsion label core diagram story storey etabs shell
---

A wall made of shells has stresses at every point of its mesh. For design you usually want one axial force, one shear and one moment per wall and story. PySees adds up the shell forces along the bottom and the top of each wall and reports them as a single P, V2, V3, T, M2 and M3.

![Moment diagrams up the walls of a five-story building](/docs/wall-forces.png)

## In the model

1. Run the analysis, then open the **Results** tab.
2. Click **Axial P**, **Shear V2**, **Shear V3**, **Torsion T**, **Moment M2** or **Moment M3**.

Each wall draws that force up its centreline, story by story. Beams and columns draw theirs at the same time.

- **Point at a wall** to read all six forces at its bottom and top.
- **Values** labels the diagrams. In a large building, an elevation or a [section box](/docs/viewport/section-box) keeps the labels readable.
- **Walls, at size** in the [display panel](/docs/results/display-panel) makes the wall diagrams larger or smaller, or turns them off. Walls have their own scale, because their forces are usually far larger than a beam's.

Walls and floors fade to thin outlines behind force diagrams, and their mesh is hidden. In the other views, **Analysis** in the View tab (<kbd>Shift</kbd>+<kbd>G</kbd>) shows or hides the mesh.

The [largest and smallest values](/docs/results/extrema) shown with a force include the walls.

## In a table

**Walls** in the Results tab lists the forces of every wall at the bottom or top of each story. Click a row to select the wall.

## Which walls act together

Walls with the **same label** and the same bottom and top elevations act as one. Their forces are added about the centroid of the combined shape, so an L-shaped wall or a core gives one set of forces.

- To group walls, select each one and give them the same **Label** in the area card. Changing a label clears the results, so run again afterwards.
- A wall with no label is on its own, even where it touches another.
- The same label on another story is a separate result for that story.
- Distance doesn't matter: two walls at opposite ends of a building with the same label are added together.
- Panels that cover different heights within a story are reported separately, even with the same label.

Walls [imported from ETABS](/docs/files/etabs-import) are labelled with their pier names.

## Axes and signs

| Force | Meaning | Drawn |
|---|---|---|
| P | Axial force, tension positive | In the plane of the wall |
| V2 | Shear along the wall | In the plane of the wall |
| V3 | Shear across the wall | Out of the plane |
| T | Torsion about the vertical axis | In the plane of the wall |
| M2 | Bending out of the wall's plane, about axis 2 | Out of the plane, on the tension side |
| M3 | Bending in the wall's plane, about axis 3 | In the plane, on the tension side |

Axis 1 points up, axis 2 runs along the wall and axis 3 is square to it. For walls that act together, axis 2 follows the direction with the most wall length.

Each force is the one the part above applies to the part below, about the centroid of the wall's edge.

For a response spectrum case, or a combination that includes one, each mode is added up over the wall first and the modes are combined after. Like any combined value, the result has no sign.

## Reactions

**Reactions** draws a supported wall's reactions as the same kind of single resultant. Clear **Each wall's reactions as one** in the display panel to see them at each mesh node.

For the force through part of a wall, or through several walls and columns at once, draw a [section cut](/docs/results/section-cuts).
