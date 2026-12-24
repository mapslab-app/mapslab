import type { Ring } from '../sources/source'

/** Skins the satellite map can fill, in the order of SKINS. Codes in the tiles count from 1 in this order. */
export const COVERS = ['ice', 'forest', 'rock', 'grass'] as const
export type Cover = (typeof COVERS)[number]

/** Share of each cover around every grid point, 0 to 1. Row 0 is at the front edge. */
export type CoverGrid = { cols: number; rows: number; share: Record<Cover, Float32Array> }

/** Outlines of the area where `value` is at least one half. Outer rings run counterclockwise, holes clockwise. */
export function outline(value: Float32Array, cols: number, rows: number, size: [number, number]): Ring[] {
  const [dx, dy] = [size[0] / (cols - 1), size[1] / (rows - 1)]
  // A border of zeros closes every outline.
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= cols || y >= rows ? 0 : value[y * cols + x])
  const id = (x: number, y: number, upright: boolean) => 2 * ((y + 1) * (cols + 2) + x + 1) + (upright ? 1 : 0)
  const next = new Map<number, number>()
  const points = new Map<number, [number, number]>()

  const cross = (x: number, y: number, upright: boolean): number => {
    const key = id(x, y, upright)
    if (!points.has(key)) {
      const [a, b] = [at(x, y), upright ? at(x, y + 1) : at(x + 1, y)]
      const t = (0.5 - a) / (b - a)
      points.set(key, upright ? [x * dx, (y + t) * dy] : [(x + t) * dx, y * dy])
    }
    return key
  }

  for (let y = -1; y < rows; y++) {
    for (let x = -1; x < cols; x++) {
      const inside = [at(x, y) >= 0.5, at(x + 1, y) >= 0.5, at(x + 1, y + 1) >= 0.5, at(x, y + 1) >= 0.5]
      if (inside.every((v) => v === inside[0])) continue
      const side = [
        () => cross(x, y, false), () => cross(x + 1, y, true), () => cross(x, y + 1, false), () => cross(x, y, true),
      ]
      // Walk counterclockwise. Where a run of inside corners ends, the outline goes back to where the run began.
      for (let i = 0; i < 4; i++) {
        if (!inside[i] || inside[(i + 1) % 4]) continue
        let first = i
        while (inside[(first + 3) % 4]) first = (first + 3) % 4
        next.set(side[i](), side[(first + 3) % 4]())
      }
    }
  }

  const rings: Ring[] = []
  for (const start of next.keys()) {
    const ring: Ring = []
    for (let key: number | undefined = start; key !== undefined && next.has(key);) {
      ring.push(points.get(key)!)
      const following: number = next.get(key)!
      next.delete(key)
      key = following
    }
    if (ring.length > 2) rings.push(ring)
  }
  return rings
}
