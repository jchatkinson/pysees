---
title: ETABS import
description: Import an ETABS model from its .e2k text file: stories, grids, walls, floors, frames, loads, cases and combinations.
order: 5
keywords: etabs e2k csi import building story stories diaphragm rigid semi-rigid pier spandrel wall slab deck one-way tributary mass source response spectrum combinations envelope edb
---

**File › Import** (or **Import** in the New model dialog) reads an ETABS model from its text file. In ETABS, export the model as an **`.e2k`** text file, then choose that file in PySees. The binary `.EDB` file can't be read.

The preview counts what was read and lists everything that was approximated or skipped, with line numbers. **Replace model** (**Import** on an empty model) then loads it as a 3D model in the file's units.

## What comes in

| ETABS | PySees |
|---|---|
| Stories and Cartesian grids | Levels and gridlines |
| Walls, slabs and decks | Areas, meshed when the model runs, with their stiffness modifiers and openings |
| Beams, columns and braces | Elastic beam-columns with modifiers, local axis angles, moment releases, cardinal points and joint offsets |
| Concrete rectangles and circles, steel I, tube and pipe shapes, general sections, AISC library shapes | Section properties |
| Restraints and added point masses | Supports and nodal masses |
| Rigid diaphragms | A rigid diaphragm over every node of the floor's mesh |
| Load patterns with self-weight, uniform area loads, uniform gravity loads on frames, and point loads | Load patterns |
| Seismic and wind user loads on a diaphragm | Story loads at the diaphragm's centre of mass, or at the point given |
| Mass source | Mass source |
| Linear static cases | One static load block per case, with the case's name |
| Modal cases (Eigen and Ritz) | An eigen block |
| Response spectrum cases in one direction with a user spectrum | A response spectrum block, with the case's name |
| Linear Add combinations, and envelopes of them | Load combinations and envelopes |

Wall areas are labelled with their pier name, or their spandrel name if they have no pier. Walls with the same label on a story report [one set of forces](/docs/results/wall-forces), as a pier does in ETABS. Without either, each wall is on its own.

## How floors carry load

- **Two-way floors** keep their area loads as pressure on the slab. A membrane floor on a rigid diaphragm has no slab: each part of it loads the nearest wall or beam.
- **One-way floors** (one-way load distribution in ETABS) send each area load along the span to the nearest wall or beam on either side, as line loads. If part of a floor finds no support along the span, the preview gives the share of load lost.
- **Semi-rigid diaphragms** get no constraint: the floor's own stiffness carries the load.

Select a floor, wall or beam to see its diaphragm and loads under **Assignments**.

## Approximations

- Membrane floors on a rigid diaphragm become "diaphragm and mass only" areas: no shells, and their loads and self-weight go to the walls and beams, along the span or to the nearest one.
- Other membrane floors keep a millionth of their bending and transverse shear stiffness, so the mesh stays stable.
- Members released for torsion at either end keep a millionth of their torsional stiffness.
- Cardinal points and joint offsets of frames count only where ETABS transforms the frame's stiffness for them.
- Decks become a slab of the concrete above the deck plus half the rib depth.
- Curved edges are imported straight.
- Ritz modal cases become eigen analyses.
- Mass stays where it is along the walls' height; ETABS can lump it at the stories.

## Not imported yet

- Code-generated seismic and wind loads. The load pattern comes in without them.
- Code spectra, and spectra read from a file.
- Accidental eccentricity, and spectrum cases loaded in more than one direction.
- P-Delta, nonlinear, staged construction and time-history cases.
- Absolute Add and Range Add combinations.
- Point springs, rigid end zones, edge releases, axial and shear releases, and cylindrical grids.

## Check the model

Some ETABS conventions are still being verified, among them default local axes, cardinal points and the span direction of one-way floors. At the same mesh size PySees' walls are a little stiffer in plane than ETABS', so periods can come out a few percent shorter; a smaller mesh size on the walls closes most of the gap. Compare total weight, base reactions and periods with ETABS before you rely on the results.

A large building can mesh to hundreds of thousands of nodes. For those, use a larger mesh size on the areas or [run natively](/docs/analysis/native-runs).
