---
name: release-mcp
description: Release pysees-mcp (the companion and MCP server in bridge/) or test the production install. Use when asked to cut, tag or publish a pysees-mcp release, or to check that the released installer, pysees.mcpb or production pairing works.
---

# Release pysees-mcp

Channels, versions and local testing are in `.claude/rules/companion.md`. Pushing `main` and the tag publishes to users, so do it only when the
user has asked for the release.

## Release

Bump `bridge/package.json`, push `main`, tag `pysees-mcp-vX.Y.Z`; `.github/workflows/release-mcp.yml` tests the
bridge on each platform, builds the executables (with the Carapace CLI of the bundled wasm's release; the wasm must be a release) and
`pysees.mcpb` (Carapace for every platform inside), and publishes only if every job passes. `pysees.app/download/pysees.mcpb` redirects to
the newest release (`scripts/prerender.mjs` writes `_redirects`; a `public/_redirects` would be overwritten). A Studio-only change needs no
release: released companions (no `channel` field) are read as `release`.

## Test production

After a deploy or a release, install as a user would (`pysees.app/download/pysees.mcpb` in Claude Desktop, or
`curl -fsSL https://pysees.app/install-mcp.sh | sh` / `irm https://pysees.app/install-mcp.ps1 | iex` and `claude mcp add pysees -- <dir>/pysees-mcp mcp`),
open `pysees.app/studio`, pair through **Connect pysees-mcp?**, then `status` (channel `release`, no warnings) and one native run.
`pysees-mcp doctor` (no `--dev`) checks the release side.

## Pitfalls

- The Microsoft Store build of Claude Desktop redirects `AppData` writes by processes it starts (commands run from a Claude session
  included) into `%LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\…`: run installers in the user's own terminal.
- Windows PowerShell 5.1 passes a JSON array down a pipeline as one object (`install-mcp.ps1` reads it through a variable).
- A setting path is expanded (`~`, `%VAR%`, `$VAR`), but reinstalling the extension clears its settings.
