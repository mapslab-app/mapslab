import { expect, it } from 'vitest'
import { describePlace, layoutLabel } from '../src/core/label'
import { fonts } from './helpers'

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
