---
title: Quads and shear-deformable triangles
description: MITC4 quads and ASDShellT3 triangles under self-weight and pressure.
features: ShellMITC4, ASDShellT3, shell pressure, self-weight
---

The shell patch with two `ASDShellT3` triangles attached, under nodal loads, shell self-weight and a normal pressure. `ASDShellT3` is the 3-node counterpart of `ShellMITC4`: an ANDeS membrane with MITC3 bending and transverse shear, reported at the three side midpoints.

OpenSees takes no element loads on an `ASDShellT3`, so PySees exports its pressure and self-weight as the equivalent nodal loads, the same tributary-area integral Carapace uses. The comparison adds those loads back to OpenSees' element forces, so element forces are compared too.

The shell resultants are left out here. The OpenSeesPy pinned for this page (3.7.1.2) reports `ASDShellT3` resultants in local axes turned 90° from those of OpenSeesPy 3.8.0.0, although the displacements agree. Carapace's resultants match 3.8.0.0, including with the `-local` and `-reducedIntegration` options; that comparison runs in PySees' test suite.
