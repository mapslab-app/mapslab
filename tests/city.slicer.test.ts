import { mkdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bodies, write3mf } from '../src/core/3mf'
import { buildModel } from '../src/core/pipeline'
import { manifold, PLACES, settings, sources } from './helpers'
import { installed, OUT, prusaParts, slice } from './slicers'

// Launches real slicer apps. Run on purpose: npm run test:slicers
describe.runIf(process.env.SLICERS)('slicers read a real city', () => {
  for (const [place, ground, roofs] of [['innsbruck', 1000, false], ['mittenwald', 500, true]] as const) {
    it.concurrent(place, async () => {
      const s = settings(PLACES[place], ground, 90, { roofs })
      Object.assign(s.colors, { roof: '#b5553c', flat: '#b4b1ab' })
      Object.assign(s.label!, { color: s.colors.road, raise: -0.4 })
      const wasm = await manifold()
      const { parts, attribution } = await buildModel(wasm, sources, s)
      const colored = bodies(wasm, parts)
      mkdirSync(OUT, { recursive: true })
      const file = `${OUT}/${place}.3mf`
      writeFileSync(file, write3mf(wasm, parts, { title: place, attribution }))
      if (installed('prusa')) expect(await prusaParts(file)).toEqual(colored.map(({ mesh }) => ({ triangles: mesh.indices.length / 3, closed: true })))
      if (!installed('bambu')) return
      // Painted roofs have filaments too, after those of the parts.
      const colors = [...new Set([...colored.map((b) => b.color), ...colored.flatMap((b) => b.paints.map((p) => p.color))])]
      expect(colors.length).toBeGreaterThan(colored.length)
      const result = await slice(file, colors)
      expect(result.toolsUsed, result.log.slice(-800)).toEqual(colors.map((_, i) => i + 1))
    }, 110_000)
  }
})
