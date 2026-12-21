---
title: Connect an AI
description: Let Claude or another AI agent build, run and check models in your PySees tab through the pysees-mcp companion.
order: 5
keywords: ai agent claude mcp model context protocol pysees-mcp claude desktop claude code mcpb assistant tools screenshot automation
---

PySees speaks the **Model Context Protocol** (MCP), so an AI agent such as Claude can work on the model open in your browser. It can build and edit the model, set up and run analyses, read the results and look at the viewport. You watch it happen in the tab, and every change it makes can be undone.

The agent connects through **pysees-mcp**, the same companion program that does [native runs](/docs/analysis/native-runs). Nothing is uploaded to PySees: the agent's client talks to pysees-mcp on your computer, and pysees-mcp talks to your tab.

## Installing

### Claude Desktop

**[Download pysees.mcpb](https://pysees.app/download/pysees.mcpb)**, then open the file: Claude Desktop asks to install the PySees extension. That's all: it includes Carapace for native runs, so there is nothing to set. To update, do the same again with the newest file (while pysees-mcp is paired, the Studio checks GitHub's list of releases once a day and tells you when there is one).

If opening the file does nothing, use **Settings › Extensions › Advanced settings › Install Extension…** in Claude Desktop and pick it there.

### Claude Code and other clients

One line in a terminal installs pysees-mcp with the Carapace it runs, and updates them later. It downloads the newest release, checks it against the release's checksums and puts both in one folder (`~/.local/share/pysees-mcp`, or `%LOCALAPPDATA%\pysees-mcp` on Windows):

```bash
curl -fsSL https://pysees.app/install-mcp.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://pysees.app/install-mcp.ps1 | iex
```

Run it again whenever a new version comes out; it says so when you already have the newest. Or download the archive for your computer from the [releases page](https://github.com/jchatkinson/pysees/releases) (the `pysees-mcp-v…` releases); keep `pysees-mcp` and `carapace` in the same folder.

Then register `pysees-mcp mcp` with your client, once (updates need nothing more). In Claude Code:

```bash
claude mcp add pysees -- /path/to/pysees-mcp mcp
```

Clients configured with a JSON file (Claude Desktop without the extension, and most others) take:

```json
{ "mcpServers": { "pysees": { "command": "/path/to/pysees-mcp", "args": ["mcp"] } } }
```

> [!NOTE]
> The programs are not signed by Apple or Microsoft yet. On macOS, the first time, right-click `pysees-mcp` in Finder and choose **Open** (or run `xattr -d com.apple.quarantine pysees-mcp carapace` in its folder). On Windows, SmartScreen may ask: choose **More info › Run anyway**.

## Pairing the tab

If pysees-mcp is already running as the companion, the agent goes through it. Otherwise the MCP server starts one itself. Either way, the tab has to be paired once: open the pairing link the companion prints, or ask the agent to call `open_studio`, which opens it in your browser. The tab asks once, **Connect pysees-mcp?**: allowing it pairs the tab and lets the AI clients that connect through it work on your projects. Tick **Ask me before each new AI client** to be asked for each one instead. A paired tab reconnects on its own after that, and remembers your choice.

**Agent** and **Native** are always in the status bar, greyed out while not connected. Click either one for **Reconnect** (or **Try now** when pysees-mcp isn't answering), how to start pysees-mcp, and a box to paste its pairing link into. **Disconnect**, under Native, stops both until you reconnect. The pairing is kept, so no new link is needed, unless you choose **Forget this pairing**.

## Working with an agent

Whether the agent may use a tool at all is up to your AI client's own permission settings (in Claude, "Always allow" or per-tool rules). The tab doesn't ask again before an agent replaces the open model or starts a long run: **Restore** (below) brings a replaced project back, and a run can be cancelled. To be asked anyway, tick **Ask me before an agent replaces the open model or starts a long run** under **Agent**.

- **Agent** in the status bar shows who is connected and what is running. Click it for the activity log: each call, its arguments, how long it took and what came back.
- **Pause** stops the agent's calls until you resume. The agent is told it was paused.
- **Revoke** next to a client stops it working on your projects in this browser; **Allow** lets it again.
- **Restore** appears when an agent's new model, template or import replaced your project: it reopens the project as it was (its undo history isn't kept). It keeps the last three, across a reload of the tab. The agent can do the same with `undo`.
- **Undo** works as always. An agent's changes made close together (within 20 seconds, with nothing of yours in between) are one undo step, labelled **Agent: …** with the tools used.

## What an agent can do

| Area | Tools |
|---|---|
| The project | `status`, `guide`, `describe_model`, `list`, `get`, `find`, `commands`, `undo` |
| Building | `new_model`, `apply_template`, `import_script`, `define` (OpenSeesPy commands), `set_layout`, `draw_members`, `draw_areas`, `assign`, `loads`, `edit`, `delete`, `mass_source` |
| Wood frame | `draw_walls`, `edit_wall` (openings), `draw_floors`, `floor_load` |
| Analysis | `analysis`, `analysis_blocks`, `set_analysis`, `analysis_edit`, `ground_motion`, `check`, `run`, `run_status`, `cancel` |
| Results | `results_summary`, `displacements`, `reactions`, `member_forces`, `modes`, `history`, `section_cuts`, `combos` |
| Output | `screenshot`, `show`, `export_script`, `report` |

Numbers are in the model's units unless the agent writes the unit (`"12 ft"`, `"25 MPa"`). Objects are picked by id or by a selector: a type, a frame property, a story, a box, the supports, or what you have selected.

`screenshot` draws the model as your viewport does: 3D, a plan or an elevation, with a result if asked (deformed shape, force diagrams, contours, a mode). Your view is put back afterwards. `ground_motion` reads a record file on your computer (PEER `.AT2`, time and value columns, or values), and `report` and `export_script` can write their output to a file there. The tab itself never reads or writes your files.

## Limits

- One tab takes agent calls: the one paired most recently.
- The agent sees what the tools return, not your screen.
- Results tools read the run shown in the tab. Editing the model clears them, as it does for you, so the agent runs again.
