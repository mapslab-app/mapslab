/**
 * Shrinks ESA WorldCover (10 m, CC BY 4.0) to a small copy that browsers can load, about 40 m per cell.
 * Run: node scripts/import-landcover.ts <download folder> [west south east north]
 */
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { deflateSync } from 'node:zlib'
import sharp from 'sharp'

const BUCKET = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map'
const OUT = 'public/landcover'
/** The new copy grows here and replaces the old one when it is complete. */
const DRAFT = `${OUT}.new`
/** The source has 12000 pixels per degree. Meridians are closer together in the Alps, so cells are wider in degrees. */
const PER_DEGREE = 12000
const STEP = 0.5
const [ACROSS, DOWN] = [6, 4]
const SOURCE = PER_DEGREE * STEP
const [COLS, ROWS] = [SOURCE / ACROSS, SOURCE / DOWN]

/** Our codes: 0 leaves the terrain color, 1 ice, 2 forest, 3 rock, 4 grass. */
const CODES: [esa: number, color: number, code: number][] = [
  [10, 0x006400, 2], [20, 0xffbb22, 4], [30, 0xffff4c, 4], [40, 0xf096ff, 4], [50, 0xfa0000, 0], [60, 0xb4b4b4, 3],
  [70, 0xf0f0f0, 1], [80, 0x0064c8, 0], [90, 0x0096a0, 4], [95, 0x00cf75, 2], [100, 0xfae6a0, 4],
]
const byValue = new Map(CODES.map(([esa, , code]) => [esa, code]))
const byColor = new Map(CODES.map(([, color, code]) => [color, code]))

sharp.concurrency(2)
const [folder, ...box] = process.argv.slice(2)
if (!folder) throw new Error('Name a folder for the downloads')
const [west, south, east, north] = box.length === 4 ? box.map(Number) : [5, 43, 17, 48]
mkdirSync(folder, { recursive: true })

async function download(lon: number, lat: number): Promise<string> {
  const name = `ESA_WorldCover_10m_2021_v200_${lat < 0 ? 'S' : 'N'}${String(Math.abs(lat)).padStart(2, '0')}${lon < 0 ? 'W' : 'E'}${String(Math.abs(lon)).padStart(3, '0')}_Map.tif`
  const file = join(folder, name)
  if (!existsSync(file)) {
    const part = `${file}.part`
    for (let attempt = 1; ; attempt++) {
      try {
        const start = existsSync(part) ? statSync(part).size : 0
        const reply = await fetch(`${BUCKET}/${name}`, { headers: { Range: `bytes=${start}-` } })
        // 416 means that nothing is left to fetch.
        if (reply.status === 416) break
        if (reply.status !== 206 || !reply.body) throw new Error(`${name}: ${reply.status}`)
        await pipeline(Readable.fromWeb(reply.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(part, { flags: 'a' }))
        break
      } catch (error) {
        if (attempt === 5) throw error
        console.log(`${name}: connection lost, resuming`)
      }
    }
    renameSync(part, file)
  }
  return file
}

/** The most common code in each cell. */
function shrink(data: Buffer, channels: number): Uint8Array {
  const cells = new Uint8Array(COLS * ROWS)
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const votes = [0, 0, 0, 0, 0]
      for (let y = row * DOWN; y < (row + 1) * DOWN; y++) {
        for (let x = col * ACROSS; x < (col + 1) * ACROSS; x++) {
          const i = (y * SOURCE + x) * channels
          const code = channels < 3 ? byValue.get(data[i]) : byColor.get((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])
          votes[code ?? 0]++
        }
      }
      cells[row * COLS + col] = votes.indexOf(Math.max(...votes))
    }
  }
  return cells
}

const tiles: string[] = []
const totals = [0, 0, 0, 0, 0]
let bytes = 0
const files: [number, number][] = []
for (let lat = Math.floor(south / 3) * 3; lat < north; lat += 3) {
  for (let lon = Math.floor(west / 3) * 3; lon < east; lon += 3) files.push([lon, lat])
}
for (const [lon, lat] of files) await download(lon, lat)
rmSync(DRAFT, { recursive: true, force: true })
mkdirSync(DRAFT, { recursive: true })
for (const [lon0, lat0] of files) {
  const file = await download(lon0, lat0)
  for (let lat = lat0; lat < lat0 + 3; lat += STEP) {
    for (let lon = lon0; lon < lon0 + 3; lon += STEP) {
      if (lon < west || lon >= east || lat < south || lat >= north) continue
      const { data, info } = await sharp(file, { limitInputPixels: false })
        .extract({ left: (lon - lon0) * PER_DEGREE, top: (lat0 + 3 - lat - STEP) * PER_DEGREE, width: SOURCE, height: SOURCE })
        .raw().toBuffer({ resolveWithObject: true })
      const cells = shrink(data, info.channels)
      for (const code of cells) totals[code]++
      const packed = deflateSync(cells, { level: 9 })
      bytes += packed.length
      const name = `${lon.toFixed(1)}_${lat.toFixed(1)}`
      writeFileSync(join(DRAFT, `${name}.bin`), packed)
      tiles.push(name)
    }
  }
  console.log(file, 'done')
}
writeFileSync(join(DRAFT, 'index.json'), `${JSON.stringify({ step: STEP, cols: COLS, rows: ROWS, tiles: tiles.sort() })}\n`)
writeFileSync(join(DRAFT, 'LICENSE.txt'), `Land cover from ESA WorldCover 10 m 2021 v200, https://esa-worldcover.org
© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium
License: Creative Commons Attribution 4.0 International, https://creativecommons.org/licenses/by/4.0/

Changes: cropped, reduced to cells of about 40 m, and grouped into ice, forest, rock, grass and other.
`)
rmSync(OUT, { recursive: true, force: true })
renameSync(DRAFT, OUT)
const all = totals.reduce((a, b) => a + b)
console.log(`${tiles.length} tiles, ${(bytes / 1e6).toFixed(1)} MB`)
console.log(['plain', 'ice', 'forest', 'rock', 'grass'].map((n, i) => `${n} ${((100 * totals[i]) / all).toFixed(1)}%`).join(', '))
