/** Photographs the slabs for the landing page. Run: node scripts/site-models.ts, then node scripts/site-renders.ts [name...] */
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import sharp, { type Sharp } from 'sharp'
import { createServer } from 'vite'
import { SHOTS } from './site-assets/shots.ts'

const CACHE = 'node_modules/.cache/mapslab-site'
const OUT = 'site/src/img'
const wanted = process.argv.slice(2)
mkdirSync(`${CACHE}/shots`, { recursive: true })
mkdirSync(OUT, { recursive: true })

const webp = (image: Sharp, file: string) => image.webp({ quality: 80, alphaQuality: 90, effort: 6 }).toFile(`${OUT}/${file}.webp`)

/** Cuts the hero so that the bottom of the front wall fills the last row from edge to edge. */
async function cropToWall(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const solid = (x: number, y: number) => data[(y * info.width + x) * 4 + 3] > 250
  const middle = info.width >> 1
  if (!Array.from({ length: info.height }, (_, y) => solid(middle, y)).some(Boolean)) throw new Error('The render is empty')
  let bottom = info.height - 1
  while (!solid(middle, bottom)) bottom--
  bottom -= 3
  let left = 0
  while (!solid(left, bottom)) left++
  let right = info.width - 1
  while (!solid(right, bottom)) right--
  let top = 0
  while (!Array.from({ length: info.width }, (_, x) => solid(x, top)).some(Boolean)) top++
  const wall = [0, 1, 2].map((c) => data[(bottom * info.width + middle) * 4 + c].toString(16).padStart(2, '0')).join('')
  console.log(`  wall color at the cut: #${wall}`)
  return sharp(png).extract({ left: left + 2, top, width: right - left - 4, height: bottom - top + 1 })
}
const vite = await createServer({ configFile: false, cacheDir: `${CACHE}/vite-renders`, server: { port: 5391, hmr: false, watch: null }, publicDir: false })
await vite.listen()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 })
  page.on('console', (m) => m.type() === 'error' && console.log(m.text()))
  page.on('pageerror', (e) => console.log(e))
  await page.goto(`${vite.resolvedUrls!.local[0]}scripts/site-assets/render.html`)
  await page.waitForFunction(() => 'renderSlab' in window)
  for (const [name, shot] of Object.entries(SHOTS)) {
    if (wanted.length && !wanted.includes(name)) continue
    const start = performance.now()
    const png = await page.evaluate(
      ([url, s]) => (window as unknown as { renderSlab(url: string, s: unknown): Promise<string> }).renderSlab(url, s),
      [`/${CACHE}/slabs/${shot.place}.glb`, shot] as const,
    )
    const bytes = Buffer.from(png.split(',')[1], 'base64')
    writeFileSync(`${CACHE}/shots/${name}.png`, bytes)
    if (name.startsWith('hero')) {
      const cut = await (await cropToWall(bytes)).png().toBuffer()
      await webp(sharp(cut), name)
      if (name === 'hero') await webp(sharp(cut).resize(1600), 'hero-1600')
    } else {
      await webp(sharp(bytes), name)
      await webp(sharp(bytes).resize(900), `${name}-900`)
    }
    console.log(name, `${((performance.now() - start) / 1000).toFixed(1)} s`)
  }
  // The stills behind the live model come from the viewer itself, so the swap does not jump.
  for (const [name, width, height] of [['amsterdam-wide', 1000, 760], ['amsterdam-phone', 390, 325]] as const) {
    if (wanted.length && !wanted.includes(name)) continue
    const png = await page.evaluate(async ([url, w, h]) => {
      const stage = Object.assign(document.createElement('div'), { style: `width:${w}px;height:${h}px` })
      document.body.append(stage)
      const { mountViewer } = await import('/site/src/viewer.ts' as string) as typeof import('../site/src/viewer.ts')
      const viewer = await mountViewer(stage, url)
      viewer.render()
      return viewer.canvas.toDataURL()
    }, ['/site/public/models/amsterdam.glb', width, height] as const)
    await webp(sharp(Buffer.from(png.split(',')[1], 'base64')), name)
    console.log(name)
  }
} finally {
  await browser.close()
  await vite.close()
}
