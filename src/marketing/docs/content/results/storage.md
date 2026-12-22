---
title: Results storage
description: Where results live, how runs are kept, reopened and deleted, and what happens when storage is full.
order: 11
keywords: storage opfs results store runs reopen delete invalidate stale results quota full disk native folder
---

Results are written as the analysis runs into a **results store**: a folder of files laid out so that one step, one quantity's whole history, or a stage's extremes can be read without scanning the run. Views read only what they show, so a run of hundreds of megabytes still plays and plots quickly.

- **Browser runs** are stored in the browser's private storage for the site (not in your Downloads). The newest 5 are kept.
- **[Native runs](/docs/analysis/native-runs)** are stored in run folders on your disk, kept until you delete them.

Results are not part of the model or the saved project.

## Results › Runs

Lists browser and native runs: when they started, where they ran, their status (running, complete, failed, cancelled, interrupted) and size.

| Action | Effect |
|---|---|
| **Show** | Shows the run. Only for runs of the model as it is now |
| **Open project** | Opens the project the run was made from, then shows the run. Use it for a run of an earlier version of the model |
| **Follow** | Follows a native run that is still going |
| Folder | Shows a native run's folder |
| Delete | Deletes the run |

**Open results folder…** reads a results folder made by Carapace's command line (`carapace run --store`) in place, for this session.

## When results are discarded

**Editing the model or the analysis list clears the results shown**, because they would no longer match. The stored run stays in Results › Runs and can be reopened with its project.

## When storage is full

If the browser's storage fills up during a run, the run stops with a message saying so. Delete old runs, keep fewer steps in [Run options](/docs/analysis/run-progress-options#run-options), or [run natively](/docs/analysis/native-runs). Run options estimate the size before you start.
