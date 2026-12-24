/**
 * Safari and some other browsers slightly alter pixels read from a canvas, to stop fingerprinting.
 * Terrain heights travel as image colors, where one step of red is 256 m, so they must not pass through one.
 * Builds the same area with and without that noise and expects the same model. Run: npm run test:noise
 */
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'

const NOISE = `
self.noiseInstalled = true
for (const type of [self.OffscreenCanvasRenderingContext2D, self.CanvasRenderingContext2D]) {
  if (!type) continue
  const read = type.prototype.getImageData
  type.prototype.getImageData = function (...args) {
    const image = read.apply(this, args)
    for (let i = 0; i < image.data.length; i += 4 * 97) image.data[i] ^= 1
    return image
  }
}`
const url = process.env.URL ?? 'http://localhost:5173/'
const area = { center: [-73.985, 40.7484], ground: 2000 }

async function build(noise: boolean): Promise<string> {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 860 } })
    if (noise) {
      await page.route(/pipeline\.worker/, async (route) => {
        const response = await route.fetch()
        await route.fulfill({ response, body: `${NOISE};\n${await response.text()}` })
      })
    }
    await page.goto(`${url}#${encodeURIComponent(JSON.stringify(area))}`)
    await page.getByRole('button', { name: 'Build model' }).click()
    const summary = await page.getByText(/mm tall/).textContent({ timeout: 25_000 })
    const installed = await Promise.all(page.workers().map((w) => w.evaluate(() => 'noiseInstalled' in self).catch(() => false)))
    if (installed.includes(true) !== noise) throw new Error('The noise was not set up as intended')
    await page.getByRole('button', { name: 'Model', exact: true }).click()
    await page.waitForTimeout(800)
    mkdirSync('tests/out', { recursive: true })
    await page.screenshot({ path: `tests/out/${noise ? 'noise' : 'clean'}.png` })
    return summary!.trim()
  } finally {
    await browser.close()
  }
}

const [clean, noisy] = await Promise.all([build(false), build(true)])
console.log(`clean: ${clean}\nnoisy: ${noisy}`)
if (clean !== noisy) {
  console.error('Canvas noise changes the terrain')
  process.exitCode = 1
}
