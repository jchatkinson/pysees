# pysees-mcp: release and dev channels, fewer prompts, visible versions

Status: implemented and on `main` (2026-12-20); pysees-mcp 0.1.2 released (Carapace inside `pysees.mcpb`, `%VAR%`/`~` in setting paths,
the update notice, `pysees.app/download/pysees.mcpb`, one-line installers). How to connect and test: `.claude/rules/companion.md`;
releasing: the `release-mcp` skill. Written after the pysees-mcp 0.1.0 test and the 0.1.1 retest.

Differences from the plan below:
- No stale-tab warning: the dev server's build is fixed when it starts and hot updates reach the tab anyway; channels removed the cause
  seen in testing (a release tab or companion answering a dev MCP). `status` reports the builds so a mismatch is visible.
- The Carapace check at release already exists: `release-mcp.yml` packages the Carapace CLI of the wasm's release, nothing else.
- The compatibility window (accept the previous `PROTOCOL_VERSION`) is a rule for the first bump; there is only version 1.
- Restore lives under Agent in the status bar (with a status-line message after it runs), not as a button in the status line.

## What went wrong in testing

1. **Dev and release competed.**
   - Both companions take the first free port from 47610. The Windows release companion (Claude Desktop extension) held 47610 and the
     WSL dev one took the next; the browser's `localhost:47610` reached whichever answered.
   - `findCompanion` (`bridge/src/main.ts`) relays through any companion with the same `name` and `PROTOCOL_VERSION`, so a dev MCP
     process could drive the tab through a release companion, or the reverse.
   - Both use the same config dir (`token.json`) on one OS.
   - `--dev` allows the release origin as well as `localhost:5173`.
2. **Stale code was invisible.** The tab ran old tool code and nothing in a reply said so.
3. **Too many prompts.**
   - Claude's own permission prompt (the client's; set by its permission rules).
   - "Allow the local companion?" when a pairing link opens (`components/Companion.tsx`, saved per origin in localStorage).
   - "Allow <client>?" on a client's first call (`storeHost.handleAgentCall`, kept until the tab closes).
   - In-tab confirmations from tools: replacing the open model (`build.ts` `new_model` / `apply_template` / `import_script`), a long or
     time-history run (`analysis.ts`), importing a script with unreadable lines. Claude's "allow all" cannot reach these: they run in
     the tab.
4. **Setup was manual.** Under Windows Claude the server must be spawned through `wsl.exe` with an absolute Node path; `node` is not on
   PATH outside an nvm shell.

## 1. Two channels that never meet

A **channel** is `release` or `dev`. Everything that can collide gets one value per channel.

| | release | dev |
|---|---|---|
| Ports | 47610–47619 | 47620–47629 |
| Config dir (token, state) | `pysees-mcp` | `pysees-mcp-dev` |
| Studio origin allowed | `https://pysees.app` (+ `--origin`) | `http://localhost:5173` and `:5174` (a second dev server) |
| MCP `serverInfo.name` | `pysees` | `pysees-dev` |
| Runs root default | `~/Documents/PySees` | `~/Documents/PySees-dev` |
| Carapace | a release | a release or a dev build |

- `--dev` selects the dev channel (`protocol.ts`: `channelPorts(channel)`).
- `/whoami` and `CompanionInfo` gain `channel` and `build` (release version, or the bridge's git commit plus `-dirty`).
- `findCompanion` relays only to a companion on its own channel with the same `build`; otherwise it starts its own on the next free
  port of that channel. A dev MCP never drives a release tab, and a new dev build never relays through an old one.
- The tab pairs only with its own channel: a `localhost:5173`/`5174` tab refuses a pairing link to a release port and the reverse, with a message
  saying which companion it expected.
- Result: the Claude Desktop extension can stay enabled while dev-testing in Claude Code.

## 2. Versions you can see

- Vite defines `__STUDIO_BUILD__` (release tag on deploy; `git describe --dirty` in dev; updated on reload).
- The tab already sends `studioVersion` in `hello`; send `__STUDIO_BUILD__` there and in `agentTools`.
- The `status` tool returns `versions: { channel, studio, companion, mcp, carapaceWasm, carapaceNative }` and a `warnings` entry when:
  - the MCP process and the companion differ (shouldn't happen after §1, but say so if it does);
  - the tab's build is older than the dev server's (a tab that missed a reload);
  - native Carapace differs from the wasm (`engineMismatch` already knows this).
- The Agent panel in the status bar shows the same line.
- The guide's first topic tells agents to call `status` first, so stale code shows at the first call.

**Live tool updates in dev.** The bridge already sends `notifications/tools/list_changed` when the tab sends new tools, but the tab sends
them only on connect. Add an `import.meta.hot` hook in `lib/companion/client.ts` that re-sends `agentTools` after a hot update to
`lib/llm/**`. A client that honours `list_changed` then sees new or changed tools without reconnecting. A change to `bridge/` still
needs the MCP server restarted (in Claude Code, `/mcp` → reconnect).

## 3. Prompts

### Dev channel: none

Guarded by `import.meta.env.DEV`, so none of this exists in a production build.

- **Auto-pairing.** The dev companion writes `{ port, token }` to its config dir. A small Vite plugin (serve only) exposes it at
  `/__pysees/dev-pair`; the dev tab fetches it at load and pairs with no link and no dialog. Any local process could already read the
  token file, and the dev server listens on localhost, so this adds no access.
- **Client consent** is granted automatically on the dev channel.
- **Tool confirmations** (`h.confirm`) answer yes on the dev channel. Each is logged in the Agent activity log ("auto-allowed: replace the
  open model") so you can still see what happened.

### Release channel: one decision, remembered

- **One dialog instead of two.** Opening a pairing link asks once: "Let pysees-mcp on this computer run analyses and let AI clients work
  on this project?" with **Remember on this browser** (default on). Yes pairs the companion and allows clients. Per-client consent stays
  available as an option ("Ask for each new client") for people who want it.
- **Allowed clients persist** with the pairing in localStorage and are listed in the Agent panel with a Revoke button. Pause stays.
- **Tool confirmations move to the client.** The tools already carry MCP `readOnlyHint` / `destructiveHint` (`types.ts`). The client's
  permission settings (Claude's "allow all", "ask", per-tool rules) are the one place you decide. The tab then confirms nothing by default:
  - replacing the open model, once the restore below is in place;
  - a long run can be cancelled (`cancel`, or the run's Cancel in the status bar).
- An Agent panel setting, **Ask me in the Studio before: replacing the open model / long runs** (default off), brings the in-tab
  confirmations back for anyone who wants a second gate.

**Restoring a replaced project (needed before the replace prompt goes).** Today `storeHost` stashes the project a `new_model`,
`apply_template` or `import_script` replaced (the last 3, `replaced`), and only the agent's `undo` tool brings it back, by reopening it
with `project.open`. Gaps to close:

- **The user can't restore it.** A replace op resets the Studio's undo stack, so Ctrl+Z does nothing. Add a "Restore the replaced project"
  action (status-line message after an agent replace, and in the Agent panel) that runs the same restore.
- **It is lost on reload.** The stash is in memory. Keep it in IndexedDB (the store PDFs use), per tab session, cleared after a day.
- **Only the project comes back, not its undo history.** Acceptable; say so in the message.
- **A project with only grids, levels or underlays isn't stashed** (the check is nodes or elements). Stash any non-empty project.
- **No test.** Add one that replaces a project on the store host, undoes past the start, and compares `captureProject` before and after
  (model, analysis, layout, combos, section cuts, saved plots).

Claude's own first-use prompt stays the client's business; the README says how to allow the PySees tools there.

## 4. Setup in one command

- `npm run mcp:dev`: runs `bridge/src/main.ts mcp --dev` with Carapace found in order: `--carapace`, `$PYSEES_CARAPACE`,
  `../carapace/target/release/carapace`, the installed release companion's copy.
- `npm run mcp:register`: registers `pysees-dev` with Claude Code at local scope for this repo. It notices a Windows `claude` from WSL
  (`claude` resolves under `/mnt/c`, or `claude --version` reports win32) and writes the `wsl.exe -d <distro> -- <absolute node>
  <repo>/bridge/src/main.ts mcp --dev …` line; on Linux/macOS, the plain Node line. Node's path is `process.execPath` at registration
  time, so nvm isn't needed when the server starts. It prints the command it ran and `claude mcp get pysees-dev`.
- `node bridge/src/main.ts doctor [--dev]`: Node version; Carapace found, release/commit, matches the wasm; which companions answer on
  each channel's ports (version, build, channel); token file present; the Studio origin expected. One line each, with the fix.
- `AGENTS.md` gets a short "Testing the MCP locally" section: `npm run mcp:register` once, dev server running, open
  `localhost:5173/studio` (or `:5174`), start a Claude Code session.

## 5. Versioning rules going forward

- **Tools ship with the Studio.** The tab defines the tools, so a tool change is a Studio deploy, not a pysees-mcp release.
  `bridge/src/tools.json` stays a test snapshot.
- **pysees-mcp releases** only when the bridge changes: protocol, file handling (`withFiles`), runner, packaging. Semver: a
  `PROTOCOL_VERSION` bump is a minor version before 1.0 and a major one after.
- **Compatibility window.** The companion accepts the current `PROTOCOL_VERSION` and the one before it, so a Studio deploy that bumps the
  protocol doesn't break people until they update. The tab names the companion version it needs ("Update pysees-mcp to 0.2 for native
  runs"), and `status` carries the same warning.
- **Carapace.** The native binary must match the wasm (already enforced). A check in `release-mcp.yml` refuses to package pysees-mcp
  whose bundled Carapace differs from `src/app/carapace/wasm/build-info.json` on `main`.
- **One version string everywhere**: `status`, the Agent panel, `doctor` and the companion's startup line all print the same
  `channel/studio/companion/carapace` line.

## Order of work

1. Channels: ports, config dir, origins, `whoami` fields, `findCompanion` rule, tab refusal. Bridge tests with two fake companions on
   different channels and builds.
2. Versions in `hello`, `status` and the Agent panel; HMR re-send of `agentTools`.
3. Dev auto-pairing, auto consent and auto confirm (all behind `import.meta.env.DEV` + dev channel).
4. Release: restore a replaced project (user action, IndexedDB, test), then one pairing dialog, persisted clients with Revoke,
   confirmations off by default with the opt-in setting.
5. `mcp:dev`, `mcp:register`, `doctor`, `AGENTS.md` section.
6. Release pysees-mcp 0.2.0 (the channel split changes ports, so it ships with the Studio deploy that knows about channels).

## Decided

- Release builds stop asking before replacing the model once the restore above works and is tested (2026-12-20).
- Dev origins: `localhost:5173` and `:5174`.

## Open questions

- Release runs root: keep `~/Documents/PySees`, and is `~/Documents/PySees-dev` the right dev default?
