// Screenshots a model opened from a script or project (`/studio?open=<path>`, a path the dev server serves, so under public/) before
// any run, in headless Chromium against a running dev server: the pictures on Carapace's benchmark page. It shows the elevation view
// (a 2D model's XY plane) with nodal loads, fitted to the viewport; `.webp` output is re-encoded by the browser.
// Usage: node scripts/screenshot-model.mjs <baseUrl> <path> <out.png|out.webp> [width] [height] [--3d]
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const view3d = args.includes('--3d')
const [BASE, PATH, OUT, W = '1200', H = '800'] = args.filter((a) => a !== '--3d')
if (!OUT) throw new Error('usage: screenshot-model.mjs <baseUrl> <path> <out.png|out.webp> [width] [height] [--3d]')
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
// Sized so the viewport (between the side panels) is about W x H.
const page = await (await browser.newContext({ viewport: { width: Number(W) + 640, height: Number(H) + 140 }, deviceScaleFactor: 1.5 })).newPage()
page.on('pageerror', (e) => console.log('pageerror:', e.message.slice(0, 200)))
page.on('dialog', (d) => { console.log('dialog:', d.message().slice(0, 200)); void d.accept() })
await page.goto(`${BASE}/studio?open=${PATH}`)
await page.locator('canvas').first().waitFor({ timeout: 120_000 })
await page.waitForTimeout(2500)
const ribbon = (name) => page.locator('header button').filter({ has: page.getByText(name, { exact: true }) }).first()
await page.locator('header').getByRole('button', { name: 'View', exact: true }).first().click()
if (!view3d) await ribbon('Elevation').click()
await ribbon('Nodal').click()
await page.evaluate(() => document.activeElement?.blur?.())
await page.mouse.move(5, Number(H) + 130)
await page.keyboard.press('f')
await page.waitForTimeout(1500)
const target = page.locator('canvas').first().locator('xpath=../..')
const png = await target.screenshot({ type: 'png' })
if (OUT.endsWith('.webp')) {
  const dataUrl = await page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
    canvas.getContext('2d').drawImage(img, 0, 0)
    return canvas.toDataURL('image/webp', 0.85)
  }, png.toString('base64'))
  writeFileSync(OUT, Buffer.from(dataUrl.split(',')[1], 'base64'))
} else writeFileSync(OUT, png)
await browser.close()
console.log(`wrote ${OUT}`)
