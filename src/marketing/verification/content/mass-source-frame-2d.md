---
title: Mass from loads in a 2D frame
description: A three-storey, two-bay frame with no masses of its own; the mass source turns its dead load and a quarter of its live load into nodal mass.
features: Mass source (PySees), elasticBeamColumn, beamUniform loads, eigen
---

The frame has no `mass` commands and no element mass. A mass source takes its two gravity patterns, the dead load × 1 and the live load × 0.25. It turns each beam's uniform load into mass, w·L/(2g) at each end, in every translation.

PySees adds these masses to the analysis model each time it compiles. The exported script writes them as `mass` commands. Carapace and OpenSees then solve the same eigenproblem. The four frequencies and full mode shapes are compared.
