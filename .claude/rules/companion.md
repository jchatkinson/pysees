---
paths:
  - "bridge/**"
  - "src/app/lib/companion/**"
  - "src/app/lib/llm/**"
  - "src/app/components/{Agent,Companion}.tsx"
  - "scripts/mcp-register.mjs"
  - ".github/workflows/release-mcp.yml"
---

# Companion, MCP and connections

Paths are relative to `src/app` unless they start with `src/`, `scripts/`, `docs/`, `bridge/` or `public/`.

`pysees-mcp` (`bridge/`, no dependencies) is two things: the **companion** (`pysees-mcp`: native runs for the paired tab) and an **MCP
server** (`pysees-mcp mcp`, stdio) that relays an AI client's tool calls through a companion (a running one, or one it hosts) to the
**paired Studio tab**, which runs them (`lib/llm/storeHost.ts`). The tab defines the tools: a tool change ships with a Studio deploy, a
bridge change with a pysees-mcp release. Plans: `docs/mcp-channels-plan.md` (channels, prompts, versions), `docs/llm-integration-plan.md`,
`docs/native-run-and-bridge-plan.md`; details in `bridge/README.md`.

There are **two channels that never meet** (different ports, token, origins and server name), so both can run at once on one machine:

| | **Production** (`release`) | **Local** (`dev`) |
|---|---|---|
| Studio | `https://pysees.app/studio` (a built Studio) | `npm run dev`: `localhost:5173` or `:5174` (`import.meta.env.DEV`) |
| pysees-mcp | a GitHub release `pysees-mcp-vX.Y.Z` | `bridge/src/main.ts … --dev` from this checkout (Node ≥ 24) |
| Ports / config / runs | 47610–47619, `pysees-mcp`, `~/Documents/PySees` | 47620–47629, `pysees-mcp-dev`, `~/Documents/PySees-dev` |
| MCP server name | `pysees` | `pysees-dev` |
| Pairing | `#pair=` link (printed, or `open_studio`) → one **Connect pysees-mcp?** dialog | automatic: the dev companion writes `pair.json`, Vite serves it at `/__pysees/dev-pair` |
| Questions in the tab | client access only with "Ask me before each new AI client"; replace-model / long-run confirmations only with "Ask me before…" (both under **Agent**, kept in localStorage) | none: clients allowed, confirmations answered yes and logged under **Agent** |
| Carapace for native runs | in the release archive, the one-line installer's folder, or inside `pysees.mcpb` | `--carapace`, `PYSEES_CARAPACE`, PATH, then the installed release copy (wasm is a release) or `../carapace/target/release` (dev wasm) |

A tab pairs only with its own channel (`lib/companion/channel.ts`, `portChannel`); an MCP process relays only through a companion of its
own channel **and build** (`findCompanion`: release = version, dev = commit + hash of the bridge sources), otherwise it hosts its own.
`status` (and the Agent panel) report `versions` (channel, Studio build `__STUDIO_BUILD__`, companion, both Carapaces) and `warnings`
(channel or engine mismatch, a newer pysees-mcp release: the Studio checks GitHub once a day while a released companion is paired).
Undo past an agent's new model / template / import restores the replaced project (`lib/llm/replaced.ts`, IndexedDB per tab, last 3); so
does **Restore** under Agent.

**Testing locally** (any change to `lib/llm/**`, `lib/companion/**`, `components/Agent.tsx` / `Companion.tsx` or `bridge/`):
1. Unit tests: `npx vitest run bridge src/app/lib/llm src/app/lib/companion` (bridge against `bridge/test/fake-carapace.mjs`; tools on
   `MemoryHost`; restore through `storeHost` in `storeHost.test.ts`). A tool or description change needs `vitest -u` for `tools.json` and
   `public/llms.txt`.
2. Once per machine: `npm run mcp:register` registers `pysees-dev` with Claude Code for this repo (local scope; absolute Node path; through
   `wsl.exe` when `claude` is the Windows build under WSL, which cannot run `/home/...` paths). `-- --print` shows the command only.
3. `npm run mcp:doctor`: Node, Carapace against the wasm, which companions answer on each channel, the dev Studio, the dev pairing file.
4. The user's dev server must be running (never start it unasked); open or reload `localhost:5173/studio`. Start a **new** Claude Code
   session in the repo (MCP servers start with the session): call `status` first and check `versions.channel` is `dev`, the companion
   build is this checkout's, and there are no `warnings`. Nothing should ask the user anything.
5. After editing `lib/llm/**` the tab re-sends its tools on hot update (a full reload also does); after editing `bridge/`, reconnect the
   server (`/mcp` in Claude Code) or start a new session. `npm run mcp:dev` runs a dev companion alone (native runs, no MCP client).

Testing production and releasing pysees-mcp: the `release-mcp` skill (`.agents/skills/release-mcp/SKILL.md`).
