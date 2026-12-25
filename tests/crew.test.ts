import { expect, it } from 'vitest'
import { crewSize, share } from '../src/core/crew'

it('gives every job to one worker, evenly', () => {
  const sizes = [5, 90, 10, 40, 30, 20, 5]
  const hands = share(sizes, 3)
  expect(hands.flat().sort()).toEqual([0, 1, 2, 3, 4, 5, 6])
  const loads = hands.map((jobs) => jobs.reduce((sum, i) => sum + sizes[i], 0))
  expect(Math.max(...loads)).toBe(90)
  expect(Math.min(...loads)).toBeGreaterThanOrEqual(50)
  expect(share([1], 4)).toEqual([[0]])
  expect(share([], 4)).toEqual([])
})

it('sizes the crew to the device', () => {
  expect(crewSize({ hardwareConcurrency: 14, deviceMemory: 8 })).toBe(8)
  expect(crewSize({ hardwareConcurrency: 8, deviceMemory: 2 })).toBe(2)
  expect(crewSize({ hardwareConcurrency: 1 })).toBe(1)
  expect(crewSize({ hardwareConcurrency: 6 }, 3)).toBe(3)
  // Safari and Firefox do not tell the memory.
  expect(crewSize({ hardwareConcurrency: 4 })).toBe(3)
})
