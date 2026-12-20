# pysees-mcp (the companion)

Runs PySees models natively with Carapace for the PySees Studio tab (all cores, no browser memory limit, results in folders on your disk),
and connects AI agents to the tab over MCP. Plans: `docs/native-run-and-bridge-plan.md` §5, `docs/llm-integration-plan.md`.
Users download it from the `pysees-mcp-v*` GitHub releases (one executable per platform with Carapace beside it, and `pysees.mcpb` for Claude
Desktop); user docs: `src/marketing/docs/content/getting-started/connect-an-ai.md`.

```bash
node bridge/src/main.ts --dev --carapace ../carapace/target/release/carapace
```

Then open the pairing link it prints and allow it in the Studio. Results › Run natively starts a run; Results › Runs lists, follows,
reopens and deletes them. Node 24 or later runs the TypeScript directly (CI uses 26); there are no dependencies.

Options: `--carapace <path>` (or `PYSEES_CARAPACE`, or `carapace` on `PATH`), `--root <dir>` (default `~/Documents/PySees`),
`--max-runs <n>`, `--dev` (allows `http://localhost:5173` and a Carapace development build), `--origin <url>`, `--no-keep-alive`, `--port`.

Security: it binds 127.0.0.1 only, accepts websockets only from the Studio's origins and local Host names, needs the pairing token (kept
owner-only in the config directory) before anything else, serves only a run's store files, and runs only the Carapace binary it found, with
fixed arguments.

MCP: `pysees-mcp mcp` serves MCP on stdio (hand-written JSON-RPC, `src/mcp.ts`). It relays through a running companion's `/agent` socket
(local processes only: no browser Origin, the saved token) or hosts the companion itself; the companion relays each call to the paired tab
(`agentCall` / `agentResult`), which runs it with `lib/llm/storeHost.ts`. `src/tools.json` is the tab's tool list for `tools/list` before a
tab connects (kept current by `src/app/lib/llm/llm.test.ts`; `vitest -u` after changing a tool). Files stay here: `ground_motion` reads its
`file`, and `report` / `export_script` write `saveTo`.

Release: tag `pysees-mcp-vX.Y.Z` (matching `package.json`) and `.github/workflows/release-mcp.yml` builds `bridge/release/build.sh sea` on each
platform (Node ≥ 25.5 `--build-sea`), zips it with the Carapace CLI of the bundled wasm's release, builds `pysees.mcpb`
(`bridge/release/manifest.json`) and publishes them. The bundled wasm must be a Carapace release.

Tests: `npx vitest run bridge` (against `test/fake-carapace.mjs`).
