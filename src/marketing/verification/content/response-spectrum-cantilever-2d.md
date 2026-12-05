---
title: Response spectrum on a 2D cantilever, mode by mode
description: A six-storey cantilever with storey masses, the peak response of each of its six modes to a spectrum along X.
features: eigen, responseSpectrumAnalysis -scale -mode, Path time series with -time and -useLast
---

A six-storey cantilever column carries a lumped mass at every level. The spectrum is a `Path` time series read as a table, periods as times and spectral accelerations as values, flat past its last period (`-useLast`), scaled by 1.2.

OpenSees reads `responseSpectrumAnalysis`'s `-scale` option but does not apply it. The export therefore writes a copy of the spectrum with `-factor 1.2`, removed afterwards. For each mode OpenSees then runs `eigen`, `modalProperties` and `responseSpectrumAnalysis(ts, 1, '-mode', m)`, which imposes the mode's peak displacement φ·Γ·Sa(T)/ω² and records it as one row. Carapace runs one step per mode in the same way, on the model as built and without loads. Each mode's displacements, reactions and element forces are compared. PySees combines the modes (CQC or SRSS) from these rows; that combination is not compared here.
