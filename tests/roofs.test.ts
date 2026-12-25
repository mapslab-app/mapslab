import { expect, it } from 'vitest'
import { FEATURE, FINE } from '../src/core/fine'
import { Arena, layoutAreas } from '../src/core/layers'
import { guessRoofs, roofRange, type Roof } from '../src/core/roofs'
import { solidOf } from '../src/core/blocks'
import { buildSolids } from '../src/core/solids'
import { ROLES, type Role } from '../src/core/types'
import type { Building, Ring } from '../src/sources/source'
import { manifold } from './helpers'

/** 200 mm for 500 m of ground. */
const k = 0.4

/** A block in metres around a center in mm, turned by `degrees`. */
function block(width: number, depth: number, height = 6, center: [number, number] = [100, 100], degrees = 0): Building {
  return outline([[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]], height, center, degrees)
}
function outline(ring: Ring, height = 6, [cx, cy]: [number, number] = [100, 100], degrees = 0): Building {
  const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
  return { height, rings: [ring.map(([x, y]) => [cx + k * (x * c - y * s), cy + k * (x * s + y * c)])] }
}
const roofsOn = (...buildings: Building[]): Roof[] => [...guessRoofs(buildings, {
  mmPerMeter: k, buildingScale: 1, clip: (ring) => [ring],
}).values()].flat()
const direction = ({ along: [x, y] }: Roof) => ((Math.atan2(y, x) * 180) / Math.PI + 180) % 180

async function solid(buildings: Building[], roofs: boolean) {
  const wasm = await manifold()
  const arena = new Arena()
  const none = { water: [], ice: [], rock: [], forest: [], grass: [], town: [], streams: [], roads: [] }
  const all = <T>(value: T) => Object.fromEntries(ROLES.map((role) => [role, value])) as Record<Role, T>
  const areas = layoutAreas(wasm, arena, { ...none, buildings }, {
    fineness: FINE, size: [200, 200], rim: 1.26, mmPerMeter: k, enabled: all(true),
    buildingScale: 1, roofs, cover: null, detailed: null, bridges: false,
  })
  const ground = { cols: 21, rows: 21, size: [200, 200] as [number, number], z: new Float32Array(441).fill(2) }
  const { building: mesh } = await buildSolids(wasm, arena, ground, areas, null, { buildings: [], bridges: [] }, {
    fineness: FINE, inlays: all({ depth: 0.6, raise: 0 }), embed: 0.6,
  })
  const building = arena.keep(solidOf(wasm, mesh!))
  const { min, max } = building.boundingBox()
  /** Share of each layer above the walls that is as wide as the finest feature. */
  const printable = []
  for (let z = 4.5; z < max[2]; z += 0.2) {
    const slice = arena.keep(building.slice(z))
    const wide = arena.keep(arena.keep(slice.offset(-0.09, 'Miter', 2)).offset(0.09, 'Miter', 2))
    printable.push(wide.area() / slice.area())
  }
  const result = { status: building.status(), volume: building.volume(), min, max, printable }
  arena.free()
  return result
}

it('puts the ridge along the longer side', () => {
  const [roof] = roofsOn(block(8, 12))
  expect(direction(roof)).toBeCloseTo(90)
  expect(roof).toMatchObject({ rise: expect.closeTo(1.2), ridge: FEATURE })
  expect(roof.halfLength).toBeCloseTo(6 * k)
  expect(roof.halfWidth).toBeCloseTo(4 * k)
})

it('follows a rotated house', () => {
  const [roof] = roofsOn(block(12, 8, 6, [100, 100], 30))
  expect(direction(roof)).toBeCloseTo(30)
  expect(roof.halfWidth).toBeCloseTo(4 * k)
})

it('leaves large, tall, tiny and complex buildings flat', () => {
  const large = block(20, 30)
  const tall = block(8, 12, 20)
  const garage = block(3, 6)
  const lShape = outline([[-6, -6], [6, -6], [6, 0], [0, 0], [0, 6], [-6, 6]])
  const courtyard = { ...block(12, 14), rings: [...block(12, 14).rings, block(4, 4).rings[0].toReversed()] }
  for (const building of [large, tall, garage, lShape, courtyard]) expect(roofsOn(building)).toEqual([])
})

it('runs the ridge along a row of houses, but not along one garage', () => {
  const row = [0, 1, 2].map((i) => block(6, 10, 6, [100 + i * 6 * k, 100]))
  expect(roofsOn(...row).map(direction)).toEqual([0, 0, 0].map((d) => expect.closeTo(d)))
  expect(direction(roofsOn(block(6, 10), block(3, 6, 3, [100 + 4.5 * k, 100]))[0])).toBeCloseTo(90)
})

it('keeps one roof for a house that two map tiles share', () => {
  expect(roofsOn(block(8, 12), block(8, 12), block(8, 7))).toHaveLength(1)
})

it('adds the roof on top of the mapped height', async () => {
  const flat = await solid([block(8, 12, 6, [100, 100], 20)], false)
  const pitched = await solid([block(8, 12, 6, [100, 100], 20)], true)
  expect(pitched.status).toBe('NoError')
  expect(flat.max[2]).toBeCloseTo(4.4)
  expect(pitched.max[2]).toBeCloseTo(4.4 + 1.2)
  const [width, length, rise] = [8 * k, 12 * k, 1.2]
  expect(pitched.volume - flat.volume).toBeCloseTo((length * rise * (width + FEATURE)) / 2, 2)
  expect(Math.min(...pitched.printable)).toBeGreaterThan(0.99)
})

it('ends the roof where the frame cuts the house', async () => {
  // 5 of 12 metres are left inside the border, wide side to the front.
  const { min, max, status, printable } = await solid([block(8, 12, 6, [100, 1.26 - k])], true)
  expect(status).toBe('NoError')
  expect(min[1]).toBeGreaterThanOrEqual(1.259)
  expect(max[2]).toBeGreaterThan(4.6)
  expect(Math.min(...printable)).toBeGreaterThan(0.99)
})

it('skips roofs too low to see', () => {
  expect(roofRange(208, 1)).toBeGreaterThan(4000)
  expect(roofRange(208, 1)).toBeLessThan(4500)
  expect(roofRange(208, 0.5)).toBeLessThan(roofRange(208, 1))
})
