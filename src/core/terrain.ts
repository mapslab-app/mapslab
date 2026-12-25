import type { HeightGrid } from '../sources/source'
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

/** Closed solid from the surface down to z = 0. */
export function terrainMesh({ cols, rows, size, z }: Surface): Mesh {
  const rim: number[] = []
  for (let c = 0; c < cols; c++) rim.push(c)
  for (let r = 1; r < rows; r++) rim.push(r * cols + cols - 1)
  for (let c = cols - 2; c >= 0; c--) rim.push((rows - 1) * cols + c)
  for (let r = rows - 2; r > 0; r--) rim.push(r * cols)

  const top = cols * rows
  const centre = top + rim.length
  const positions = new Float32Array((centre + 1) * 3)
  for (let i = 0; i < top; i++) {
    positions[i * 3] = ((i % cols) / (cols - 1)) * size[0]
    positions[i * 3 + 1] = (Math.floor(i / cols) / (rows - 1)) * size[1]
    positions[i * 3 + 2] = z[i]
  }
  rim.forEach((v, i) => positions.set([positions[v * 3], positions[v * 3 + 1], 0], (top + i) * 3))
  positions.set([size[0] / 2, size[1] / 2, 0], centre * 3)

  const indices = new Uint32Array(((cols - 1) * (rows - 1) * 2 + rim.length * 3) * 3)
  let n = 0
  const triangle = (a: number, b: number, c: number) => {
    indices[n++] = a
    indices[n++] = b
    indices[n++] = c
  }
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c
      triangle(i, i + 1, i + cols + 1)
      triangle(i, i + cols + 1, i + cols)
    }
  }
  rim.forEach((v, i) => {
    const j = (i + 1) % rim.length
    triangle(v, top + i, top + j)
    triangle(v, top + j, rim[j])
    triangle(centre, top + j, top + i)
  })
  return { positions, indices }
}
