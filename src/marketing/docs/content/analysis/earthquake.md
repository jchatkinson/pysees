---
title: Earthquake analysis
description: Transient analysis under ground motion, with Rayleigh damping.
order: 5
keywords: earthquake transient ground motion newmark damping rayleigh time history recovery failed step halving fallback
---

**Run Earthquake Analysis** is a Newmark transient analysis (average acceleration, γ = 0.5, β = 0.25) under UniformExcitation patterns. Results are **relative to the moving ground**.

## Workflow

1. Import a record into a Path [time series](/docs/model/ground-motion-input).
2. Add a UniformExcitation [load pattern](/docs/model/load-patterns) that uses it, with a direction.
3. Assign [masses](/docs/model/nodes-masses).
4. Add the [recorder](/docs/analysis/recorder) with velocity and acceleration enabled if you want those results.
5. Add the earthquake block and run.

## Options

| Option | Default | Meaning |
|---|---|---|
| Patterns | — | The ground-motion patterns |
| dt | 0.01 | Time step |
| Steps | 1000 | Number of steps |
| Damping | — | See below |
| Convergence | — | See [Convergence settings](/docs/analysis/convergence) |
| Recover failed steps | Yes | See below |
| Max halvings | 8 | The smallest piece is dt / 2<sup>n</sup> (at most 20) |
| Max failed attempts per step | 60 | A step that fails this many attempts stops the analysis |

## Recovering failed steps

With **Recover failed steps** on, a step that fails to converge doesn't stop the analysis. PySees:

1. Retries the step at the same dt with Newton, Krylov–Newton and Newton with a line search, skipping the block's own algorithm.
2. If all of those fail, takes the step in pieces. A piece that fails is halved, down to dt / 2<sup>Max halvings</sup>, and the
   algorithms above are tried again at each size. After two pieces in a row converge, the piece size doubles.
3. Keeps the piece size that worked for the following steps, which grow back to whole steps once pieces keep converging.
   A hard stretch of a record is not re-solved from dt at every step.

The test and tolerance stay the block's own, so "converged" means the same thing for every step. **Max failed attempts per
step** stops a step that cannot be saved, so it fails in minutes rather than hours.

The progress card shows a step being recovered as it happens, and [Results › Convergence](/docs/results/convergence) shows
afterwards which steps needed it, why, and what it cost. The exported OpenSees script contains the same recovery loop.

> [!TIP]
> Recovery cannot help a local mechanism among massless nodes (for example a joint whose hinges have all gone flat): smaller
> steps don't add stiffness where there is no mass. The [pre-flight warnings](/docs/results/convergence#pre-flight-warnings)
> point at such places before the run.

## Rayleigh damping

| Mode | Inputs |
|---|---|
| Modal periods | Two named modes (such as T1 and T3) and a damping percentage |
| Anchor periods | Two periods and a damping percentage |
| Coefficients | `alphaM`, `betaK` and `betaKcomm`, with C = αM·M + βK·K<sub>current</sub> + βKcomm·K<sub>committed</sub> |

The form shows the solved periods, or an error if they cannot be found. Modal damping needs mass and enough modes.

With modal or anchor periods, **Stiffness-proportional term** picks the stiffness the βK term multiplies.
**Committed** (the default, OpenSees `betaKcomm`) uses the tangent at the start of each step. **Current**
(`betaK`) uses the trial tangent, which jumps when a fiber cracks, yields or unloads; in nonlinear models
that can stop Newton from converging. For a linear model the two give the same result. Initial-stiffness
damping (`betaKinit`) is not supported.

> [!WARNING]
> Displacement and velocity time series, initial velocities and loads inside the pattern are not supported in Carapace earthquake stages. The acceleration series must be present.
