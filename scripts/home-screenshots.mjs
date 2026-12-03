// Captures the homepage hero images (PNG, 4:3) from a running dev server (default http://localhost:5173), in headless Chromium,
// into `outDir` (default $TMPDIR); convert them to 1200 × 900 webp in src/marketing/assets/ (hero-*.webp).
// Usage: node scripts/home-screenshots.mjs [baseUrl] [only,names] [outDir]
import { chromium } from 'playwright'

const BASE = process.argv[2] ?? 'http://localhost:5173'
const ONLY = process.argv[3]?.split(',')
const OUT = process.argv[4] ?? `${process.env.TMPDIR ?? '/tmp'}/`
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const want = (name) => !ONLY || ONLY.includes(name)
const settle = (page, ms = 1500) => page.waitForTimeout(ms)
const t0 = Date.now()
const log = (m) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s ${m}`)

/** A fresh studio (empty storage) with a template created; `form` fills the template's form first. 4:3 window for whole-UI shots. */
async function studio(template, { size = { width: 1440, height: 1080 }, dpr = 1, form } = {}) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: dpr })
  const page = await ctx.newPage()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (e) => log(`pageerror: ${e.message.slice(0, 200)}`))
  await page.goto(`${BASE}/studio`)
  await page.getByText(template, { exact: true }).click()
  if (form) await form(page)
  await page.getByRole('button', { name: 'Create Model' }).click()
  await settle(page, 3000)
  await page.evaluate(() => (document.activeElement)?.blur?.())
  await page.mouse.move(5, 700)
  log(`${template} created`)
  return { ctx, page }
}
const ribbon = (page, name) => page.locator('header button').filter({ has: page.getByText(name, { exact: true }) }).first()
const tab = async (page, name) => { await page.locator('header').getByRole('button', { name, exact: true }).first().click(); await settle(page, 300) }
const toggle = async (page, names) => { await tab(page, 'View'); for (const name of names) { const b = ribbon(page, name); if (await b.isVisible().catch(() => false)) await b.click() } }
const frame = async (page, zoom = 0) => {
  await page.keyboard.press('f'); await settle(page, 1500)
  for (let k = 0; k < Math.abs(zoom); k++) await ribbon(page, zoom > 0 ? 'Zoom in' : 'Zoom out').click()
  await settle(page, 2000)
}
/** Run (F5) and wait for the Results tab's case picker to show steps. */
async function run(page) {
  await page.keyboard.press('F5')
  await page.locator('header').getByText(/\d+ steps?|modes?/).first().waitFor({ timeout: 600_000 })
  await settle(page, 2000)
  log('ran')
}
/** Pick a contour quantity in the right panel's display settings. */
async function contour(page, option) {
  await ribbon(page, 'Contour').click(); await settle(page, 1200)
  await page.getByRole('combobox').filter({ hasText: /Bending|Displacement|Bearing|Membrane|Shear/ }).first().click()
  await page.getByRole('option', { name: option }).first().click(); await settle(page, 1500)
}
const lastStep = async (page) => { await page.locator('header').getByRole('button', { name: 'Last step' }).first().click().catch(() => page.keyboard.press('End')); await settle(page, 1500) }
async function save(page, name, target) {
  const path = `${OUT}${name}.png`
  if (!target) await page.screenshot({ path })
  else {
    // The target cropped to 4:3 about its centre.
    const box = await target.boundingBox()
    let w = box.width, h = box.height
    if (w / h > 4 / 3) w = h * 4 / 3; else h = w * 3 / 4
    await page.screenshot({ path, clip: { x: box.x + (box.width - w) / 2, y: box.y + (box.height - h) / 2, width: w, height: h } })
  }
  log(`saved ${path}`)
}
const canvas = (page) => page.locator('canvas').first()

// Whole UI: the mat foundation's bearing pressure under overturning (the analysis panel on the left).
if (want('foundation')) {
  const { ctx, page } = await studio('Mat foundation')
  await toggle(page, ['Grids', 'Levels'])
  await run(page)
  await page.getByRole('button', { name: 'Analysis', exact: true }).first().click()
  await tab(page, 'Results')
  await contour(page, /Bearing pressure/)
  await lastStep(page)
  await save(page, 'hero-foundation')
  await ctx.close()
}

// Whole UI: the irregular slab's deflection under dead + live, a plan-ish 3D view.
if (want('slab')) {
  const { ctx, page } = await studio('Irregular slab')
  await toggle(page, ['Levels'])
  await run(page)
  await tab(page, 'Results')
  await contour(page, /Displacement Z/)
  await lastStep(page)
  // A milder scale than the automatic one, so the deflected slab reads as a slab.
  await page.getByRole('checkbox', { name: 'Auto' }).first().click()
  const scale = page.getByText('Scale', { exact: true }).first().locator('xpath=..').locator('input').first()
  await scale.fill('50'); await scale.press('Enter'); await settle(page, 1000)
  await ribbon(page, 'Undeformed').click(); await settle(page, 1000)
  await page.evaluate(() => document.querySelectorAll('header *').forEach((e) => { e.scrollLeft = 0 })); await settle(page, 1000)
  await page.getByRole('button', { name: 'Analysis', exact: true }).first().click(); await settle(page, 500)
  await save(page, 'hero-irregular-slab')
  await ctx.close()
}

// Viewport: the tower in the extruded view.
if (want('tower')) {
  const { ctx, page } = await studio('Tower', { size: { width: 1600, height: 1000 }, dpr: 1.5 })
  await toggle(page, ['Supports', 'Ground', 'Grids', 'Levels', 'Extrude'])
  await frame(page, -1); await settle(page, 4000)
  await save(page, 'hero-tower', canvas(page))
  await ctx.close()
}

// Viewport: a 3D frame in the extruded view, members at their section shape.
if (want('extruded')) {
  const { ctx, page } = await studio('Flat plate', { size: { width: 1600, height: 1000 }, dpr: 1.5 })
  await toggle(page, ['Supports', 'Ground', 'Grids', 'Levels', 'Extrude'])
  await frame(page); await settle(page, 2500)
  await save(page, 'hero-extruded', canvas(page))
  await ctx.close()
}

// The fiber section editor (Moment-Curvature's section), and the moment–curvature curve.
if (want('section') || want('moment-curvature')) {
  const { ctx, page } = await studio('Moment-Curvature', { dpr: want('section') ? 1.5 : 1 })
  if (want('section')) {
    await page.locator('[data-row^=section-]').first().click(); await settle(page)
    await page.getByRole('button', { name: /Open Section Editor/ }).click(); await settle(page, 1500)
    // The whole dialog (padded to 4:3 when converted).
    await page.getByRole('dialog').screenshot({ path: `${OUT}hero-section.png` }); log('saved hero-section')
    await page.keyboard.press('Escape'); await settle(page, 500)
  }
  if (want('moment-curvature')) {
    await run(page)
    await tab(page, 'Results')
    await ribbon(page, 'Plot').click(); await settle(page)
    await page.getByRole('button', { name: /Presets/ }).click(); await settle(page, 500)
    await page.getByRole('menuitem', { name: /Moment–rotation/ }).click(); await settle(page, 2000)
    // The plot alone, maximized, its series settings closed.
    if (await page.getByText('Use the same X axis').isVisible().catch(() => false)) await page.getByTitle('Series editor').click()
    await page.getByTitle('Maximize').click(); await settle(page, 2000)
    await page.mouse.move(5, 1075); await settle(page, 500)
    await save(page, 'hero-moment-curvature')
  }
  await ctx.close()
}

await browser.close()
