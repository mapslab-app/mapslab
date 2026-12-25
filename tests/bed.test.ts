import { expect, it } from 'vitest'
import { placeOnBed } from '../src/core/bed'

it('centers small models', () => {
  expect(placeOnBed('bambu', [60, 60])).toEqual([98, 98])
  expect(placeOnBed('prusa', [100, 60])).toEqual([75, 75])
})

it('keeps the sizes we recommend on the bed, clear of the prime tower and the cutter corner', () => {
  for (const [dialect, size, bed, tower] of [
    ['bambu', 208, [256, 256], 42], ['bambu', 234, [256, 256], 0], ['prusa', 202, [250, 210], 0], ['prusa', 204, [250, 210], 0],
  ] as const) {
    const [x, y] = placeOnBed(dialect, [size, size])
    expect(y).toBeGreaterThanOrEqual(3)
    expect(x + size).toBeLessThanOrEqual(bed[0] - 3)
    expect(y + size + tower).toBeLessThanOrEqual(bed[1] - 3)
    if (dialect === 'bambu') expect(x).toBeGreaterThan(18)
  }
})

it('leaves equal space around a model that is almost as deep as the bed', () => {
  expect(placeOnBed('bambu', [300, 318])[1]).toBe(1)
})

it('stays inside the strip both H2D nozzles reach', () => {
  const [x] = placeOnBed('bambu', [264, 264])
  expect(x).toBeGreaterThanOrEqual(25)
  expect(x + 264).toBeLessThanOrEqual(325)
})
