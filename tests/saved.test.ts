import { strFromU8, unzipSync } from 'fflate'
import { expect, it } from 'vitest'
import { write3mf } from '../src/core/3mf'
import { once } from '../src/core/once'
import type { Part } from '../src/core/types'
import { defaults, fileInfo, readSaved } from '../src/ui/saved'

it('reads its own links back unchanged', () => {
  const mine = { ...defaults, center: [-73.9, 40.7], ground: 20_000, size: [120, 80], square: false, mixedNozzles: true,
    place: { name: 'Manhattan', at: [-73.9, 40.7], level: 10 }, label: { on: false, title: 'Mine', heights: true, unit: 'ft', color: '#c8431d', raise: -0.4 } }
  expect(readSaved(JSON.parse(JSON.stringify(mine)))).toEqual(mine)
})

it('replaces everything a hostile link gets wrong', () => {
  for (const bad of [null, 7, 'x', [], {}]) expect(readSaved(bad)).toEqual(defaults)
  const hostile = {
    center: ['x', 1], ground: -5, rotation: 1e9, size: [0, 1e9], square: 'no', colors: 'url(x)', mixedNozzles: 1, mm: 'wide',
    label: { on: 'yes', title: 5, heights: 'yes', unit: 'mi', color: 'url(http://example.com/)', raise: null }, place: { name: 'x', at: [999, 0] },
    layers: { terrain: { color: 'url(http://example.com/)', nozzle: 9, on: 1 }, water: null, extra: { color: 'red' } },
    exaggeration: NaN, buildingScale: '2', layerHeight: 0, fillBlanks: 0, roofs: 'no', __proto__: { a: 1 },
  }
  expect(readSaved(hostile)).toEqual(defaults)
  expect(readSaved({ layers: { terrain: { on: false, color: '#F2F2F2' } } }).layers.terrain).toEqual({ on: true, color: '#f2f2f2', nozzle: 0.4 })
  expect(readSaved({ mm: 120, printer: 'old', shape: 'square' }).size).toEqual([120, 120])
  expect(readSaved({ label: { title: 'a'.repeat(500) } }).label.title).toHaveLength(60)
})

it('writes no location into the file when the label is off', () => {
  const at = { center: [11.3933, 47.2682] as [number, number] }
  const triangle = { positions: new Float32Array(9), indices: new Uint32Array([0, 1, 2]) }
  const parts: Part[] = [{ role: 'terrain', name: 'Terrain', toolId: 1, mesh: triangle }]
  const contents = (on: boolean, dialect: 'bambu' | 'prusa') => {
    const info = fileInfo({ ...at, label: { ...defaults.label, on, title: 'Secret place' } }, 'Innsbruck')
    const files = unzipSync(write3mf(parts, { ...info, attribution: ['Test'] }, dialect, [0, 0]))
    return info.title + Object.values(files).map((f) => strFromU8(f)).join('')
  }
  for (const dialect of ['bambu', 'prusa'] as const) {
    expect(contents(false, dialect)).not.toMatch(/Secret|Innsbruck|47\.26|11\.39|openstreetmap\.org\/#map/)
    expect(contents(true, dialect)).toMatch(/Secret place[^]*47\.26820\/11\.39330/)
  }
})

it('tries again after a failed load and then keeps the result', async () => {
  let calls = 0
  const load = once(async () => {
    if (++calls === 1) throw new Error('offline')
    return calls
  })
  await expect(load()).rejects.toThrow('offline')
  expect([await load(), await load(), calls]).toEqual([2, 2, 2])
})
