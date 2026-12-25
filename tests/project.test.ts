import { expect, it } from 'vitest'
import { columnOf, corners, featureZoom, hasBuildings, onMap, tileCount, tilesCovering, type Frame } from '../src/core/project'

const frame = (lat: number, groundWidth: number, rotation = 0): Frame => ({ center: [8, lat], rotation, size: [200, 200], groundWidth })

/** Great-circle distance in metres. */
function distance([aLon, aLat]: [number, number], [bLon, bLat]: [number, number]) {
  const r = Math.PI / 180
  const h = Math.sin(((bLat - aLat) * r) / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLon - aLon) * r) / 2) ** 2
  return 2 * 6378137 * Math.asin(Math.sqrt(h))
}

it('keeps real distances within 2% up to 100 km', () => {
  for (const lat of [0, 46, -33, 62]) {
    for (const ground of [500, 20_000, 100_000]) {
      const [a, b, c, d] = corners(frame(lat, ground, 20))
      for (const [p, q] of [[a, b], [b, c], [c, d], [d, a]]) {
        expect(Math.abs(distance(p, q) / ground - 1), `${lat}° ${ground} m`).toBeLessThan(0.02)
      }
    }
  }
})

it('limits the download at every size', () => {
  for (const lat of [0, 46, 70]) {
    for (const ground of [300, 10_000, 20_000, 50_000, 100_000]) {
      const f = frame(lat, ground, 45)
      expect(tilesCovering(f, featureZoom(f)).length).toBeLessThanOrEqual(90)
    }
  }
  expect(hasBuildings(frame(46, 20_000))).toBe(true)
  expect(hasBuildings(frame(46, 100_000))).toBe(false)
})

it('counts the tiles it would list, and copes with frames near the pole', () => {
  for (const lat of [0, 46, 70]) {
    for (const z of [6, 10, 12]) expect(tileCount(frame(lat, 20_000, 30), z)).toBe(tilesCovering(frame(lat, 20_000, 30), z).length)
  }
  const polar: Frame = { center: [8, 85], rotation: 45, size: [50, 1000], groundWidth: 100_000 }
  expect(tileCount(polar, 14)).toBeGreaterThan(1e6)
  expect(featureZoom(polar)).toBeGreaterThanOrEqual(6)
})

it('wraps around the 180th meridian', () => {
  expect(onMap([190, 10])).toEqual([-170, 10])
  expect(onMap([-541, -89])).toEqual([179, -85])
  expect(onMap([180, 0])).toEqual([180, 0])
  const tiles = tilesCovering({ ...frame(-17, 20_000), center: [179.99, -17] }, 12)
  const columns = new Set(tiles.map(columnOf))
  expect(columns).toContain(0)
  expect(columns).toContain(4095)
  expect(Math.min(...columns)).toBeGreaterThanOrEqual(0)
})
