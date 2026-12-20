---
title: Modal analysis: shell plate
description: Frequencies of a cantilevered slab: a known difference from lumped versus consistent shell mass.
features: eigen, ShellMITC4 mass, known difference
---

The plate template (6 × 3 m, 200 mm, clamped on one edge) with its slab density. Its first three modes, all out-of-plane bending, are compared.

Carapace lumps a shell's mass at its nodes; OpenSees' `ShellMITC4` forms a consistent mass matrix. Both are standard choices, and they converge as the mesh is refined. On this coarse mesh the frequencies differ by up to 10%. The stiffness is identical: the static plate cases agree to 1e-6.

The two mass formulations also order the next modes differently. In Carapace the fourth mode is a bending mode at 261 Hz, just below the first in-plane mode at 264 Hz. In OpenSees that bending mode rises to 307 Hz, above the in-plane mode at 269 Hz. So the fourth modes are different modes, and they are not compared.
