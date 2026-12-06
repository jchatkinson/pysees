---
title: Mass from loads in a 3D frame
description: The 3D frame with its masses removed; the mass source takes the beams' dead load as horizontal mass only.
features: Mass source (PySees, horizontal only), elasticBeamColumn, beamUniform loads in local z, eigen
---

The 3D frame from the modal cases, with its nodal masses removed. A mass source takes the dead-load pattern, a uniform load along each beam's local z. It turns the vertical component of that load into mass in X and Y only, so no vertical modes appear.

Carapace and OpenSees (from the exported `mass` commands) solve the same eigenproblem. Six frequencies and full mode shapes are compared.
