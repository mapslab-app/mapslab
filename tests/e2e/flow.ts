/** Full flow in headless Chrome against a running dev server. Run: npm run test:e2e */
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'

mkdirSync('tests/out', { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1360, height: 860 } })
const problems: string[] = []
page.on('pageerror', (e) => problems.push(e.message))
// Terrain tiles that do not exist at high zoom answer 404; the app then steps down a zoom level.
page.on('response', (r) => r.status() >= 400 && !r.url().includes('tiles.mapterhorn.com') && problems.push(`${r.status()} ${r.url()}`))
page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && problems.push(m.text()))
try {
  await page.goto(process.env.URL ?? 'http://localhost:5173/')
  await page.getByLabel('Find a place').fill('Innsbruck')
  await page.getByRole('button', { name: 'Go' }).click()
  await page.waitForTimeout(5000)
  await page.screenshot({ path: 'tests/out/map.png' })
  const start = Date.now()
  await page.getByRole('button', { name: 'Build model' }).click()
  await page.getByRole('button', { name: 'Download for Bambu' }).waitFor({ timeout: 45_000 })
  console.log(`built in ${Date.now() - start} ms`)
  await page.waitForTimeout(1000)
  await page.screenshot({ path: 'tests/out/model.png' })
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.getByRole('button', { name: 'Download for Bambu' }).click(),
  ])
  await file.saveAs('tests/out/app.3mf')
  console.log(`downloaded ${file.suggestedFilename()}`)
} catch (error) {
  await page.screenshot({ path: 'tests/out/failed.png' })
  problems.push(String(error))
} finally {
  await browser.close()
}
if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
}
