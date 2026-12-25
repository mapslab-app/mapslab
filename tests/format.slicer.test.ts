import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { write3mf } from '../src/core/3mf'
import type { Part, Role } from '../src/core/types'
import { manifold } from './helpers'
import { installed, OUT, prusaParts, slice } from './slicers'

function box(x: number, y: number, z: number, w: number, d: number, h: number) {
  const positions = new Float32Array(24)
  for (let i = 0; i < 8; i++) positions.set([x + (i & 1) * w, y + ((i >> 1) & 1) * d, z + (i >> 2) * h], i * 3)
  const indices = new Uint32Array([
    0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
  ])
  return { positions, indices }
}

const part = (role: Role, color: string, mesh: Part['mesh']): Part => ({ role, name: role, color, mesh })
const colors = ['#c8b48c', '#3c82c8', '#505050', '#f0f0f0']
const blocks = [
  part('terrain', colors[0], box(0, 0, 0, 40, 40, 2)),
  part('water', colors[1], box(0, 0, 2, 20, 20, 1)),
  part('road', colors[2], box(20, 0, 2, 20, 20, 1)),
  part('building', colors[3], box(0, 20, 2, 20, 20, 2)),
]

// Launches real slicer apps, which can raise crash dialogs. Run on purpose: npm run test:slicers
describe.runIf(process.env.SLICERS)('slicers read four colored blocks', () => {
  const file = join(OUT, 'blocks.3mf')
  beforeAll(async () => {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(file, write3mf(await manifold(), blocks, { title: 'blocks & "co"', attribution: ['test'] }))
  })
  // Orca is left out: the 2.3.2-rc2 command line crashes on any file, its own samples included.
  it.skipIf(!installed('bambu')).concurrent('Bambu Studio gives each color its filament', async () => {
    const result = await slice(file, colors)
    expect(result.toolsUsed, result.log.slice(-1500)).toEqual([1, 2, 3, 4])
  }, 120_000)
  // The app asks whether to join the parts and then numbers them. Its command line cannot do that.
  it.skipIf(!installed('prusa')).concurrent('PrusaSlicer finds all parts in order', async () => {
    expect(await prusaParts(file)).toEqual(blocks.map(() => ({ triangles: 12, closed: true })))
  }, 120_000)
})
