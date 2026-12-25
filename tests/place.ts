import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { buildModel, type Settings } from '../src/core/pipeline'
import type { Role } from '../src/core/types'
import type { DetailSource } from '../src/sources/details'
import { manifold, PLACES, settings, sources } from './helpers'

/** One file per place, so vitest builds them in parallel. */
export function checkPlace(name: keyof typeof PLACES, tallerThan: number, roles: Role[], ground = 2000, over: Partial<Settings> = {}, details?: DetailSource) {
  it(`${name}: valid solids that fill the block without overlapping`, async () => {
    const wasm = await manifold()
    const start = performance.now()
    const chosen = settings(PLACES[name], ground, 180, over)
    const { size } = chosen.frame
    const { parts, height, swaps, timings } = await buildModel(wasm, { ...sources, details }, chosen)
    const built = performance.now()
    expect(parts.map((p) => p.role)).toEqual(expect.arrayContaining(['terrain', 'label', ...roles]))
    expect(height).toBeGreaterThan(tallerThan)
    // The cut sides are bare earth: nothing else comes near them.
    for (const { role, mesh } of parts) {
      if (role === 'terrain' || role === 'label') continue
      for (let i = 0; i < mesh.positions.length; i++) {
        if (i % 3 < 2 && (mesh.positions[i] < 1.2 || mesh.positions[i] > size[i % 3] - 1.2)) throw new Error(`${role} reaches the side`)
      }
    }
    const solids = parts.map(({ mesh }) =>
      new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices })))
    for (const solid of solids) expect(solid.status()).toBe('NoError')
    const sum = solids.reduce((v, s) => v + s.volume(), 0)
    const union = wasm.Manifold.union(solids)
    const joined = union.volume()
    for (const solid of [...solids, union]) solid.delete()
    mkdirSync('tests/out', { recursive: true })
    writeFileSync(`tests/out/${name}-${size.join('x')}.json`, JSON.stringify({
      timings, height, swaps, build: built - start, check: performance.now() - built, overlap: (sum - joined) / joined,
      triangles: Object.fromEntries(parts.map((p) => [p.role, p.mesh.indices.length / 3])),
    }))
    expect(Math.abs(sum - joined) / joined).toBeLessThan(1e-4)
  }, 110_000)
}
