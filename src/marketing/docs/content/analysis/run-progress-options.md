---
title: Run progress and options
description: Follow a long run, look at results while it goes, and choose precision and how many steps are kept.
order: 9
keywords: progress time remaining steps per second convergence iterations cutback cancel notification run options precision f32 f64 record every steps kept size estimate storage threads recovery diagnostics high normal
---

## Progress

While an analysis runs, the status bar shows a progress bar, the percentage and the time left. The browser tab's title shows the percentage too, and PySees can send a notification when a long run finishes while you are in another tab (allow notifications when the browser asks).

Click the progress bar for the details:

- **Steps** done out of the run's planned steps, the time elapsed and left, and the speed in steps per second (smoothed over about 30 s).
- **Results** written so far.
- **Stages**: one bar per stage (modal, static, transient), with its steps.
- **Last step**: its iterations, and the time or load factor it reached.
- **Recovery** (earthquake blocks that [recover failed steps](/docs/analysis/earthquake#recovering-failed-steps)):
  - while a step is being recovered: the step, the attempt and its algorithm, the piece size (such as dt/8), the share of the step already done and the time spent on it. The progress bar keeps moving through a long step, and the time left pauses rather than growing;
  - the piece size being carried from step to step, and since when;
  - how many steps needed recovery, and the last failure: its step, why it failed (diverging, oscillating, stalling, slow or singular, with a one-line hint) and how small the pieces got;
  - the costliest step so far.
- **Iterations per step**: a chart of the mean and largest iteration count over the run, with cutbacks marked and recovered steps as dots coloured by why they failed. A run that keeps cutting back has a convergence problem worth fixing before it ends (see [Convergence settings](/docs/analysis/convergence) and [Results › Convergence](/docs/results/convergence)).

Pre-flight warnings about the model (see [Results › Convergence](/docs/results/convergence#pre-flight-warnings)) appear among the run's diagnostics shortly after it starts, each with **Select**.

The **×** next to the bar cancels the run, within one attempt even in the middle of a long recovering step. The steps it finished are kept and can be shown.

### After the run

The status bar keeps the last run: how it ended, how long it took and how many warnings it had. Click it for the same details and the run's diagnostics, each with **Select** where it names nodes or elements. It stays while you edit the model, so you can work through the warnings, until the next run, **Results › Clear** or a new project. The bottom of the **Analysis** panel shows the same.

### Show latest step

**Show latest step** in the details draws the newest step the run has written, with all the usual result views, while the run carries on. Press it again to move to a newer step. When the run finishes, PySees shows it at its last step.

## Run options

**Results › Options** sets how runs are made. The options are saved with the project.

| Option | Effect |
|---|---|
| **Precision** | `f32` (default) stores results in single precision, half the size of `f64`. Time, extremes and case changes are kept in full precision either way |
| **Keep every n-th step** | Keeps only every n-th step of time-history stages, plus each stage's first and last step. Other stages keep every step. [Extremes](/docs/results/extrema) and envelopes still see every step, so peaks are not missed; only playback and plots are coarser |
| **Convergence diagnostics** | **Normal** (default) records why failed attempts failed and what recovery cost, at no measurable cost. **High** also names the nodes and elements behind each failure and records each element's nonlinearity at every step; runs take about 10% longer. See [Results › Convergence](/docs/results/convergence) |
| **Threads** | The number of threads a [native run](/docs/analysis/native-runs) uses; 0 uses every core |
| **Label** | A name for a native run, shown in Results › Runs |

The dialog estimates how big the results will be and compares it with the free browser storage and, when the companion is paired, with the free space on its disk. It doesn't check the model for errors: starting the run does, and lists them. A run that will not fit is marked; keep fewer steps or run it natively.

**Run in the browser** and **Run natively** start a run from the dialog.
