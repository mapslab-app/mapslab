import { apply, EARTH, invert, mercatorToModel, tilesCovering } from '../core/project'
import { getBytes, type GetBytes, type HeightSource } from './source'

const TILE = 512
const GLOBAL_ZOOM = 12
const MAX_ZOOM = 17
const MAX_TILES = 36

export type DecodeImage = (webp: Uint8Array) => Promise<Uint8ClampedArray | Uint8Array>

/** RGBA pixels straight from the file: color management or alpha premultiplying would corrupt the heights. */
export const decodeInBrowser: DecodeImage = async (webp) => {
  const bitmap = await createImageBitmap(new Blob([webp as BlobPart]), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  })
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true })!
  context.drawImage(bitmap, 0, 0)
  return context.getImageData(0, 0, bitmap.width, bitmap.height).data
}

export function mapterhorn(
  decode: DecodeImage = decodeInBrowser,
  base = 'https://tiles.mapterhorn.com',
  get: GetBytes = getBytes,
): HeightSource {
  return {
    attribution: ['Terrain: Mapterhorn, sources at mapterhorn.com/attribution'],
    async load(frame, cols, rows, signal) {
      const groundPerCell = frame.groundWidth / (cols - 1)
      const metersPerPixel = (z: number) =>
        (EARTH * Math.cos((frame.center[1] * Math.PI) / 180)) / (TILE * 2 ** z)
      let z = GLOBAL_ZOOM
      while (z < MAX_ZOOM && metersPerPixel(z) > groundPerCell && tilesCovering(frame, z + 1).length <= MAX_TILES) z++

      // Detailed tiles exist only where a national survey does. Step down as a whole to avoid seams.
      let tiles = new Map<string, Uint8ClampedArray | Uint8Array>()
      for (; ; z--) {
        const wanted = tilesCovering(frame, z)
        const found = await Promise.all(wanted.map((t) => get(`${base}/${t.z}/${t.x}/${t.y}.webp`, signal)))
        if (found.every(Boolean) || z <= GLOBAL_ZOOM) {
          const pixels = await Promise.all(found.map((bytes) => (bytes ? decode(bytes) : null)))
          tiles = new Map(wanted.flatMap((t, i) => (pixels[i] ? [[`${t.x}/${t.y}`, pixels[i]]] : [])))
          break
        }
      }

      const world = TILE * 2 ** z
      const pixel = (px: number, py: number) => {
        const data = tiles.get(`${Math.floor(px / TILE)}/${Math.floor(py / TILE)}`)
        if (!data) return null
        const i = ((py % TILE) * TILE + (px % TILE)) * 4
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
