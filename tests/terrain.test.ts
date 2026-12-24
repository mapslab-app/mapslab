import { expect, it } from 'vitest'
import { eroded } from '../src/core/terrain'

it('digs sideways into a cliff but leaves flat ground alone', () => {
  // 11 x 3 points, 1 mm apart: flat at 2 mm, then a cliff up to 20 mm.
  const z = Float32Array.from({ length: 33 }, (_, i) => (i % 11 < 5 ? 2 : 20))
  const core = eroded({ cols: 11, rows: 3, size: [10, 2], z }, 2)
  expect([...core.z.slice(0, 11)]).toEqual([2, 2, 2, 2, 2, 2, 2, 20, 20, 20, 20])
})
