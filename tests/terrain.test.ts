import { expect, it } from 'vitest'
import { solidOf } from '../src/core/blocks'
import { eroded, gridSize, terrainMesh } from '../src/core/terrain'
import { manifold } from './helpers'

it('digs sideways into a cliff but leaves flat ground alone', () => {
  // 11 x 3 points, 1 mm apart: flat at 2 mm, then a cliff up to 20 mm.
  const z = Float32Array.from({ length: 33 }, (_, i) => (i % 11 < 5 ? 2 : 20))
  const core = eroded({ cols: 11, rows: 3, size: [10, 2], z }, 2)
  expect([...core.z.slice(0, 11)]).toEqual([2, 2, 2, 2, 2, 2, 2, 20, 20, 20, 20])
})

it('follows the ground within the given flatness, in one closed piece', async () => {
  const [cols, rows] = gridSize([60, 40], 0.3)
  const z = Float32Array.from({ length: cols * rows }, (_, i) => 5 + Math.sin((i % cols) / 9) * Math.cos(Math.floor(i / cols) / 7))
  const ground = { cols, rows, size: [60, 40] as [number, number], z }
  const wasm = await manifold()
  const triangles = [0.01, 0.1].map((flatness) => {
    const mesh = terrainMesh(ground, flatness)
    const solid = solidOf(wasm, mesh)
    expect(solid.status()).toBe('NoError')
    expect(solid.genus()).toBe(0)
    // The ground averages 5 mm to within the error allowed.
    const exact = z.reduce((sum, h) => sum + h, 0) / z.length
    expect(Math.abs(solid.volume() / 2400 - exact)).toBeLessThan(flatness)
    return mesh.indices.length / 3
  })
  expect(triangles[0]).toBeGreaterThan(3 * triangles[1])
  expect(triangles[0]).toBeLessThan(2 * cols * rows)
})
