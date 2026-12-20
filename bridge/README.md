# pysees-mcp (the companion)

Runs PySees models natively with Carapace for the PySees Studio tab: all cores, no browser memory limit, results in folders on your disk.
Later it also carries the MCP bridge (`docs/llm-integration-plan.md`). Plan: `docs/native-run-and-bridge-plan.md` §5.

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

Tests: `npx vitest run bridge` (against `test/fake-carapace.mjs`).
