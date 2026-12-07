---
title: Deep Timoshenko cantilever in 2D
description: A deep cantilever of ElasticTimoshenkoBeam elements under a tip load and a uniform load; shear adds to the deflection.
features: ElasticTimoshenkoBeam (2D), beamUniform loads, static load control
---

A 3 m cantilever, 0.4 m wide and 1.2 m deep, built from four `ElasticTimoshenkoBeam` elements (E 30 GPa, G 12.5 GPa, shear area 5/6 of the area). It carries a 200 kN tip load and a 50 kN/m uniform load, applied in five steps.

The section is deep for its span, so the bending-to-shear stiffness ratio φ = 12EI/(L²GAv) is large. Shear deformation adds about a fifth to the tip deflection over the Euler-Bernoulli value. Displacements, reactions and element end forces are compared with OpenSees at every step.
