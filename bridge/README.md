# pysees-mcp (the companion)

Runs PySees models natively with Carapace for the PySees Studio tab (all cores, no browser memory limit, results in folders on your disk),
and connects AI agents to the tab over MCP. Plans: `docs/native-run-and-bridge-plan.md` §5, `docs/llm-integration-plan.md`.
Users download it from the `pysees-mcp-v*` GitHub releases (one executable per platform with Carapace beside it, and `pysees.mcpb` for Claude
Desktop); user docs: `src/marketing/docs/content/getting-started/connect-an-ai.md`.

Channels (`docs/mcp-channels-plan.md`): a released pysees-mcp pairs with pysees.app on ports 47610–47619; `--dev` is the **dev channel**,
for the Vite dev Studio (`localhost:5173`, or `:5174` for a second dev server) on ports 47620–47629 with its own token
(`~/.config/pysees-mcp-dev`) and runs root (`~/Documents/PySees-dev`). The two never pair, relay through each other or share a token, so the
Claude Desktop extension can stay on while you test from source. An MCP process relays only through a companion of its own channel and
build (dev: the commit plus a hash of the bridge sources), otherwise it starts its own.

Testing from source (step by step in AGENTS.md, "Companion, MCP and connections"; the dev Studio pairs on its own: the dev companion writes `pair.json`, which the Vite dev server serves at
`/__pysees/dev-pair`; agents are allowed and their confirmations answered yes, logged under Agent):

```bash
npm run mcp:register   # once: registers pysees-dev with Claude Code for this repo (wsl.exe form for a Windows claude under WSL)
npm run mcp:doctor     # Node, Carapace against the wasm, running companions, the dev Studio
npm run mcp:dev        # a companion alone, for native runs without an MCP client
```

Then `npm run dev`, open `localhost:5173/studio` and start a Claude Code session in the repo. After changing `lib/llm/**` the tab re-sends
its tools (clients that honour `tools/list_changed` see them); after changing `bridge/`, reconnect the server (`/mcp` in Claude Code).
Results › Run natively starts a run; Results › Runs lists, follows, reopens and deletes them. Node 24 or later runs the TypeScript directly
(CI uses 26); there are no dependencies.

Options: `--carapace <path>` (else `PYSEES_CARAPACE`, else `carapace` beside the executable or inside the extension, else on `PATH`;
with `--dev` then the installed release copy and `../carapace/target/release`; `~`, `%VAR%` and `$VAR` are expanded), `--root <dir>` (default `~/Documents/PySees`), `--max-runs <n>`, `--dev`, `--origin <url>`,
`--no-keep-alive`, `--port`. `pysees-mcp doctor [--dev]` checks the setup.

Release Studio: opening the pairing link asks once ("Connect pysees-mcp?"), which also allows the AI clients connecting through it unless
the user ticks "Ask me before each new AI client"; the choice is kept in the browser and Agent in the status bar revokes a client. The
agent's confirmations (replacing the open model, a long run) are off unless the user turns them on there: undo (and Restore under Agent)
brings back a replaced project, kept in IndexedDB for the tab.

Security: it binds 127.0.0.1 only, accepts websockets only from the Studio's origins and local Host names, needs the pairing token (kept
owner-only in the config directory) before anything else, serves only a run's store files, and runs only the Carapace binary it found, with
fixed arguments.

MCP: `pysees-mcp mcp` serves MCP on stdio (hand-written JSON-RPC, `src/mcp.ts`). It relays through a running companion's `/agent` socket
(local processes only: no browser Origin, the saved token) or hosts the companion itself; the companion relays each call to the paired tab
(`agentCall` / `agentResult`), which runs it with `lib/llm/storeHost.ts`. `src/tools.json` is the tab's tool list for `tools/list` before a
tab connects (kept current by `src/app/lib/llm/llm.test.ts`; `vitest -u` after changing a tool). Files stay here: `ground_motion` reads its
`file`, and `report` / `export_script` write `saveTo`.

Install and update: `public/install-mcp.sh` (`curl -fsSL https://pysees.app/install-mcp.sh | sh`, Linux x64 and macOS arm64) and
`public/install-mcp.ps1` (`irm https://pysees.app/install-mcp.ps1 | iex`) put the newest release's pysees-mcp and carapace (checked against
`SHA256SUMS`) and `pysees.mcpb` in `~/.local/share/pysees-mcp` / `%LOCALAPPDATA%\pysees-mcp`; `PYSEES_MCP_VERSION` pins a version,
`PYSEES_MCP_DIR` another folder. The dev channel finds Carapace there too, so this also keeps native dev runs on the released engine.

Release: tag `pysees-mcp-vX.Y.Z` (matching `package.json`) and `.github/workflows/release-mcp.yml` builds `bridge/release/build.sh sea` on each
platform (Node ≥ 25.5 `--build-sea`), zips it with the Carapace CLI of the bundled wasm's release, builds `pysees.mcpb`
(`bridge/release/manifest.json`, with that Carapace CLI for every platform in `server/carapace/<platform>-<arch>/`, which `findCarapace`
uses unless the extension's setting overrides it) and publishes them. `pysees.app/download/pysees.mcpb` (`scripts/prerender.mjs` writes `_redirects`) is the newest
release's extension; while a released companion is paired, the Studio checks GitHub's release list once a day (`lib/companion/latest.ts`)
and says when a newer pysees-mcp exists (Native popover, `status` warnings). The bundled wasm must be a Carapace release.

Tests: `npx vitest run bridge` (against `test/fake-carapace.mjs`).
