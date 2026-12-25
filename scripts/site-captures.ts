/** Captures the real app for the how-it-works section. Run: node scripts/site-captures.ts */
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { createServer } from 'vite'
import { PLACES } from './site-assets/places.ts'

const CACHE = 'node_modules/.cache/mapslab-site'
const OUT = 'site/src/img'
mkdirSync(OUT, { recursive: true })
const vite = await createServer({ cacheDir: `${CACHE}/vite-app`, server: { port: 5392, hmr: false, watch: null } })
await vite.listen()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
try {
  const { center, ground, title } = PLACES.amsterdam
  const link = { center, ground, place: { name: title, at: center } }
  const page = await browser.newPage({ viewport: { width: 1280, height: 1500 }, deviceScaleFactor: 2 })
  await page.goto(`${vite.resolvedUrls!.local[0]}#${encodeURIComponent(JSON.stringify(link))}`)
  await page.getByText('Area', { exact: true }).waitFor()
  await page.waitForTimeout(8000)
  await page.screenshot({ path: `${CACHE}/shots/app.png` })
  const save = (png: Buffer, name: string) => sharp(png).webp({ quality: 84 }).toFile(`${OUT}/${name}.webp`)
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.waitForTimeout(3000)
  await save(await page.locator('main').screenshot(), 'app-map')
  await sharp(`${OUT}/app-map.webp`).resize(900).webp({ quality: 80 }).toFile(`${OUT}/app-map-900.webp`)
  await page.setViewportSize({ width: 1280, height: 1900 })
  const section = (name: string) => page.locator('aside section', { has: page.getByRole('heading', { name, exact: true }) })
  await save(await section('Size and detail').screenshot(), 'app-size')
  await save(await section('Layers').locator('ul').first().screenshot(), 'app-layers')
} finally {
  await browser.close()
  await vite.close()
}
