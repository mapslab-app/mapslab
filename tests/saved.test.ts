import { strFromU8, unzipSync } from 'fflate'
import { expect, it } from 'vitest'
import { write3mf } from '../src/core/3mf'
import { once } from '../src/core/once'
import type { Part } from '../src/core/types'
import { defaults, fileInfo, readLink, readSaved, writeLink, type Saved } from '../src/ui/saved'
import { manifold } from './helpers'

it('reads its own links back unchanged', () => {
  const mine = { ...defaults, center: [-73.9, 40.7], ground: 20_000, size: [120, 80], square: false,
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
  expect(readSaved({ layers: { terrain: { on: false, color: '#F2F2F2' } } }).layers.terrain).toEqual({ on: true, color: '#f2f2f2' })
  expect(readSaved({ mm: 120, printer: 'old', shape: 'square' }).size).toEqual([120, 120])
  expect(readSaved({ label: { title: 'a'.repeat(500) } }).label.title).toHaveLength(60)
})

it('writes no location into the file when the label is off', async () => {
  const wasm = await manifold()
  const at = { center: [11.3933, 47.2682] as [number, number] }
  const triangle = { positions: new Float32Array(9), indices: new Uint32Array([0, 1, 2]) }
  const parts: Part[] = [{ role: 'terrain', name: 'Terrain', color: '#d9cdb4', mesh: triangle }]
  const contents = (on: boolean) => {
    const info = fileInfo({ ...at, label: { ...defaults.label, on, title: 'Secret place' } }, 'Innsbruck')
    const files = unzipSync(write3mf(wasm, parts, { ...info, attribution: ['Test'] }))
    return info.title + Object.values(files).map((f) => strFromU8(f)).join('')
  }
  expect(contents(false)).not.toMatch(/Secret|Innsbruck|47\.26|11\.39|openstreetmap\.org\/#map/)
  expect(contents(true)).toMatch(/Secret place[^]*47\.26820\/11\.39330/)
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

it('writes short links that give the same model', () => {
  // A long link from before, with everything spelled out.
  const old = encodeURIComponent(JSON.stringify({
    ...defaults, center: [4.894718578328807, 52.37127403301512], ground: 2200, rotation: 31, size: [200, 208],
    place: { name: 'Amsterdam', at: [4.8924534, 52.3730796] },
    layers: { ...defaults.layers, roof: { on: true, color: '#b5553c' }, flat: { on: true, color: '#b4b1ab' } },
  }))
  const link = writeLink(readLink(old), 'Amsterdam')
  expect(link).toBe('52.37127,4.89472,2200&s=200&n=Amsterdam&r=31&roof=1&flat=1')
  expect(readLink(link)).toEqual({ ...readLink(old), center: [4.89472, 52.37127], size: [200, 200], place: { name: 'Amsterdam', at: [4.89472, 52.37127] } })

  const all: Saved = {
    center: [-73.985, -40.5], ground: 90_000, rotation: -12, size: [120, 80], square: false, colors: 'single',
    label: { on: false, title: 'Käse & 100% #1 + x', heights: false, unit: 'ft', color: '#010203', raise: -0.4 }, place: { name: 'São Paulo, 東京', at: [-73.985, -40.5] },
    layers: { ...defaults.layers, terrain: { on: true, color: '#000000' }, water: { on: false, color: '#123456' }, town: { on: false, color: defaults.layers.town.color } },
    exaggeration: 2.5, buildingScale: 0.75, fillBlanks: false, detail: false, roofs: false,
  }
  expect(readLink(writeLink(all, 'São Paulo, 東京'))).toEqual(all)
  expect(writeLink(defaults)).toBe('47.2682,11.3933,2000')
  // Chat programs may escape the commas.
  expect(readLink('52.5%2C13.4%2C3000')).toMatchObject({ center: [13.4, 52.5], ground: 3000 })
  // A name that was looked up is left out.
  expect(writeLink({ ...defaults, place: { name: 'Innsbruck', at: defaults.center, level: 10 } }, 'Innsbruck')).toBe('47.2682,11.3933,2000')
  for (const broken of ['', '%', 'x,y', '%7Bbroken', '&s=9x9x9&water=zz&r=']) expect(readLink(broken)).toMatchObject({ center: defaults.center, size: defaults.size, rotation: 0 })
})
