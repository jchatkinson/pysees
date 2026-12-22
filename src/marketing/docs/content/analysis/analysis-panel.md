---
title: Analysis panel
description: Author, order and run the analysis sequence.
order: 1
keywords: run cancel status diagnostics reorder disable insert ops preview
---

The **Analysis** tab of the left panel is an ordered list of analysis commands. They run top to bottom, one stage after another.

![The Analysis tab listing blocks, with the run status and diagnostics at the bottom](/docs/analysis-panel.png)

## Adding commands

Use the add box in the Command panel while the Analysis tab is active. It offers analysis **blocks** (Whole Model Recorder, Static, Pushover, Earthquake, Eigen, Reset, Wipe) and raw OpenSees analysis commands. New commands go at the insertion point: click an insert zone between rows to move it, otherwise they are added at the end.

## Working with the list

- **Drag** rows to reorder them.
- **Disable** a command with its toggle; it behaves as if removed, and load patterns only it uses are not applied, but it stays in the list and the saved project. **Enable all** and **Disable all** at the top of the panel do it for every command.
- **Expand** a row to see the OpenSees `ops.` calls it generates.
- Rows are grouped by category and collapsible.

## Running

Press **Run** to solve in the browser with Carapace; it becomes **Cancel** while running. The status bar shows Compiling, then the run's progress and time left, then Done, Cancelled or Error; see [Run progress and options](/docs/analysis/run-progress-options). Large models can [run natively](/docs/analysis/native-runs) on your own machine instead. Expand the diagnostics to see warnings and errors, each tied to a command. Any error stops the run before it starts. See [Supported features](/docs/carapace/supported-features).

> [!NOTE]
> Raw `ops` commands and the Wipe block are included in exported scripts but not in Carapace runs.
