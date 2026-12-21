---
title: Troubleshooting
description: Common problems and fixes.
order: 2
keywords: faq error problem fix run fails no results eigen modes
---

## A time history is slow or stops on a step that won't converge

Open [Results › Convergence](/docs/results/convergence) for the run (it works on a cancelled or failed run too). The timeline
shows which steps cost the time and why their attempts failed; run again with **Convergence diagnostics: High** (Results › Run
options) to see the nodes and elements behind each failure. Check the [pre-flight warnings](/docs/results/convergence#pre-flight-warnings)
first: massless nodes held only by yielding elements and very stiff penalty springs are the usual causes. Make sure the
earthquake block's [Recover failed steps](/docs/analysis/earthquake#recovering-failed-steps) is on.

## The run stops with an error

Expand the diagnostics under the status bar. Typical causes:

- **A material, pattern or time series Carapace doesn't support.** Use a supported type. See [Supported features](/docs/carapace/supported-features).
- **"requests N modes but the model has mass on only M free DOFs".** Assign [masses](/docs/model/nodes-masses) or request fewer modes.
- **"Model has loads but the analysis sequence has no stages".** Add a static, pushover or earthquake block.
- **A 3D beam has no `vecxz`, or a fiber section has no `-GJ`.** Add it. See [Transformations](/docs/model/transformations).

## Nothing to show after running

Results need the [Whole Model Recorder](/docs/analysis/recorder) before the stages. Editing the model afterwards discards results; run again.

## A joist floor or stud wall warning

- *Joist strips … bear on fewer than two walls or beams and carry no load:* part of the floor reaches only one support. Check that the walls or beams under it reach the floor's level and cross the joists, or turn the joist direction.
- *No hold-down at pier end …* (on the wall card): nothing is under that pier end. Draw the wall below first, or add a support or beam there.

## A project won't open

Opening is strict about `# @pysees` blocks and reports the line. Files without the header are imported as models only. See [Save and open](/docs/files/save-open-projects).

## Part of my imported script is missing

The importer reads the script without running it. Loops, conditionals and procedures are skipped and listed in the import dialog.
