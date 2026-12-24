import { mkdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { write3mf } from '../src/core/3mf'
import { buildModel } from '../src/core/pipeline'
import { manifold, PLACES, settings, sources } from './helpers'
import { installed, slice } from './slicers'

// Launches real slicer apps. Run on purpose: npm run test:slicers
describe.runIf(process.env.SLICERS)('a real city slices with all its filaments', () => {
  for (const [slicer, dialect] of [['prusa', 'prusa'], ['bambu', 'bambu']] as const) {
    it.skipIf(!installed(slicer)).concurrent(slicer, async () => {
      const s = settings(PLACES.innsbruck, 1000, 90)
      Object.assign(s.label!, { toolId: 4, raise: -0.4 })
      const model = await buildModel(await manifold(), sources, s)
      mkdirSync('tests/out', { recursive: true })
      const file = `tests/out/city-${dialect}.3mf`
      writeFileSync(file, write3mf(model.parts, { title: 'Innsbruck', attribution: model.attribution }, dialect, [60, 60]))
      const result = await slice(slicer, file, model.tools.map((t) => t.color))
      const changes = result.gcode.match(slicer === 'prusa' ? /^T\d\b/gm : /^M620 S\d+A/gm)?.length ?? 0
      const complaints = result.log.split('\n').filter((l) => /repair|manifold|open edge|empty layer|warning/i.test(l)).slice(0, 5)
      writeFileSync(`tests/out/city-${slicer}.json`, JSON.stringify({ estimate: model.swaps, changes, tools: result.toolsUsed, complaints }))
      expect(result.toolsUsed, result.log.slice(-800)).toEqual(model.tools.map((t) => t.id))
    }, 110_000)
  }
})
