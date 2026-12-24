import { expect, it } from 'vitest'
import { swapEstimate } from '../src/core/printability'
import type { Part } from '../src/core/types'

/** A sliver spanning z0..z1 is enough: only heights matter here. */
const span = (toolId: number, z0: number, z1: number): Part => ({
  role: 'terrain', name: '', toolId,
  mesh: { positions: new Float32Array([0, 0, z0, 1, 0, z0, 0, 0, z1]), indices: new Uint32Array([0, 1, 2]) },
})

it('counts one change for one color on top of another', () => {
  expect(swapEstimate([span(1, 0, 2), span(2, 2, 4)], 0.2)).toBe(1)
})
it('counts one change per layer for two colors side by side', () => {
  expect(swapEstimate([span(1, 0, 2), span(2, 0, 2)], 0.2)).toBe(10)
})
it('needs no change for a single color', () => {
  expect(swapEstimate([span(1, 0, 2), span(1, 1, 4)], 0.2)).toBe(0)
})
