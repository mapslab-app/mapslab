import type { HeightGrid } from '../sources/source'
import { FLATNESS, MOST_TRIANGLES } from './fine'
import type { Mesh } from './types'

export type Surface = { cols: number; rows: number; size: [number, number]; z: Float32Array }

export type TerrainOptions = { mmPerMeter: number; exaggeration: number; base: number; smoothing: number }

/** Heights in mm above the bed, lowest point at `base`. */
export function surface(grid: HeightGrid, size: [number, number], options: TerrainOptions): Surface {
  let heights = grid.meters
  for (let pass = 0; pass < options.smoothing; pass++) heights = blur(heights, grid.cols, grid.rows)
  const lowest = heights.reduce((a, b) => Math.min(a, b), Infinity)
  const k = options.mmPerMeter * options.exaggeration
  return { cols: grid.cols, rows: grid.rows, size, z: heights.map((h) => options.base + (h - lowest) * k) }
}

function blur(src: Float32Array, cols: number, rows: number): Float32Array {
  const mean = (from: Float32Array, i: number, at: number, last: number, step: number) =>
    (from[at > 0 ? i - step : i] + 2 * from[i] + from[at < last ? i + step : i]) / 4
  const across = src.map((_, i) => mean(src, i, i % cols, cols - 1, 1))
  return across.map((_, i) => mean(across, i, Math.floor(i / cols), rows - 1, cols))
}

/** Lowest height within `radius` mm, so what lies above it is that thick sideways too, even on a cliff. */
export function eroded(ground: Surface, radius: number): Surface {
  const { cols, rows, size } = ground
  const reach = Math.ceil(radius / (size[0] / (cols - 1)))
  const pass = (from: Float32Array, step: number, index: (i: number) => number, last: number) =>
    from.map((_, i) => {
      let low = Infinity
      for (let k = Math.max(-reach, -index(i)); k <= Math.min(reach, last - index(i)); k++) low = Math.min(low, from[i + k * step])
      return low
    })
  const across = pass(ground.z, 1, (i) => i % cols, cols - 1)
  return { ...ground, z: pass(across, cols, (i) => Math.floor(i / cols), rows - 1) }
}

export function heightAt({ cols, rows, size, z }: Surface, x: number, y: number): number {
  const cx = Math.min(Math.max((x / size[0]) * (cols - 1), 0), cols - 1.001)
  const cy = Math.min(Math.max((y / size[1]) * (rows - 1), 0), rows - 1.001)
  const i = Math.floor(cy) * cols + Math.floor(cx)
  const fx = cx % 1
  const fy = cy % 1
  return (z[i] * (1 - fx) + z[i + 1] * fx) * (1 - fy) + (z[i + cols] * (1 - fx) + z[i + cols + 1] * fx) * fy
}

/** The points of the height grid inside a rectangle, in mm. */
export function gridPoints({ cols, rows, size }: Surface, min: ArrayLike<number>, max: ArrayLike<number>): [number, number][] {
  const [dx, dy] = [size[0] / (cols - 1), size[1] / (rows - 1)]
  const points: [number, number][] = []
  for (let row = Math.ceil(min[1] / dy); row * dy <= max[1]; row++) {
    for (let col = Math.ceil(min[0] / dx); col * dx <= max[0]; col++) points.push([col * dx, row * dy])
  }
  return points
}

/** Grid points per side: whole tiles, as the triangulation needs them, plus the last row. */
export const gridSize = ([width, depth]: [number, number], step: number): [number, number] =>
  [width, depth].map((mm) => Math.max(1, Math.round(mm / step / TILE)) * TILE + 1) as [number, number]

const TILE = 64
/** Ends of the longest side of every triangle a tile can be split into, the largest first: ax, ay, bx, by. */
const SIDES = (() => {
  const sides = new Uint8Array((TILE * TILE * 2 - 2) * 4)
  for (let i = 0; i < sides.length / 4; i++) {
    let id = i + 2
    let [ax, ay, bx, by, cx, cy] = id & 1 ? [0, 0, TILE, TILE, TILE, 0] : [TILE, TILE, 0, 0, 0, TILE]
    while ((id >>= 1) > 1) {
      const [mx, my] = [(ax + bx) >> 1, (ay + by) >> 1]
      if (id & 1) [bx, by, ax, ay] = [ax, ay, cx, cy]
      else [ax, ay, bx, by] = [bx, by, cx, cy]
      ;[cx, cy] = [mx, my]
    }
    sides.set([ax, ay, bx, by], i * 4)
  }
  return sides
})()

const known = new WeakMap<Surface, Float32Array>()

/** How far each point lies from the triangles that would leave it out. Takes much longer than the triangles do. */
function errorsOf(ground: Surface): Float32Array {
  const before = known.get(ground)
  if (before) return before
  const { cols, rows, z } = ground
  const errors = new Float32Array(cols * rows)
  for (let i = SIDES.length / 4 - 1; i >= 0; i--) {
    const [ax, ay, bx, by] = SIDES.subarray(i * 4, i * 4 + 4)
    const [mx, my] = [(ax + bx) >> 1, (ay + by) >> 1]
    const [cx, cy] = [mx + my - ay, my + ax - mx]
    const [a, b, middle] = [ay * cols + ax, by * cols + bx, my * cols + mx]
    const inner = i < SIDES.length / 4 - TILE * TILE
    const left = ((ay + cy) >> 1) * cols + ((ax + cx) >> 1)
    const right = ((by + cy) >> 1) * cols + ((bx + cx) >> 1)
    for (let row = 0; row < rows - 1; row += TILE) {
      for (let at = row * cols; at < row * cols + cols - 1; at += TILE) {
        let error = Math.max(errors[at + middle], Math.abs((z[at + a] + z[at + b]) / 2 - z[at + middle]))
        if (inner) error = Math.max(error, errors[at + left], errors[at + right])
        errors[at + middle] = error
      }
    }
  }
  known.set(ground, errors)
  return errors
}

/**
 * Halves right triangles until they follow the surface to within `flatness` mm, after Evans, Kirkpatrick and Townsend,
 * "Right-Triangulated Irregular Networks". Tiles share the errors along their borders, so they meet without gaps.
 */
function triangulate(ground: Surface, flatness: number): number[] {
  const { cols, rows } = ground
  const errors = errorsOf(ground)
  const top: number[] = []
  const split = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
    const [mx, my] = [(ax + bx) >> 1, (ay + by) >> 1]
    if (Math.abs(ax - cx) + Math.abs(ay - cy) > 1 && errors[my * cols + mx] > flatness) {
      split(cx, cy, ax, ay, mx, my)
      split(bx, by, cx, cy, mx, my)
    } else top.push(ay * cols + ax, cy * cols + cx, by * cols + bx)
  }
  for (let y = 0; y < rows - 1; y += TILE) {
    for (let x = 0; x < cols - 1; x += TILE) {
      split(x, y, x + TILE, y + TILE, x + TILE, y)
      split(x + TILE, y + TILE, x, y, x, y + TILE)
    }
  }
  return top
}

export function groundFlatness(ground: Surface): number {
  let flatness = FLATNESS
  while (triangulate(ground, flatness).length > 3 * MOST_TRIANGLES) flatness *= 1.25
  return flatness
}

/** Closed solid from the surface down to z = 0, true to the surface within about `flatness` mm. */
export function terrainMesh(ground: Surface, flatness: number): Mesh {
  const { cols, rows, size, z } = ground
  const top = triangulate(ground, flatness)
  const used = new Int32Array(cols * rows).fill(-1)
  for (const v of top) used[v] = 0
  const points: number[] = []
  used.forEach((u, v) => {
    if (u < 0) return
    used[v] = points.length / 3
    points.push(((v % cols) / (cols - 1)) * size[0], (Math.floor(v / cols) / (rows - 1)) * size[1], z[v])
  })
  const rim: number[] = []
  const border = (v: number) => used[v] >= 0 && rim.push(used[v])
  for (let c = 0; c < cols; c++) border(c)
  for (let r = 1; r < rows; r++) border(r * cols + cols - 1)
  for (let c = cols - 2; c >= 0; c--) border((rows - 1) * cols + c)
  for (let r = rows - 2; r > 0; r--) border(r * cols)

  const foot = points.length / 3
  for (const v of rim) points.push(points[v * 3], points[v * 3 + 1], 0)
  const centre = points.length / 3
  points.push(size[0] / 2, size[1] / 2, 0)
  const indices = new Uint32Array(top.length + rim.length * 9)
  top.forEach((v, i) => (indices[i] = used[v]))
  rim.forEach((v, i) => {
    const j = (i + 1) % rim.length
    indices.set([v, foot + i, foot + j, v, foot + j, rim[j], centre, foot + j, foot + i], top.length + i * 9)
  })
  return { positions: Float32Array.from(points), indices }
}
