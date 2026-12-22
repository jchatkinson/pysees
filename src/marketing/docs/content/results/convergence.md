---
title: Convergence report
description: Why steps failed to converge, where in the model, what recovery did and what it cost.
order: 12
keywords: convergence diagnostics verdict diverging oscillating stalling slow singular recovery failed attempt hot nodes blame nonlinearity yield hardening flat softening pre-flight warnings massless penalty spring
---

**Results › Convergence** (in the right panel's Results tab) reads the run's results to show how its steps converged. It
works for browser and [native](/docs/analysis/native-runs) runs, including a run that was cancelled or failed.

## Totals

For each static or time-history stage: how many steps needed [recovery](/docs/analysis/earthquake#recovering-failed-steps),
the failed attempts, the smallest piece size reached and the share of the stage's time spent in failed attempts. The counts by
verdict say what kind of trouble it was. The table by algorithm shows each algorithm's attempts, how often it converged, and the
seconds it spent on attempts that converged and on attempts that failed, so you can see which fallback earns its keep.

## Timeline

One bar per step: its height is the step's run time, its colour the verdict on its last failed attempt (grey when it
converged at once). An amber band under the bars marks steps run in pieces; the darker it is, the smaller the pieces. Drag across
the chart to zoom in and double-click to zoom out. Click a step to see its detail and show that step in the viewport.

## Verdicts

| Verdict | What the corrections do | Usually |
|---|---|---|
| **Diverging** | Grow, or become infinite | A step too large; a mechanism or missing mass |
| **Oscillating** | Go up and down | A material flipping between loading and unloading; a line search or another algorithm helps |
| **Stalling** | Stay about the same size | A stale tangent; Newton instead of ModifiedNewton |
| **Slow** | Fall steadily but run out of iterations | More iterations |
| **Singular** | The stiffness can't be solved | A mechanism, released or massless DOFs |

Verdicts describe the failed attempts; they don't change how the analysis runs.

## Step detail

Each failed attempt of the step, with its algorithm, piece size, iterations, run time and verdict, and a small chart of the
correction (solid) and residual (dashed) at each iteration on a log scale. Dots mark iterations that formed a new tangent.

## High diagnostics

With **Convergence diagnostics: High** in [Results › Options](/docs/analysis/run-progress-options#run-options), runs take about
10% longer and the report adds:

- **Hot nodes**: the node DOFs that moved most in each failed attempt, with **Select**.
- **Blamed elements**: the nonlinear elements most likely behind a failure, ranked by how often they flipped between elastic and
  yielded within the attempt, then by how many hot DOFs they touch, with **Select**.
- **Time split**: assembly, factorization, solve and commit for each failed attempt.
- **Nonlinearity**: the step where elements first yielded and the steps where most changed state, each linked to its step.
- **Most nonlinear at this step**: the elements furthest from their initial stiffness at the step shown in the viewport (as
  current stiffness over initial stiffness), with the count of elements that are elastic, hardening, on a flat branch or softening.
  **In viewport** colours the deformed members by state; the colours are set in View › Appearance.

Zero-length springs, trusses and fiber beam-columns report their state; elastic elements don't.

## Pre-flight warnings

Before the run starts, Carapace checks the model for things that often stop nonlinear analyses from converging:

- **Massless nodes held only by nonlinear elements** (with a time history): once those elements yield, nothing holds the node.
- **Massless node pairs joined only by springs** (with a time history).
- **Penalty springs** more than 10,000 times stiffer than everything else at their DOF: they make the stiffness ill-conditioned.
- **Materials with a flat post-yield branch** (elastic-perfectly-plastic, Steel01 with b = 0, Hysteretic with equal moments):
  a flat branch gives no stiffness once reached; a small hardening ratio helps.
- **Staged nodes with mass**: mass on nodes that only elements staged in later reach.

The warnings appear in the run's diagnostics and at the top of the report, each with **Select** for the nodes and elements it names.
They are advice: the run goes ahead.
