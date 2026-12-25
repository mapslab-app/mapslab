/** Renders the README pictures from real models. Run: npm run dev, then node scripts/screenshots.ts [name...] */
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

type Shot = {
  link: object
  /** Mouse drag in pixels: turns and tilts the view. */
  turn?: [number, number]
  /** Right mouse drag in pixels: moves the view. */
  pan?: [number, number]
  zoom?: number
  app?: 'map' | 'model'
}

const SHOTS: Record<string, Shot> = {
  innsbruck: { link: { center: [11.3933, 47.2682] }, turn: [-60, 0], pan: [0, -30], zoom: 5 },
  manhattan: { link: { center: [-73.985, 40.7484], place: { name: 'Manhattan', at: [-73.985, 40.7484] }, layers: { roof: { on: false } } }, turn: [90, -25], pan: [0, 20], zoom: 5 },
  mittenwald: { link: { center: [11.2625, 47.4425], ground: 700, place: { name: 'Mittenwald', at: [11.2625, 47.4425] } }, turn: [-60, 0], pan: [0, -30], zoom: 6 },
  zermatt: { link: { center: [7.735, 46.005], ground: 20_000 }, turn: [30, 10], pan: [0, -30], zoom: 4 },
  map: { link: { center: [11.3933, 47.2682] }, app: 'map' },
}

const url = process.env.URL ?? 'http://localhost:5173/'
const wanted = process.argv.slice(2)
mkdirSync('docs', { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] })
try {
  await Promise.all(Object.entries(SHOTS).filter(([name]) => !wanted.length || wanted.includes(name)).map(async ([name, shot]) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, colorScheme: shot.app === 'map' ? 'light' : 'dark' })
    await page.goto(`${url}#${encodeURIComponent(JSON.stringify(shot.link))}`)
    if (shot.app === 'map') await page.waitForTimeout(6000)
    else {
      await page.getByRole('button', { name: 'Build model' }).click()
      await page.getByText(/mm tall/).waitFor({ timeout: 60_000 })
      if (!shot.app) await page.addStyleTag({ content: '#app { grid-template-columns: 0 1fr !important } aside { overflow: hidden !important; padding: 0; border: 0 !important } nav { display: none !important }' })
      await page.waitForTimeout(500)
      const drag = async ([dx, dy]: [number, number], button: 'left' | 'right') => {
        await page.mouse.move(640, 360)
        await page.mouse.down({ button })
        await page.mouse.move(640 + dx, 360 + dy, { steps: 10 })
        await page.mouse.up({ button })
      }
      if (shot.turn) await drag(shot.turn, 'left')
      if (shot.pan) await drag(shot.pan, 'right')
      for (let i = 0; i < (shot.zoom ?? 0); i++) {
        await page.mouse.wheel(0, -240)
        await page.waitForTimeout(100)
      }
      await page.waitForTimeout(500)
    }
    await sharp(await page.screenshot()).resize(1600).jpeg({ quality: 84, mozjpeg: true }).toFile(`docs/${name}.jpg`)
    console.log(`docs/${name}.jpg`)
  }))
} finally {
  await browser.close()
}
