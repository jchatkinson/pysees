---
title: Run progress and options
description: Follow a long run, look at results while it goes, and choose precision and how many steps are kept.
order: 9
keywords: progress time remaining steps per second convergence iterations cutback cancel notification run options precision f32 f64 record every steps kept size estimate storage threads
---

## Progress

While an analysis runs, the status bar shows a progress bar, the percentage and the time left. The browser tab's title shows the percentage too, and PySees can send a notification when a long run finishes while you are in another tab (allow notifications when the browser asks).

Click the progress bar for the details:

- **Steps** done out of the run's planned steps, the time elapsed and left, and the speed in steps per second (smoothed over about 30 s).
- **Results** written so far.
- **Stages**: one bar per stage (modal, static, transient), with its steps.
- **Last step**: its iterations, and the time or load factor it reached.
- **Iterations per step**: a chart of the mean and largest iteration count over the run, with cutbacks marked. A run that keeps cutting back has a convergence problem worth fixing before it ends (see [Convergence settings](/docs/analysis/convergence)).

The **×** next to the bar cancels the run. The steps it finished are kept and can be shown.

### Show latest step

**Show latest step** in the details draws the newest step the run has written, with all the usual result views, while the run carries on. Press it again to move to a newer step. When the run finishes, PySees shows it at its last step.

## Run options

**Results › Options** sets how runs are made. The options are saved with the project.

| Option | Effect |
|---|---|
| **Precision** | `f32` (default) stores results in single precision, half the size of `f64`. Time, extremes and case changes are kept in full precision either way |
| **Keep every n-th step** | Keeps only every n-th step of time-history stages, plus each stage's first and last step. Other stages keep every step. [Extremes](/docs/results/extrema) and envelopes still see every step, so peaks are not missed; only playback and plots are coarser |
| **Native threads** | The number of threads a [native run](/docs/analysis/native-runs) uses; 0 uses every core |
| **Label** | A name for a native run, shown in Results › Runs |

The dialog estimates how big the results will be and compares it with the free browser storage and, when the companion is paired, with the free space on its disk. A browser run that will not fit is marked; keep fewer steps or run it natively.

**Run in the browser** and **Run natively** start a run from the dialog.
