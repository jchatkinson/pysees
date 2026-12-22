// Times a whole run in the browser, the way a user sees it: from "Run in Carapace" to "Run complete", then to the first and last drawn result
// (`ResultsDriver`'s `pysees:result-drawn` mark; negative when it lands before "Run complete" is seen), in headless Chromium against a running dev server. Write the
// project first: `E2E_PROJECT=public/perf-frame.pysees.py npx vitest run src/app/lib/perf/e2eProject`.
// Usage: node scripts/perf-e2e.mjs [baseUrl] [projectPath] [runs]
import { chromium } from 'playwright'

const BASE = process.argv[2] ?? 'http://localhost:5173'
const PROJECT = process.argv[3] ?? '/perf-frame.pysees.py'
const RUNS = Number(process.argv[4] ?? 3)
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const ribbon = (page, name) => page.locator('header button').filter({ has: page.getByText(name, { exact: true }) }).first()

async function once() {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 200)))
  await page.goto(`${BASE}/studio?open=${PROJECT}`)
  await page.locator('canvas').first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: 'Analysis', exact: true }).click()
  const blocks = page.getByText('Blocks', { exact: true }).first()
  if (await blocks.isVisible().catch(() => false) && !(await page.getByText('[block]').first().isVisible().catch(() => false))) await blocks.click()
  const start = await page.evaluate(() => performance.now())
  await page.getByRole('button', { name: 'Run in Carapace' }).click()
  await page.getByText(/Run complete|Run failed/).first().waitFor({ timeout: 1_800_000 })
  const done = await page.evaluate(() => performance.now())
  const status = (await page.getByText(/Run complete|Run failed/).first().textContent())?.trim()
  await page.locator('header').getByRole('button', { name: 'Results', exact: true }).first().click()
  await ribbon(page, 'Deformed').click().catch(() => {})
  // The finished run draws itself (possibly before "Run complete" is seen), then redraws when the case's autoscale extents arrive:
  // time the first drawing and the last one before the page goes quiet for 8 s.
  const marks = () => page.evaluate((t) => performance.getEntriesByName('pysees:result-drawn').map((m) => m.startTime).filter((m) => m > t), start)
  await page.waitForFunction((t) => performance.getEntriesByName('pysees:result-drawn').some((m) => m.startTime > t), start, { timeout: 600_000, polling: 20 })
  let seen = -1, drawn = await marks()
  while (drawn.length !== seen) { seen = drawn.length; await page.waitForTimeout(8000); drawn = await marks() }
  await ctx.close()
  return { runMs: Math.round(done - start), firstDrawnMs: Math.round(drawn[0] - done), lastDrawnMs: Math.round(drawn.at(-1) - done), status }
}

const results = []
for (let i = 0; i < RUNS; i++) { const r = await once(); results.push(r); console.log(JSON.stringify(r)) }
const median = (k) => results.map((r) => r[k]).sort((a, b) => a - b)[Math.floor(results.length / 2)]
console.log(JSON.stringify({ medianRunMs: median('runMs'), medianFirstDrawnMs: median('firstDrawnMs'), medianLastDrawnMs: median('lastDrawnMs') }))
await browser.close()
