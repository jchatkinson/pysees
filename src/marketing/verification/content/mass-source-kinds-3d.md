---
title: Mass source kinds in a 3D frame with a shell slab
description: A 3D frame with a shell roof; the mass source drops the members' mass and keeps no vertical mass.
features: Mass source (PySees, kinds of mass, horizontal only), ShellMITC4 mass lumped at the nodes, elasticBeamColumn, eigen
---

A one-storey 3D frame with a two-panel ShellMITC4 roof slab (density 2400) and one roof node with an authored mass of 5000 in every direction. The beams and columns carry `-mass 400` per length. The mass source keeps the nodal and shell mass, leaves the members' mass out and keeps no vertical mass.

So the slab's mass is lumped at its nodes in X and Y only, by tributary area, and the roof node's vertical mass is dropped. Carapace gets the shell section with a mass density of 0 plus those nodal masses. The exported script writes the section with `rho` 0 and the same `mass` commands. Both solve the same eigenproblem, so the tolerance is the usual one rather than the looser one the plain shell modal case needs for OpenSees' consistent shell mass. Four frequencies and full mode shapes are compared.
