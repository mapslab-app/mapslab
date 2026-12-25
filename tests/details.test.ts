import { afterAll, beforeAll, expect, it } from 'vitest'
import draco3d from 'draco3dgltf'
import type { Manifold, ManifoldToplevel } from 'manifold-3d'
import { solidOf } from '../src/core/blocks'
import { weld } from '../src/sources/tiles3d'
import { bridgeDecks } from '../src/core/bridges'
import { detailedBuildings, roofPatches } from '../src/core/details'
import { Arena } from '../src/core/layers'
import { once } from '../src/core/once'
import { ROOF_SHAPES } from '../src/core/shapes'
import type { Surface } from '../src/core/terrain'
import { details, type BuildingMesh, type Details } from '../src/sources/details'
import { checkPlace } from './place'
import { cached, manifold, settings } from './helpers'

let wasm: ManifoldToplevel
const arena = new Arena()
beforeAll(async () => void (wasm = await manifold()))
afterAll(() => arena.free())

const flat = (z: number): Surface => ({ cols: 51, rows: 51, size: [50, 50], z: new Float32Array(51 * 51).fill(z) })
const build = (source: Partial<Details>) => ({ solids: detailedBuildings(
  wasm, { name: '', attribution: [], meshes: [], parts: [], datum: 'sea', ...source },
  { cols: 51, rows: 51, meters: flat(400).z }, flat(3),
  { mmPerMeter: 0.5, buildingScale: 1, embed: 0.6, raise: 0.2, rotation: 0 },
).shapes.map((shape) => arena.keep(solidOf(wasm, shape))) })

/** A gabled house without a floor or walls, as surveys deliver it: only two roof planes, with copies of every corner. */
const roof = (base: number): BuildingMesh => ({
  points: Float64Array.from([
    10, 10, base + 6, 20, 10, base + 6, 20, 13, base + 10, 10, 13, base + 10,
    10, 13, base + 10, 20, 13, base + 10, 20, 16, base + 6, 10, 16, base + 6,
  ]),
  triangles: Uint32Array.from([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
})

it('closes a roof that has no walls', () => {
  expect(roofPatches(roof(400))).toMatchObject([{ area: 60 }])
  const [house] = build({ meshes: [roof(400)] }).solids
  expect(house.status()).toBe('NoError')
  const { min, max } = house.boundingBox()
  expect(max[2]).toBeCloseTo(3 + 10 * 0.5, 3)
  expect(min[2]).toBeCloseTo(2.4, 3)
  expect(house.volume()).toBeCloseTo(60 * (0.6 + 4), 1)
})

it('splits a roof that winds over itself', () => {
  // A ramp of eight quarter turns, twice around the same square.
  const ring = [[0, 0], [10, 0], [10, 10], [0, 10]]
  const points: number[] = []
  const triangles: number[] = []
  for (let i = 0; i <= 8; i++) {
    const [x, y] = ring[i % 4]
    points.push(10 + x, 10 + y, 405 + i, 12 + x * 0.6, 12 + y * 0.6, 405 + i)
    if (i < 8) triangles.push(2 * i, 2 * i + 2, 2 * i + 1, 2 * i + 1, 2 * i + 2, 2 * i + 3)
  }
  const ramp = { points: Float64Array.from([...points, 10, 10, 400]), triangles: Uint32Array.from(triangles) }
  expect(roofPatches(ramp).length).toBeGreaterThan(1)
  for (const solid of build({ meshes: [ramp] }).solids) {
    const { min, max } = solid.boundingBox()
    const box = wasm.Manifold.cube([40, 40, max[2] - min[2] + 2]).translate(0, 0, min[2] - 1)
    expect(solid.intersect(box).volume()).toBeCloseTo(solid.volume(), 2)
    expect(box.subtract(solid).volume()).toBeCloseTo(box.volume() - solid.volume(), 2)
    expect(solid.slice(3).area()).toBeLessThanOrEqual(100 - 36 + 0.01)
    expect(solid.volume()).toBeLessThanOrEqual(64 * (max[2] - min[2]) + 0.01)
  }
})

it('finds the sea level under heights that count from the ellipsoid', () => {
  const walls: BuildingMesh = { points: Float64Array.from([...roof(447).points, 10, 10, 447]), triangles: roof(0).triangles }
  const [house] = build({ meshes: [walls], datum: 'ellipsoid' }).solids
  expect(house.boundingBox().max[2]).toBeCloseTo(8, 3)
})

it('builds every roof shape within its height', () => {
  const rings: [number, number][][] = [[[10, 10], [22, 10], [22, 18], [10, 18]]]
  for (const shape of ROOF_SHAPES) {
    const [solid] = build({ parts: [{ rings, bottom: 0, top: 20, roof: { shape, height: 8, across: false } }] }).solids
    expect(solid.status(), shape).toBe('NoError')
    expect(solid.boundingBox().max[2], shape).toBeCloseTo(13, 1)
    const full = 96 * 10.6
    if (shape !== 'flat') expect(solid.volume(), shape).toBeLessThan(full)
    expect(solid.volume(), shape).toBeGreaterThan(full * 0.5)
  }
})

it('lets a sloped roof fall toward its compass direction', () => {
  const rings: [number, number][][] = [[[10, 10], [20, 10], [20, 20], [10, 20]]]
  const [solid] = build({ parts: [{ rings, bottom: 0, top: 10, roof: { shape: 'skillion', height: 8, direction: 90, across: false } }] }).solids
  const half = (x: number) => solid.intersect(wasm.Manifold.cube([5, 10, 50]).translate(x, 10, 0)).volume()
  expect(half(10)).toBeGreaterThan(half(15) * 1.4)
})

it('spans a valley with a deck, and fills a gap too low to print', () => {
  const valley = (depth: number): Surface => {
    const ground = flat(10)
    return { ...ground, z: ground.z.map((z, i) => (i % 51 > 10 && i % 51 < 40 ? z - depth : z)) }
  }
  const area = wasm.CrossSection.square([34, 2]).translate(8, 24)
  const o = { mmPerMeter: 0.3, raise: 0.2, embed: 0.6 }
  const under = (solids: Manifold[], x: number) =>
    wasm.Manifold.union(solids).intersect(wasm.Manifold.cube([1, 2, 5]).translate(x, 24, 4)).volume()
  const high = bridgeDecks(wasm, arena, area, valley(8), o)
  const { max } = wasm.Manifold.union(high).boundingBox()
  expect(max[2]).toBeCloseTo(10.2, 3)
  expect(high).toHaveLength(3)
  expect(under(high, 14)).toBe(0)
  const low = bridgeDecks(wasm, arena, area, valley(0.6), o)
  expect(low).toHaveLength(1)
  expect(under(low, 14)).toBeGreaterThan(0)
})

it('keeps the survey next to water, and leaves it at a border', async () => {
  const source = details(once(() => draco3d.createDecoderModule({})), cached)
  const name = async (center: [number, number], ground: number) => (await source.load(settings(center, ground, 180).frame))?.name
  expect(await Promise.all([
    name([4.487, 51.909], 400), // Rotterdam, on the river
    name([8.3105, 47.0505], 600), // Lucerne, on the lake
    name([7.5895, 47.5900], 1200), // Basel, reaching into Germany and France
    name([9.1758, 47.6560], 600), // Constance and Kreuzlingen
  ])).toEqual(['3DBAG', 'swissBUILDINGS3D', 'Overture', 'Overture'])
}, 60_000)

it('keeps the survey when Overture does not answer', async () => {
  const get: typeof cached = async (url, signal) => {
    if (url.includes('overturemaps')) throw new Error('offline')
    return cached(url, signal)
  }
  const found = await details(once(() => draco3d.createDecoderModule({})), get).load(settings([8.3105, 47.0505], 600, 180).frame)
  expect(found?.name).toBe('swissBUILDINGS3D')
}, 30_000)

it('does not follow a survey to another site', async () => {
  const get: typeof cached = async () => new TextEncoder().encode(JSON.stringify({
    root: { boundingVolume: { region: [-4, -2, 4, 2, 0, 0] }, content: { uri: 'https://example.com/a.b3dm' } },
  }))
  await expect(details(once(() => draco3d.createDecoderModule({})), get).load(settings([8.3105, 47.0505], 600, 180).frame)).rejects.toThrow('another site')
})

checkPlace('zurich', 15, ['water', 'road', 'building'], 450, { detail: true }, details(once(() => draco3d.createDecoderModule({})), cached))

it('joins only the corners that are exactly the same', () => {
  const { first, corner } = weld(Float64Array.from([1, 2, 3, 4, 5, 6, 1, 2, 3, 1, 2, 3.0000000001, 4, 5, 6]))
  expect([...first]).toEqual([0, 1, 3])
  expect([...corner]).toEqual([0, 1, 0, 2, 1])
  expect(weld(new Float32Array())).toEqual({ first: new Uint32Array(), corner: new Uint32Array() })
})
