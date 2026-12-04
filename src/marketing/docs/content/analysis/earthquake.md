---
title: Earthquake analysis
description: Transient analysis under ground motion, with Rayleigh damping.
order: 5
keywords: earthquake transient ground motion newmark damping rayleigh time history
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
