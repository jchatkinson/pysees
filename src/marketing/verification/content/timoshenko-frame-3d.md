---
title: Timoshenko portal frame in 3D with P-Delta
description: A 3D portal of deep ElasticTimoshenkoBeam members under gravity, then pushed laterally; the columns use -geomNonlinear.
features: ElasticTimoshenkoBeam (3D, Iy ≠ Iz, Avy ≠ Avz, -geomNonlinear), beamUniform loads in local z, gravity then displacement-controlled push
---

A one-bay by one-bay portal, 6 m by 4 m in plan and 3.5 m tall, with every member an `ElasticTimoshenkoBeam`. The members have different moments of inertia and shear areas in their two planes, so each bending plane and each shear area is exercised.

The beams carry 40 kN/m in local z and the columns 1500 kN each. These loads are held, then the roof is pushed in X and Y under displacement control. The columns use `-geomNonlinear`, OpenSees' shear-flexible geometric stiffness, so the heavy axial load softens the sway. Displacements, reactions and element end forces are compared step by step.
