---
title: Fiber walls
description: Perform-3D style shear-wall panels: fibers for axial and in-plane bending, elastic shear and out-of-plane plate (Carapace only).
order: 25
keywords: fiber wall shear wall panel perform-3d swin concrete wall reinforced core coupling beam mvlem carapace
---

A **fiber wall** is a four-node wall panel, in the style of Perform-3D's shear wall element. It is how [Perform-3D import](/docs/files/perform3d-import) brings walls in, and you can add one yourself as the `FiberWall` element in the Element command form.

> [!NOTE]
> Fiber walls run in Carapace only and need a 3D model. An exported OpenSees script writes each one as an `MVLEM_3D` element with a warning.

## Behaviour

| Action | Behaviour |
|---|---|
| Vertical axial and in-plane bending | A fiber section across the panel: nonlinear |
| In-plane shear | Elastic: shear modulus × shear thickness (`Gt`) |
| Horizontal axial | Elastic: modulus × transverse thickness (`Et`) |
| Out-of-plane bending and torsion | An elastic plate: bending thickness `tb`, modulus `Eoop`, torsion thickness `tt`, Poisson ratio `nu` |
| In-plane rotation at the nodes | None: frame beams into a wall through an embedded beam, as in Perform-3D |

**P-delta** (`-pDelta`) adds the panel's axial force acting on the sway of its top edge.

## Geometry

Nodes go bottom left, bottom right, top right, top left. Panels may be rectangles, or trapezoids with two parallel sides (ramp walls).

The section is a [Fiber section](/docs/model/fibers-patches) of point fibers placed across the panel: `y` from the panel's centre toward its second node, `z` zero. Fibers at the same `y` act together (typically the concrete and the bars of one strip).

## Display

Walls are drawn and picked like shells, and show their displaced shape. The [extruded view](/docs/viewport/views#extruded-view) draws them at their thickness: the total area of their fibers over the panel's width (else `tb`). Hide them with the view filter's **Walls** category.
