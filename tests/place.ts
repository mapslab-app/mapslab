import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { buildModel } from '../src/core/pipeline'
import { ROLES } from '../src/core/types'
import { manifold, PLACES, settings, sources } from './helpers'

/** One file per place, so vitest builds them in parallel. */
export function checkPlace(name: keyof typeof PLACES, tallerThan: number) {
  it(`${name}: valid solids that fill the block without overlapping`, async () => {
    const wasm = await manifold()
    const start = performance.now()
    const { parts, height, swaps, timings } = await buildModel(wasm, sources, settings(PLACES[name], 2000))
    const built = performance.now()
    expect(parts.map((p) => p.role)).toEqual(ROLES)
    expect(height).toBeGreaterThan(tallerThan)
    const solids = parts.map(({ mesh }) =>
      new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices })))
    for (const solid of solids) expect(solid.status()).toBe('NoError')
    const sum = solids.reduce((v, s) => v + s.volume(), 0)
    const joined = wasm.Manifold.union(solids).volume()
    mkdirSync('tests/out', { recursive: true })
    writeFileSync(`tests/out/${name}.json`, JSON.stringify({
      timings, height, swaps, build: built - start, check: performance.now() - built, overlap: (sum - joined) / joined,
      triangles: Object.fromEntries(parts.map((p) => [p.role, p.mesh.indices.length / 3])),
    }))
    expect(Math.abs(sum - joined) / joined).toBeLessThan(1e-4)
  }, 110_000)
}
