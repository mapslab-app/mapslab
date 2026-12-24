import { expect, it } from 'vitest'
import { Arena } from '../src/core/layers'
import { describePlace, labelSolid, layoutLabel } from '../src/core/label'
import { fonts, manifold } from './helpers'

const detail = describePlace([-73.985, 40.7484], 9615)

it('writes coordinates with their hemisphere', () => {
  expect(detail).toBe('40.7484° N  73.9850° W   1:9,615')
})

it('keeps the lettering on the wall at any width', () => {
  for (const width of [60, 120, 208, 400]) {
    for (const title of ['Innsbruck', 'Łódź', 'Αθήνα', 'Москва', 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch', '']) {
      const { rings, band, missing } = layoutLabel(fonts, { title, detail }, width)
      expect(missing).toBe('')
      const points = rings.flat()
      expect(Math.min(...points.map((p) => p[0]))).toBeGreaterThan(4)
      expect(Math.max(...points.map((p) => p[0]))).toBeLessThan(width - 4)
      expect(Math.min(...points.map((p) => p[1]))).toBeGreaterThan(0)
      expect(Math.max(...points.map((p) => p[1]))).toBeLessThan(band)
    }
  }
})

it('reports characters it cannot print', () => {
  expect(layoutLabel(fonts, { title: '東京', detail }, 208).missing).toBe('東京')
})

it('raises, engraves or sets the letters flush without gaps or overlaps', async () => {
  const wasm = await manifold()
  const arena = new Arena()
  const { rings, band } = layoutLabel(fonts, { title: 'Åg8', detail: '' }, 60)
  const wall = wasm.Manifold.cube([60, 10, band])
  for (const raise of [-1, -0.4, 0, 0.1, 1]) {
    const { solid, cut } = labelSolid(wasm, arena, rings, raise)
    const rest = wall.subtract(cut)
    expect(rest.intersect(solid).volume(), `overlap at ${raise}`).toBeLessThan(1e-3)
    expect(solid.boundingBox().min[1]).toBeCloseTo(-raise, 5)
    // Together they are the wall, plus the raised letters or minus the engraved ones.
    const lettersArea = wasm.CrossSection.nonZero(rings).area()
    expect(rest.volume() + solid.volume()).toBeCloseTo(wall.volume() + raise * lettersArea, 1)
  }
  arena.free()
})
