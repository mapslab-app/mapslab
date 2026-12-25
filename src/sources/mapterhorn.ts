import decodeWebp from '@jsquash/webp/decode.js'
import { apply, columnOf, EARTH, invert, mercatorToModel, tileCount, tilesCovering } from '../core/project'
import { getBytes, inParallel, type GetBytes, type HeightSource } from './source'

const TILE = 512
const GLOBAL_ZOOM = 12
const MAX_ZOOM = 17
const MAX_TILES = 36
const PARALLEL = 8

/**
 * Decodes in WebAssembly, never through a canvas. Safari alters canvas pixels slightly to stop
 * fingerprinting, and one step of red is 256 m of height.
 */
async function decode(webp: Uint8Array) {
  const { data, width, height } = await decodeWebp(webp.slice().buffer)
  if (width !== TILE || height !== TILE) throw new Error(`Unexpected terrain tile of ${width} by ${height} pixels`)
  return data
}

export function mapterhorn(
  base = 'https://tiles.mapterhorn.com',
  get: GetBytes = getBytes,
): HeightSource {
  return {
    attribution: ['Terrain: © Mapterhorn, sources at https://mapterhorn.com/attribution'],
    async load(frame, cols, rows, signal) {
      const groundPerCell = frame.groundWidth / (cols - 1)
      const metersPerPixel = (z: number) =>
        (EARTH * Math.cos((frame.center[1] * Math.PI) / 180)) / (TILE * 2 ** z)
      // A little finer than the print, so no ridge is lost. Wide areas need less than the global zoom.
      let z = 5
      while (z < MAX_ZOOM && metersPerPixel(z) > groundPerCell / 1.5 && tileCount(frame, z + 1) <= MAX_TILES) z++

      // Detailed tiles exist only where a national survey does. Step down as a whole to avoid seams.
      let tiles = new Map<string, Uint8ClampedArray | Uint8Array>()
      for (; ; z--) {
        const found = new Map<string, Uint8Array>()
        let stepDown = false
        await inParallel(tilesCovering(frame, z), PARALLEL, async (t) => {
          if (stepDown) return
          const bytes = await get(`${base}/${t.z}/${columnOf(t)}/${t.y}.webp`, signal)
          if (bytes) found.set(`${t.x}/${t.y}`, bytes)
          else stepDown = z > GLOBAL_ZOOM
        })
        if (stepDown) continue
        // Even the open sea has tiles, so this is a fault and not flat land.
        if (!found.size) throw new Error('The terrain data for this area is missing')
        tiles = new Map(await Promise.all([...found].map(async ([at, bytes]) => [at, await decode(bytes)] as const)))
        break
      }

      const world = TILE * 2 ** z
      const pixel = (px: number, py: number) => {
        const [tx, ty] = [Math.floor(px / TILE), Math.floor(py / TILE)]
        const data = tiles.get(`${tx}/${ty}`)
        if (!data) return null
        const i = ((py - ty * TILE) * TILE + (px - tx * TILE)) * 4
        return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768
      }
      const back = invert(mercatorToModel(frame))
      const meters = new Float32Array(cols * rows)
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const m = apply(back, (col / (cols - 1)) * frame.size[0], (row / (rows - 1)) * frame.size[1])
          const px = m[0] * world - 0.5
          const py = m[1] * world - 0.5
          const x = Math.floor(px)
          const y = Math.floor(py)
          const near = pixel(Math.round(px), Math.round(py)) ?? pixel(x, y) ?? 0
          const at = (dx: number, dy: number) => pixel(x + dx, y + dy) ?? near
          const fx = px - x
          const fy = py - y
          meters[row * cols + col] =
            (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy
        }
      }
      return { cols, rows, meters }
    },
  }
}
