import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { placeOnBed } from '../src/core/bed'
import { write3mf } from '../src/core/3mf'
import type { Dialect, Part, Role } from '../src/core/types'
import { installed, OUT, slice, type Slicer } from './slicers'

function box(x: number, y: number, z: number, w: number, d: number, h: number) {
  const positions = new Float32Array(24)
  for (let i = 0; i < 8; i++) positions.set([x + (i & 1) * w, y + ((i >> 1) & 1) * d, z + (i >> 2) * h], i * 3)
  const indices = new Uint32Array([
    0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
  ])
  return { positions, indices }
}

const part = (role: Role, toolId: number, mesh: Part['mesh']): Part => ({ role, name: role, toolId, mesh })
const blocks = (side: number) => {
  const half = side / 2
  return [
    part('terrain', 1, box(0, 0, 0, side, side, 2)),
    part('water', 2, box(0, 0, 2, half, half, 1)),
    part('road', 3, box(half, 0, 2, half, half, 1)),
    part('building', 4, box(0, half, 2, half, half, 2)),
  ]
}
/** Small, and the largest square we recommend for the printers in slicers.ts. */
const SIDES: Record<Dialect, number[]> = { bambu: [40, 208], prusa: [40, 202] }
const colors = ['#C8B48C', '#3C82C8', '#505050', '#F0F0F0']

// Launches real slicer apps, which can raise crash dialogs. Run on purpose: npm run test:slicers
describe.runIf(process.env.SLICERS)('four colored blocks keep their filaments', () => {
  const file = (d: Dialect, side: number) => join(OUT, `blocks-${d}-${side}.3mf`)
  beforeAll(() => {
    mkdirSync(OUT, { recursive: true })
    for (const d of ['bambu', 'prusa'] as const) {
      for (const side of SIDES[d]) {
        writeFileSync(file(d, side), write3mf(blocks(side), { title: 'blocks & "co"', attribution: ['test'] }, d, placeOnBed(d, [side, side])))
      }
    }
  })
  // Orca is left out: the 2.3.2-rc2 command line crashes on any file, its own samples included.
  const cases = (['bambu', 'prusa'] satisfies Slicer[]).flatMap((slicer) => SIDES[slicer].map((side) => [slicer, side] as const))
  for (const [slicer, side] of cases) {
    it.skipIf(!installed(slicer)).concurrent(`${slicer} ${side} mm`, async () => {
      const result = await slice(slicer, file(slicer, side), colors)
      expect(result.toolsUsed, result.log.slice(-1500)).toEqual([1, 2, 3, 4])
    }, 120_000)
  }
})
