import path from "path"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vitest/config"
import { devPairFile } from "./bridge/src/paths.ts"

/** The Studio's build: the commit (Cloudflare's on a deploy), `-dirty` with uncommitted changes. Shown to agents by `status`. */
function studioBuild(): string {
  const git = (...a: string[]) => { try { return execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() } catch { return "" } }
  const commit = (process.env.CF_PAGES_COMMIT_SHA ?? git("rev-parse", "HEAD")).slice(0, 7) || "unknown"
  return `${commit}${git("status", "--porcelain", "--untracked-files=no") ? "-dirty" : ""}`
}

/** Dev only: `/__pysees/dev-pair` gives the dev tab the running dev companion's `{ port, token }` (docs/mcp-channels-plan.md), so it pairs
 * without a link or a dialog. Same-origin requests only. */
function devPair(): Plugin {
  return {
    name: "pysees-dev-pair", apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__pysees/dev-pair", (req, res) => {
        const site = req.headers["sec-fetch-site"]
        if (site && site !== "same-origin" && site !== "none") { res.statusCode = 403; return res.end() }
        let pair: unknown = null
        try { pair = JSON.parse(readFileSync(devPairFile(), "utf8")) } catch { /* no dev companion yet */ }
        res.setHeader("Content-Type", "application/json")
        res.setHeader("Cache-Control", "no-store")
        res.end(JSON.stringify(pair))
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), devPair()],
  define: { __STUDIO_BUILD__: JSON.stringify(studioBuild()) },
  test: { environment: "node", include: ["src/**/*.test.ts", "bridge/test/**/*.test.ts"], setupFiles: ["src/test/setupCarapace.ts"] },
  // Agent worktrees live under .claude/; edits there must not reload the running app.
  server: { watch: { ignored: ["**/.claude/**"] } },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
})
