---
title: Running natively
description: Run large models with Carapace on your own machine: every core, no browser memory limit, results on your disk.
order: 10
keywords: native run companion pysees-mcp carapace cli cores threads memory large model ground motions detach follow runs folder pairing
---

A browser run is limited to one browser tab: its memory and the browser's storage. **Run natively** sends the model to Carapace running as a program on your own computer, through a small companion program, **pysees-mcp**. You don't need an AI for this: the same program also connects AI agents, but native runs work without one. Nothing is uploaded: the companion only listens on your machine, and results stay in folders on your disk.

Use it for large models, long time histories and suites of ground motions.

## Setting up the companion

### With Claude Desktop

Install the [PySees extension](/docs/getting-started/connect-an-ai#installing). It includes the companion and Carapace, and Claude Desktop runs the companion while it is open. The first time, ask Claude to open PySees Studio and allow the pairing.

### Without AI

Install pysees-mcp and the Carapace program of the Studio's release with one line (`irm https://pysees.app/install-mcp.ps1 | iex` in Windows PowerShell), and run it again to update:

```bash
curl -fsSL https://pysees.app/install-mcp.sh | sh
```

Or download the archive for your computer from the [releases page](https://github.com/jchatkinson/pysees/releases) (the `pysees-mcp-v…` releases: Linux, macOS on Apple silicon, Windows). Start the companion from its folder (`~/.local/share/pysees-mcp`, or `%LOCALAPPDATA%\pysees-mcp` on Windows):

```bash
./pysees-mcp
```

On macOS and Windows the first start needs a confirmation, since the programs are not signed yet: see [Connect an AI](/docs/getting-started/connect-an-ai#installing). From a copy of the source, `node bridge/src/main.ts` (Node.js 24 or later) does the same.

It prints a pairing link. Open it in the browser where PySees runs and allow the pairing. **Native** in the status bar then shows the companion's state; click it for details, or to **Disconnect**. While no companion is connected it is greyed out: click it to reconnect, to see how to start the companion, or to paste a pairing link.

| Option | Effect |
|---|---|
| `--carapace <path>` | The Carapace program (else `PYSEES_CARAPACE`, else `carapace` beside `pysees-mcp` or in the extension, else on the `PATH`); `~` and `%VAR%` are expanded |
| `--root <dir>` | Where run folders go (default `Documents/PySees`) |
| `--max-runs <n>` | How many runs go at once; the rest wait in a queue |

The companion accepts connections only from your own machine and only from the PySees site, and only after pairing. It runs only the Carapace program it was given.

> [!NOTE]
> A native run needs the companion's Carapace to be exactly the Studio's engine. If they differ, the status bar says so and **Run natively** stays off, so the two engines never give different answers for one model.

## Running

**Results › Run natively** compiles the model as a browser run does, then hands it to the companion. Progress, [Show latest step](/docs/analysis/run-progress-options#show-latest-step), cancelling and results work as for a browser run. Threads, precision and steps kept come from [Run options](/docs/analysis/run-progress-options#run-options).

A native run does not depend on the browser tab:

- **Detach** (in the progress details) stops following the run here; it carries on.
- Closing the tab, or the companion, does not stop it either.
- **Results › Runs** lists native runs with their status. **Follow** picks a running one back up, with its convergence history so far.

Each run is a folder under the companion's root (`runs/<id>/`) holding the model input, the project it was made from and the results. The folder button in Results › Runs shows it in your file manager.

See [Results storage](/docs/results/storage) for reopening and deleting runs.

The same companion connects AI agents to the Studio: see [Connect an AI](/docs/getting-started/connect-an-ai).
