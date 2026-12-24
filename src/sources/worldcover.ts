import { unzlibSync } from 'fflate'
import { COVERS, type Cover } from '../core/cover'
import { once } from '../core/once'
import { apply, fromMercator, invert, mercatorToModel } from '../core/project'
import { getBytes, type CoverSource, type GetBytes } from './source'

/** Size of a cell in the tiles, in metres. */
const CELL = 40
/** Outlines are averaged over at least this width, so they do not follow the square cells. */
const BLUR = 2.5 * CELL
/** A cell must stay smaller than this on the print, or the outlines would be guesswork. */
const MAX_CELL_MM = 2

type Index = { step: number; cols: number; rows: number; tiles: string[] }

/** Our reduced copy of ESA WorldCover, made by scripts/import-landcover.ts. */
export function worldCover(base: string, get: GetBytes = getBytes): CoverSource {
  const loadIndex = once(async () => {
    const bytes = await get(`${base}index.json`)
    return bytes && (JSON.parse(new TextDecoder().decode(bytes)) as Index)
  })
  return {
    attribution: ['© ESA WorldCover project 2021, contains modified Copernicus Sentinel data (CC BY 4.0)'],
    async load(frame, cols, rows, signal) {
      if ((CELL * frame.size[0]) / frame.groundWidth > MAX_CELL_MM) return null
      const known = await loadIndex()
      if (!known) return null
      const { step, cols: across, rows: down } = known
      const available = new Set(known.tiles)

      const back = invert(mercatorToModel(frame))
      const spacing = frame.groundWidth / (cols - 1)
      const width = Math.max(BLUR, spacing)
      const n = Math.max(4, Math.ceil(width / CELL))
      const offsets = Array.from({ length: n }, (_, i) => (((i + 0.5) / n - 0.5) * width) / spacing)
      const lonLat = (col: number, row: number) =>
        fromMercator(apply(back, (col / (cols - 1)) * frame.size[0], (row / (rows - 1)) * frame.size[1]))

      const names = new Set<string>()
      const nameAt = (lon: number, lat: number) =>
        `${(Math.floor(lon / step) * step).toFixed(1)}_${(Math.floor(lat / step) * step).toFixed(1)}`
      const margin = Math.ceil(width / 2 / spacing)
      for (let row = -margin; row < rows + margin; row++) {
        for (let col = -margin; col < cols + margin; col++) names.add(nameAt(...lonLat(col, row)))
      }
      // Half a map with land cover would show a straight seam.
      if (![...names].every((name) => available.has(name))) return null
      const tiles = new Map<string, Uint8Array>()
      await Promise.all([...names].map(async (name) => {
        const bytes = await get(`${base}${name}.bin`, signal)
        if (!bytes) throw new Error(`Land cover tile ${name} is missing`)
        tiles.set(name, unzlibSync(bytes))
      }))

      const share = Object.fromEntries(COVERS.map((c) => [c, new Float32Array(cols * rows)])) as Record<Cover, Float32Array>
      const layers = COVERS.map((c) => share[c])
      const weight = 1 / (n * n)
      let name = ''
      let tile: Uint8Array | undefined
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          for (const v of offsets) {
            for (const u of offsets) {
              const [lon, lat] = lonLat(col + u, row + v)
              const here = nameAt(lon, lat)
              if (here !== name) tile = tiles.get((name = here))
              if (!tile) continue
              const x = Math.floor((lon / step - Math.floor(lon / step)) * across)
              const y = down - 1 - Math.floor((lat / step - Math.floor(lat / step)) * down)
              const code = tile[y * across + x]
              if (code) layers[code - 1][row * cols + col] += weight
            }
          }
        }
      }
      return { cols, rows, share }
    },
  }
}
