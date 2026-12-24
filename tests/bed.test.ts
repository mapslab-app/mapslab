import { expect, it } from 'vitest'
import { fitBed, type Printer, type Rect } from '../src/core/bed'
import list from '../src/data/printers.json'

const printers = list as unknown as Printer[]
const byName = (name: string) => printers.find((p) => p.name === name)!
const hits = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

it('keeps every printer clear of its keep-out zones and tower', () => {
  for (const printer of printers) {
    for (const filaments of [1, 5]) {
      for (const aspect of [1, printer.bed[0] / printer.bed[1]]) {
        const { origin: [x, y], size: [w, h], tower } = fitBed(printer, { aspect, filaments, nozzlesUsed: printer.nozzles })
        const model: Rect = [x, y, x + w, y + h]
        expect(w, printer.name).toBeGreaterThan(25)
        expect(x >= 0 && y >= 0 && x + w <= printer.bed[0] && y + h <= printer.bed[1], printer.name).toBe(true)
        for (const zone of [...(printer.keepOut ?? []), ...(tower ? [tower] : [])]) {
          expect(hits(model, zone), printer.name).toBe(false)
        }
        for (const zone of printer.keepOut ?? []) if (tower) expect(hits(tower, zone), `${printer.name} tower`).toBe(false)
      }
    }
  }
})

it('never offers the full 256 mm on a P1S', () => {
  const single = fitBed(byName('Bambu Lab P1S'), { aspect: 1, filaments: 1, nozzlesUsed: 1 })
  expect(single.size[0]).toBeLessThanOrEqual(238)
  const multi = fitBed(byName('Bambu Lab P1S'), { aspect: 1, filaments: 5, nozzlesUsed: 1 })
  expect(multi.size[0]).toBeLessThan(single.size[0])
})

it('stays inside the strip both H2D nozzles reach', () => {
  const { origin, size } = fitBed(byName('Bambu Lab H2D'), { aspect: 1, filaments: 4, nozzlesUsed: 2 })
  expect(origin[0]).toBeGreaterThanOrEqual(25)
  expect(origin[0] + size[0]).toBeLessThanOrEqual(325)
})
