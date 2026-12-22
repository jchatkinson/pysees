// Captures the docs screenshots in public/docs from a running dev server (default http://localhost:5173), in headless Chromium.
// Usage: node scripts/docs-screenshots.mjs [baseUrl] [only,names]
import { chromium } from 'playwright'

const BASE = process.argv[2] ?? 'http://localhost:5173'
const ONLY = process.argv[3]?.split(',')
const OUT = new URL('../public/docs/', import.meta.url).pathname
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })

/** A fresh studio (empty storage) with a template created. `dpr` 2 for dialogs and panels, 1 for whole-window shots. */
async function studio(template, dpr = 1, size = { width: 1600, height: 900 }) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: dpr })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 200)))
  await page.goto(`${BASE}/studio`)
  await page.getByText(template, { exact: true }).click()
  await page.getByRole('button', { name: 'Create Model' }).click()
  await page.waitForTimeout(template === 'BC Rowhouse' ? 6000 : 2000)
  // The node list is long; keep the Model panel to its groups.
  for (const group of ['Nodes', 'Masses']) {
    const g = page.getByText(group, { exact: true }).first()
    if (await g.isVisible().catch(() => false)) await g.click()
  }
  await page.evaluate(() => (document.activeElement)?.blur?.())
  await page.mouse.move(800, 880)
  return { ctx, page }
}
const ribbon = (page, name) => page.locator('header button').filter({ has: page.getByText(name, { exact: true }) }).first()
const tab = async (page, name) => { await page.locator('header').getByRole('button', { name, exact: true }).first().click(); await page.waitForTimeout(200) }
const settle = (page, ms = 1500) => page.waitForTimeout(ms)
const want = (name) => !ONLY || ONLY.includes(name)
async function save(target, name, opts = {}) { await target.screenshot({ path: `${OUT}${name}.png`, ...opts }); console.log('saved', name) }
async function run(page) {
  await page.getByRole('button', { name: 'Analysis', exact: true }).click()
  const blocks = page.getByText('Blocks', { exact: true }).first()
  if (await blocks.isVisible().catch(() => false) && !(await page.getByText('[block]').first().isVisible().catch(() => false))) await blocks.click()
  await page.getByRole('button', { name: 'Run in Carapace' }).click()
  await page.getByText(/Run complete|Run failed/).first().waitFor({ timeout: 300_000 })
}
const rightPanel = (page) => page.locator('[data-slot=resizable-panel]').last()
const leftPanel = (page) => page.locator('[data-slot=resizable-panel]').first()
const viewport = (page) => page.locator('canvas').first().locator('xpath=../..')

// Whole window on the 3D Frame template.
if (want('interface-tour')) {
  const { ctx, page } = await studio('3D Frame')
  await settle(page)
  await save(page, 'interface-tour')
  await ctx.close()
}

// Dialogs (2x).
if (want('grids-dialog') || want('levels-dialog') || want('units-dialog')) {
  const { ctx, page } = await studio('Grid only', 2)
  await ribbon(page, 'Grids & levels').click(); await settle(page, 600)
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Add evenly spaced grids').click(); await settle(page, 400)
  if (want('grids-dialog')) await save(dialog, 'grids-dialog')
  if (want('levels-dialog')) { await dialog.getByRole('tab', { name: 'Levels' }).click(); await settle(page, 400); await save(dialog, 'levels-dialog') }
  await page.keyboard.press('Escape'); await settle(page, 400)
  if (want('units-dialog')) { await ribbon(page, 'Units').click(); await settle(page, 600); await save(page.getByRole('dialog'), 'units-dialog'); await page.keyboard.press('Escape') }
  await ctx.close()
}

// 2D frame run: the analysis panel and a moment diagram.
if (want('analysis-panel') || want('results-moment-diagram')) {
  const { ctx, page } = await studio('2D Frame')
  await run(page); await settle(page)
  if (want('analysis-panel')) await save(leftPanel(page), 'analysis-panel')
  if (want('results-moment-diagram')) {
    await tab(page, 'Results')
    await ribbon(page, 'Moment M3').click()
    if (!(await page.getByText('Display Results').isVisible().catch(() => false))) await ribbon(page, 'Display').click()
    await settle(page)
    await save(viewport(page), 'results-moment-diagram')
  }
  await ctx.close()
}

// BC Rowhouse: views, underlays, wall and floor cards, drawing, selection, wall results.
if (['rowhouse-3d', 'rowhouse-plan', 'underlays-dialog', 'stud-wall-card', 'floor-card', 'drawing-tools', 'selection-panel', 'stud-wall-results'].some(want)) {
  const { ctx, page } = await studio('BC Rowhouse')
  if (want('rowhouse-3d')) { await ribbon(page, 'Extrude').click(); await settle(page, 2500); await save(page, 'rowhouse-3d'); await ribbon(page, 'Extrude').click() }
  if (want('stud-wall-card')) { await page.locator('[data-row=element-1]').click(); await settle(page); await save(rightPanel(page), 'stud-wall-card') }
  if (want('floor-card')) { await page.locator('[data-row^=element-]', { hasText: /^joistFloor/ }).first().click(); await settle(page); await save(rightPanel(page), 'floor-card') }
  await page.keyboard.press('Escape')
  if (want('rowhouse-plan') || want('drawing-tools') || want('selection-panel')) {
    await ribbon(page, 'Plan').click(); await settle(page)
    await page.keyboard.press('PageDown'); await settle(page, 2500) // roof → second floor
    if (want('rowhouse-plan')) await save(page, 'rowhouse-plan')
    if (want('drawing-tools')) { await ribbon(page, 'Stud wall').click(); await settle(page); await save(page, 'drawing-tools'); await ribbon(page, 'Select').click() }
    if (want('selection-panel')) { await page.keyboard.press('Control+a'); await settle(page); await save(rightPanel(page), 'selection-panel'); await page.keyboard.press('Escape') }
    await ribbon(page, '3D').click(); await settle(page)
  }
  if (want('underlays-dialog')) { await ribbon(page, 'Underlays').click(); await settle(page, 800); await save(page.getByRole('dialog'), 'underlays-dialog'); await page.keyboard.press('Escape') }
  if (want('stud-wall-results')) {
    await run(page); await settle(page)
    await tab(page, 'Results')
    await ribbon(page, 'Axial P').click()
    if (!(await page.getByText('Display Results').isVisible().catch(() => false))) await ribbon(page, 'Display').click()
    await settle(page, 800)
    await page.getByText('Piers (chord forces)').click(); await page.getByRole('option', { name: /Members/ }).click()
    await tab(page, 'View'); await ribbon(page, 'Extrude').click(); await settle(page, 2500)
    await save(page, 'stud-wall-results')
  }
  await ctx.close()
}

// Wall forces and the section box, on a made-up five-story wall building imported from an ETABS text file (kN, m).
const WALLS = [['W1', 0, 0, 0, 8], ['W2', 30, 0, 30, 8], ['W3', 6, 14, 11, 14], ['W4', 19, 14, 24, 14], ['W5', 6, 0, 11, 0], ['W6', 19, 0, 24, 0], ['CORE', 13, 5, 17, 5], ['CORE', 13, 5, 13, 9], ['CORE', 17, 5, 17, 9]]
function wallBuilding() {
  const stories = [5, 4, 3, 2, 1].map((k) => `Story${k}`), pts = new Map()
  const pt = (x, y) => { const k = `${x} ${y}`; if (!pts.has(k)) pts.set(k, pts.size + 1); return pts.get(k) }
  const areas = WALLS.map(([, x0, y0, x1, y1], i) => { const a = pt(x0, y0), b = pt(x1, y1); return `  AREA "A${i}"  PANEL  4  "${a}"  "${b}"  "${b}"  "${a}"  1  1  0  0` })
  areas.push(`  AREA "F"  FLOOR  4  "${pt(0, 0)}"  "${pt(30, 0)}"  "${pt(30, 14)}"  "${pt(0, 14)}"  0  0  0  0`)
  const grid = (label, dir, at) => `  GRID "G"  LABEL "${label}"  DIR "${dir}"  COORD ${at} VISIBLE "Yes"  BUBBLELOC "Start"`
  return ['$ PROGRAM INFORMATION', '  PROGRAM  "ETABS"  VERSION "23.2.0"', '$ CONTROLS', '  UNITS  "KN"  "M"  "C"', '$ STORIES - IN SEQUENCE FROM TOP', ...stories.map((s) => `  STORY "${s}"  HEIGHT 3.5`), '  STORY "Base"  ELEV 0',
    '$ GRIDS', '  GRIDSYSTEM "G"  TYPE "CARTESIAN"  BUBBLESIZE 1.5', ...[0, 6, 13, 17, 24, 30].map((x, i) => grid('ABCDEF'[i], 'X', x)), ...[0, 5, 9, 14].map((y, i) => grid(`${i + 1}`, 'Y', y)),
    '$ DIAPHRAGM NAMES', '  DIAPHRAGM "D1"    TYPE RIGID', '$ MATERIAL PROPERTIES', '  MATERIAL  "C30"    TYPE "Concrete"    WEIGHTPERVOLUME 24', '  MATERIAL  "C30"    SYMTYPE "Isotropic"  E 27000000  U 0.2  A 1E-05', '  MATERIAL  "C30"    FC 30000',
    '$ SLAB PROPERTIES', '  SHELLPROP  "Slab"  PROPTYPE  "Slab"  MATERIAL "C30"  MODELINGTYPE "Membrane"  SLABTYPE "Slab"  SLABTHICKNESS 0.2', '$ WALL PROPERTIES', '  SHELLPROP  "Wall"  PROPTYPE  "Wall"  MATERIAL "C30"  MODELINGTYPE "ShellThin"  WALLTHICKNESS 0.25',
    '$ POINT COORDINATES', ...[...pts].map(([k, id]) => `  POINT "${id}"  ${k}`), '$ AREA CONNECTIVITIES', ...areas,
    '$ POINT ASSIGNS', ...[...new Set(WALLS.flatMap(([, x0, y0, x1, y1]) => [pt(x0, y0), pt(x1, y1)]))].map((p) => `  POINTASSIGN  "${p}"  "Base"  RESTRAINT "UX UY UZ RX RY RZ"`),
    '$ AREA ASSIGNS', ...stories.flatMap((s) => [...WALLS.map(([n], i) => `  AREAASSIGN  "A${i}"  "${s}"  SECTION "Wall"  PIER  "${n}"  OBJMESHTYPE "AUTOMESH"  ADDRESTRAINT "Yes"`), `  AREAASSIGN  "F"  "${s}"  SECTION "Slab"  DIAPH  "D1"  OBJMESHTYPE "DEFAULT"`]),
    '$ LOAD PATTERNS', '  LOADPATTERN "EQ"  TYPE  "Seismic"  SELFWEIGHT  0', '  SEISMIC "EQ"  "User Loads"', ...stories.map((s, i) => `  SEISMIC "EQ"  USERLOAD   SET 1  "${s}"  "D1"  FX ${(5 - i) * 100} FY ${(5 - i) * 60}`),
    '$ ANALYSIS OPTIONS', '  AUTOMESHOPTIONS  MESHTYPE  "RECTANGULAR"  FLOORMESHMAXSIZE  1 WALLMESHMAXSIZE  1', '$ MASS SOURCE', '  MASSSOURCE  "M"    INCLUDEELEMENTS "Yes"    INCLUDEADDEDMASS "No"    INCLUDELOADS "No"    INCLUDELATERALMASS "Yes"    INCLUDEVERTICALMASS "No"    LUMPATSTORIES "Yes"    ISDEFAULT "Yes"', '$ LOAD CASES', '  LOADCASE "EQ"  TYPE  "Linear Static"  INITCOND  "PRESET"', '  LOADCASE "EQ"  LOADPAT  "EQ"  SF  1', '$ END OF MODEL FILE', ''].join('\n')
}
if (want('wall-forces') || want('section-box')) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } }), page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 200)))
  await page.goto(`${BASE}/studio`)
  const chooser = page.waitForEvent('filechooser')
  await page.getByText('From ETABS (.e2k)', { exact: false }).click()
  await (await chooser).setFiles({ name: 'wall-building.e2k', mimeType: 'text/plain', buffer: Buffer.from(wallBuilding()) })
  await page.getByRole('dialog').getByRole('button', { name: /^(Import|Create|Open)/ }).last().click(); await settle(page, 3000)
  await run(page); await settle(page)
  await tab(page, 'View'); for (const name of ['Supports', 'Ground', 'Levels']) await ribbon(page, name).click()
  await tab(page, 'Results'); await ribbon(page, 'Moment M3').click(); await settle(page, 800)
  await page.evaluate(() => document.activeElement?.blur?.()); await page.keyboard.press('f'); await settle(page, 1500)
  if (want('wall-forces')) await save(viewport(page), 'wall-forces')
  if (want('section-box')) {
    await tab(page, 'View'); await ribbon(page, 'Box').click(); await settle(page, 800)
    // Drag the top face down to the fourth story, then hold the right one part way in. The arrows are near these places in this window: found by the cursor.
    const canvas = page.locator('canvas').first(), b = await canvas.boundingBox()
    const arrow = async (x, y) => { for (let d = 0; d < 80; d += 6) for (const q of [y - d, y + d]) { await page.mouse.move(b.x + x, b.y + q); if ((await canvas.evaluate((e) => e.style.cursor)) === 'move') return [x, q] } throw new Error('no arrow') }
    const drag = async ([x, y], dx, dy) => { await page.mouse.move(b.x + x, b.y + y); await page.mouse.down(); for (let k = 1; k <= 8; k++) await page.mouse.move(b.x + x + dx * k / 8, b.y + y + dy * k / 8); await settle(page, 400) }
    await drag(await arrow(441, 209), 0, 85); await page.mouse.up(); await settle(page, 500)
    await drag(await arrow(712, 520), -190, -62)
    await save(viewport(page), 'section-box')
  }
  await ctx.close()
}

// Template cards in the New Model dialog: the model alone, 16:9, the middle of the viewport. Saved full size to `$TMPDIR/<name>.png`;
// scale to 640×360 into src/app/assets/templates/ (the script prints the path).
async function card(page, name) {
  const box = await page.locator('canvas').first().boundingBox()
  const w = Math.min(box.width, box.height * 16 / 9) * 0.92, h = w * 9 / 16
  const path = `${process.env.TMPDIR ?? '/tmp'}/${name}.png`
  await page.screenshot({ path, clip: { x: box.x + (box.width - w) / 2, y: box.y + (box.height - h) / 2, width: w, height: h } })
  console.log('saved', path)
}
const hide = async (page, names) => { await tab(page, 'View'); for (const name of names) { const b = ribbon(page, name); if (await b.isVisible().catch(() => false)) await b.click() } }
const frame = async (page, zoomOut = 1) => { await page.keyboard.press('f'); await settle(page, 1500); for (let k = 0; k < zoomOut; k++) await ribbon(page, 'Zoom out').click(); await settle(page, 2500) }

// BC Rowhouse and the stud-wall load paths: extruded framing.
if (want('rowhouse-card')) {
  const { ctx, page } = await studio('BC Rowhouse')
  await hide(page, ['Nodes', 'Supports', 'Ground', 'Grids', 'Levels', 'Sheets', 'Extrude'])
  await frame(page); await card(page, 'rowhouse-card')
  await ctx.close()
}
if (want('studTests-card')) {
  const { ctx, page } = await studio('Stud-wall load paths')
  await hide(page, ['Nodes', 'Supports', 'Ground', 'Grids', 'Levels', 'Extrude'])
  // The rig is a long row: the middle few scenarios, up close.
  await frame(page, 0); for (let k = 0; k < 7; k++) await ribbon(page, 'Zoom in').click()
  await settle(page, 2500); await card(page, 'studTests-card')
  await ctx.close()
}

// Mat foundation: run, then the settlement contour (displacement Z) on the deformed shape under overturning (the west edge lifted).
if (want('matFoundation-card')) {
  const { ctx, page } = await studio('Mat foundation')
  await hide(page, ['Supports', 'Ground', 'Grids', 'Levels'])
  await run(page); await settle(page)
  await tab(page, 'Results')
  await ribbon(page, 'Contour').click(); await settle(page, 1200)
  await page.getByRole('combobox').filter({ hasText: /Bending Mx|Displacement/ }).first().click()
  await page.getByRole('option', { name: 'Displacement Z' }).click()
  await tab(page, 'View'); await frame(page, 0); await card(page, 'matFoundation-card')
  await ctx.close()
}

// The other foundation templates: bearing pressure after the run (the last step); the precast frame as drawn.
for (const [title, name, bearing, out] of [['Precast portal frame', 'precastFrame', false, 0], ['Spread footings', 'spreadFootings', true, 0], ['Core on a footing', 'coreFooting', true, 1], ['Strap footing', 'strapFooting', true, 2], ['Wall on a pad footing', 'wallFooting', true, 2], ['Multi-span beam', 'beam', 'M', 0], ['Concentrically braced frame', 'cbf', false, 1], ['Eccentrically braced frame', 'ebf', false, 1], ['Flat plate', 'flatPlate', false, 0], ['Irregular slab', 'irregularSlab', false, 0]]) {
  if (!want(`${name}-card`)) continue
  const { ctx, page } = await studio(title)
  await hide(page, ['Supports', 'Ground', 'Grids', 'Levels', ...(bearing ? [] : ['Extrude'])])
  // `bearing` 'M': the moment diagram of the run (all load cases' last step), supports shown.
  if (bearing === 'M') {
    await ribbon(page, 'Supports').click()
    await run(page); await settle(page)
    await tab(page, 'Results'); await ribbon(page, 'Moment M3').click(); await settle(page, 1200)
    await tab(page, 'View')
  } else if (bearing) {
    await run(page); await settle(page)
    await tab(page, 'Results')
    await ribbon(page, 'Contour').click(); await settle(page, 1200)
    await page.getByRole('button', { name: 'Last step' }).click(); await settle(page, 800)
    await page.getByRole('combobox').filter({ hasText: /Bending Mx|Displacement|Bearing/ }).first().click()
    await page.getByRole('option', { name: /Bearing pressure/ }).click()
    await tab(page, 'View')
  }
  await frame(page, out); await card(page, `${name}-card`)
  await ctx.close()
}

await browser.close()
