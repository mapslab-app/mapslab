import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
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
const parts = [
  part('terrain', 1, box(0, 0, 0, 40, 40, 2)),
  part('water', 2, box(0, 0, 2, 20, 20, 1)),
  part('road', 3, box(20, 0, 2, 20, 20, 1)),
  part('building', 4, box(0, 20, 2, 20, 20, 6)),
]
const colors = ['#C8B48C', '#3C82C8', '#505050', '#F0F0F0']

// Launches real slicer apps, which can raise crash dialogs. Run on purpose: npm run test:slicers
describe.runIf(process.env.SLICERS)('four colored blocks keep their filaments', () => {
  const file = (d: Dialect) => join(OUT, `blocks-${d}.3mf`)
  beforeAll(() => {
    mkdirSync(OUT, { recursive: true })
    for (const d of ['bambu', 'prusa'] as const) {
      writeFileSync(file(d), write3mf(parts, { title: 'blocks & "co"', attribution: ['test'] }, d, [100, 100]))
    }
  })
  // Orca is left out: the 2.3.2-rc2 command line crashes on any file, its own samples included.
  const cases: [Slicer, Dialect][] = [['bambu', 'bambu'], ['prusa', 'prusa']]
  for (const [slicer, dialect] of cases) {
    it.skipIf(!installed(slicer)).concurrent(slicer, async () => {
      const result = await slice(slicer, file(dialect), colors)
      expect(result.toolsUsed, result.log.slice(-1500)).toEqual([1, 2, 3, 4])
    }, 120_000)
  }
})
