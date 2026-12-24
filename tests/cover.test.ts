import { expect, it } from 'vitest'
import { outline } from '../src/core/cover'
import type { Ring } from '../src/sources/source'

const area = (ring: Ring) => ring.reduce((sum, [x, y], i) => {
  const [nx, ny] = ring[(i + 1) % ring.length]
  return sum + (x * ny - nx * y) / 2
}, 0)
const grid = (rows: string[]) => new Float32Array(rows.reverse().join('').split('').map(Number))

it('outlines a block with a hole in the right directions', () => {
  const rings = outline(grid(['11111', '11111', '11011', '11111', '11111']), 5, 5, [4, 4])
  const areas = rings.map(area).sort((a, b) => a - b)
  expect(areas).toHaveLength(2)
  expect(areas[0]).toBeCloseTo(-0.5)
  expect(areas[1]).toBeGreaterThan(16)
})

it('keeps blocks that touch at a corner apart', () => {
  const rings = outline(grid(['0011', '0011', '1100', '1100']), 4, 4, [3, 3])
  expect(rings).toHaveLength(2)
  for (const ring of rings) expect(area(ring)).toBeGreaterThan(0)
})

it('returns nothing for empty land', () => expect(outline(new Float32Array(9), 3, 3, [2, 2])).toEqual([]))
