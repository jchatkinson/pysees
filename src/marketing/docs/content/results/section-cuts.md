---
title: Section cuts
description: Draw a line across the model and read the forces passing through it.
order: 8
keywords: section cut storey shear story force resultant plane frame wall shell diaphragm free body draw line plan elevation
---

A section cut reports the total force and moment that one side of a line applies to the other, for example a storey's shear, a wall's overturning moment, or the forces carried across a slab. Cuts are drawn on the model and are saved with the project. Each one is re-evaluated against whatever run, step or combination is shown.

## Drawing a cut

1. Switch to a **plan** or an **elevation** (a 2D model has only its elevation). You can't draw a cut in the 3D view.
2. Start the tool with **Results › Cut** (<kbd>Alt</kbd>+<kbd>X</kbd>), or **Draw cut** in the right panel's **Section cuts** section.
3. Click the two ends of the line. Points snap like the other drawing tools. Keep clicking to add more cuts, and press <kbd>Esc</kbd> to leave the tool.

What the line cuts depends on where you draw it:

| Drawn in | Cuts |
|---|---|
| A plan | Vertically along the line, through every story |
| A grid's elevation | Square to the elevation, through that grid's frame only (the same slice the elevation shows). A horizontal line across a frame gives its storey shear |
| The front elevation of a 3D model, or a 2D model | Along the line, through everything behind it |

Only what crosses the line between its two ends is included.

## Reading the forces

The **Section cuts** section of the right panel's Results tab lists every cut with its forces at the shown step, case or combination. The forces are those that the **positive side** applies to the other side. The positive side is to the left of the line as you drew it: a line drawn left to right reports what the part above applies to the part below.

| Column | Meaning |
|---|---|
| P | Force normal to the cut |
| V2, V3 | Shears: V2 along the line, V3 across it (out of the view) |
| T | Torsion, about the normal |
| M2, M3 | Moments about the line's two in-plane axes |

A 2D model shows P, V and M. Tick **Global axes** for Fx … Mz instead. Moments are taken about the centroid of the points where the cut crosses the elements.

Under each cut's name, the list shows where it runs and what it crosses: the number of frames, shells and walls. **Not included** names elements the cut passes but can't account for.

- The chart button plots the cut's forces over the steps of the shown case (see [Plots](/docs/results/plots)).
- The trash button deletes the cut.

## What is cut, and how

| Element | How the cut is taken |
|---|---|
| Beam-columns and trusses | At the crossing point, from the end forces plus any uniform member load up to it (the same free body as the force diagrams) |
| Shells, along edges (default) | Each shell belongs to the side its centroid is on, and the cut force is the recorded nodal forces between shells on opposite sides. Exact, but the cut follows element edges near the line |
| Shells, through their interior | Tick **Shells through their interior**: the stress resultants are extrapolated to each shell's corners, then taken as linear along the line. Exact for constant or linearly varying resultants; approximate where they vary faster, such as in-plane bending of a coarse mesh |
| [Stud walls](/docs/model/stud-walls) | Cut across their height (a horizontal cut) by their whole-wall pier forces, linear between the base and the top of the framing |

Flexible diaphragms, links, and stud walls cut vertically are not included yet. Joist floors carry nothing across a cut.

For a response spectrum case, or a combination that includes one, each mode is summed across the cut first and the modes are combined after. The result is the net force across the cut, such as a storey shear, and like any combined value it has no sign.

## Showing and hiding

Cuts are drawn as translucent planes with their names. **Cuts** in the View tab's Reference group shows or hides them. They are always shown while the Section cut tool is active.
