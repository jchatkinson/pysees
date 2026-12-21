---
title: Perform-3D import
description: Import a Perform-3D model from its ECHO files: walls, frames, slabs, hinges, loads and the gravity case.
order: 4
keywords: perform perform-3d p3d csi echo echo.txt echo001 import shear wall fiber wall coupling beam hinge vh1a mh1a sm1a cm1a em1a build outrigger staged hystereticsm
---

**File › Import** (or **Import** in the New model dialog) reads a Perform-3D model from the text echo Perform writes in its model folder. Select **`ECHO.txt`** (the structure) and **`ECHO001.txt`** (the first analysis series, for loads and the gravity case) together. Without `ECHO001.txt` only the structure comes in.

The preview lists what was read and every component that was approximated or skipped, then **Replace model** (**Import** on an empty model) loads it as a 3D model in Perform's units (Perform's H1, H2, V become X, Y, Z).

## What comes in

| Perform-3D | PySees |
|---|---|
| Nodes, restraints, masses | Nodes, supports, nodal masses |
| Slaving constraints | A rigid diaphragm when a node's H1, H2 and RV follow one parent, else equal DOFs |
| Shear walls with fiber sections (`SWIN`, `SWEL`) | [Fiber walls](/docs/model/fiber-walls), one per Perform wall element |
| Elastic columns and beams | Elastic Timoshenko beams, with releases from end connections |
| Coupling beams with a shear hinge (`VH1A`) | Two beam halves with a zero-length shear hinge between them |
| Moment hinges (`MH1A`) | Zero-length rotational hinges at the member ends |
| Slabs (`ESLB`) | Shells |
| Steel and concrete fibers (`SM1A`, `CM1A`), shear and moment hinges | `HystereticSM` on every backbone point (yield, ultimate, strength loss, residual) |
| Elastic fibers (`EM1A`) | Elastic material |
| Nodal load patterns and the gravity case | Load patterns with the case's factors, and a gravity block |
| Elements removed for gravity (`BUILD`) | Staged elements, installed unstressed after gravity by an **Install Staged Elements** block |

The analysis list gets a [Whole Model Recorder](/docs/analysis/recorder), the gravity block, the install block when there are staged elements, and an eigen analysis.

## Approximations

PySees aims at fast runs to iterate on, to be finalised with a Perform-3D run; the backbones match point for point, the cyclic behaviour is approximate:

- **Energy factors** become `HystereticSM`'s pinching, fitted once at import so one cycle at the ultimate point dissipates the same fraction of energy. Perform varies the factor with deformation; the diagnostics give the range.
- **Rigid-plastic hinges** (zero initial stiffness) get an elastic branch 100 times as stiff as the beam next to them.
- **Deformation limits** (Perform's X) are not checked.

## Not imported yet

Ground-motion series and their records, modal damping, and Perform's structure sections. Add the earthquake analyses yourself (see [Earthquake analysis](/docs/analysis/earthquake)). Only the first gravity case becomes a block.

## Running and exporting

Fiber walls and staged elements run in Carapace only. Large Perform models are a good fit for [running natively](/docs/analysis/native-runs). An exported OpenSees script writes walls as `MVLEM_3D` elements with a warning: an approximation to start from, not the same model.
