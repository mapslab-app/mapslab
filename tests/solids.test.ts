import { strFromU8, unzipSync } from 'fflate'
import { expect, it } from 'vitest'
import { buildModel, type Settings } from '../src/core/pipeline'
import { bodies, write3mf } from '../src/core/3mf'
import { solidOf } from '../src/core/solids'
import { ROLES, type Part } from '../src/core/types'
import type { Features } from '../src/sources/source'
import { fonts, manifold, settings } from './helpers'

const square = (x: number, y: number, side: number): [number, number][] => [[x, y], [x + side, y], [x + side, y + side], [x, y + side]]

/** Flat ground with a street, a lake and a very low house, so every height is known. */
async function flat(raise: number, label: number, change: (s: Settings, f: Features) => void = () => {}, metersAt = (_x: number, _y: number) => 0) {
  const features: Features = {
    water: [square(10, 40, 20)], ice: [], rock: [], forest: [square(-10, -10, 80)], grass: [], streams: [],
    roads: [{ kind: 'primary', line: [[-5, 35], [65, 35]] }], buildings: [{ rings: [square(40, 45, 5)], height: 0.1 }],
  }
  const s = settings([11, 47], 600, 60)
  s.inlays.road = { depth: 0.6, raise }
  s.label = { title: 'ÀÉẪ', detail: '', heights: null, color: s.colors.terrain, raise: label }
  change(s, features)
  return buildModel(await manifold(), {
    features: { attribution: [], load: async () => features },
    heights: { attribution: [], load: async (_, cols, rows) => ({
      cols, rows, meters: Float32Array.from({ length: cols * rows }, (_, i) => metersAt((i % cols) / (cols - 1), Math.floor(i / cols) / (rows - 1))),
    }) },
    cover: { attribution: [], load: async () => null },
    fonts: async () => fonts,
  }, s)
}
const top = (parts: Part[], role: Part['role']) =>
  parts.find((p) => p.role === role)!.mesh.positions.reduce((high, v, i) => (i % 3 === 2 ? Math.max(high, v) : high), 0)

it('raises streets above the ground, keeps water below and houses highest', async () => {
  for (const raise of [0.2, 0.4]) {
    const { parts } = await flat(raise, 0.6)
    const ground = top(parts, 'terrain')
    expect(top(parts, 'road')).toBeCloseTo(ground + raise, 3)
    expect(top(parts, 'water')).toBeCloseTo(ground - 0.4, 3)
    expect(top(parts, 'building')).toBeCloseTo(ground + raise + 0.2, 3)
  }
})

it('keeps engraved letters clear of the layers behind the wall', async () => {
  const { parts } = await flat(0.2, -1)
  const wasm = await manifold()
  const [label, ...others] = ['label', 'terrain', 'forest', 'road'].map((role) => {
    const { mesh } = parts.find((p) => p.role === role)!
    return new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices }))
  })
  expect(label.boundingBox().min[2]).toBeGreaterThan(0)
  expect(label.boundingBox().max[2]).toBeLessThan(top(parts, 'terrain'))
  for (const other of others) expect(label.intersect(other).volume()).toBeLessThan(1e-3)
})

it('sets a large building on a hill its outline never touches', async () => {
  // 60 m of hill in the middle, 6 mm on the print. The hall around it is only 1 m tall.
  const hill = (x: number, y: number) => 60 * Math.max(0, 1 - 5 * Math.hypot(x - 0.5, y - 0.5))
  const { parts } = await flat(0.2, 0.6, (_, f) => {
    f.roads = []
    f.buildings = [{ rings: [square(12, 12, 36)], height: 1 }]
  }, hill)
  expect(top(parts, 'building')).toBeGreaterThan(top(parts, 'terrain'))
})

it('joins everything of one color into a single solid', async () => {
  const wasm = await manifold()
  const { parts } = await flat(0.4, 0.6, (s) => {
    for (const role of ROLES) s.colors[role] = s.colors.terrain
  })
  const [body, ...more] = bodies(wasm, parts)
  expect(more).toEqual([])
  expect(body.name).toBe(parts.map((p) => p.name).join(', '))
  const solid = solidOf(wasm, body.mesh)
  // Walls left inside would show as pieces of their own.
  expect(solid.decompose()).toHaveLength(1)
  expect(solid.volume()).toBeCloseTo(parts.reduce((sum, p) => sum + solidOf(wasm, p.mesh).volume(), 0), 0)
})

it('gives sloping roofs their own color and leaves flat ones alone', async () => {
  const wasm = await manifold()
  const town = (s: Settings, f: Features) => {
    s.roofs = true
    // A small house gets a pitched roof, the hall is too large for one.
    f.buildings = [{ rings: [[[40, 45], [41.2, 45], [41.2, 45.9], [40, 45.9]]], height: 6 }, { rings: [square(45, 42, 10)], height: 20 }]
  }
  const plain = (await flat(0.2, 0.6, town)).parts
  const { parts } = await flat(0.2, 0.6, (s, f) => {
    town(s, f)
    s.colors.roof = '#b5553c'
  })
  const solid = (from: Part[], role: Part['role']) => solidOf(wasm, from.find((p) => p.role === role)!.mesh)
  const roof = solid(parts, 'roof')
  expect(roof.volume() + solid(parts, 'building').volume()).toBeCloseTo(solid(plain, 'building').volume(), 2)
  expect(roof.boundingBox().min[0]).toBeCloseTo(40, 1)
  expect(roof.boundingBox().max[0]).toBeCloseTo(41.2, 1)
  expect(top(parts, 'building')).toBeCloseTo(top(plain, 'building'), 3)
  expect(plain.some((p) => p.role === 'roof')).toBe(false)

  const both = (await flat(0.2, 0.6, (s, f) => {
    town(s, f)
    Object.assign(s.colors, { roof: '#b5553c', flat: '#b4b1ab' })
  })).parts
  expect(solid(both, 'roof').volume()).toBeCloseTo(roof.volume(), 3)
  expect(solid(both, 'flat').volume()).toBeCloseTo(100 * 0.4, 0)
  expect(top(both, 'building')).toBeCloseTo(top(plain, 'building') - 0.4, 3)
  expect((await bodies(wasm, both.map((p) => (p.role === 'flat' ? { ...p, color: '#b5553c' } : p)))).some((b) => b.name === 'Tiled roofs, Flat roofs')).toBe(true)
})

it('writes one colored mesh per color', async () => {
  const wasm = await manifold()
  const { parts } = await flat(0.2, 0.6)
  const empty: Part = { role: 'ice', name: 'Ice', color: '#ffffff', mesh: { positions: new Float32Array(), indices: new Uint32Array() } }
  const files = unzipSync(write3mf(wasm, [...parts, empty], { title: 'A & <B>', attribution: ['Test'] }))
  const model = strFromU8(files['3D/3dmodel.model'])
  expect(model).toContain('A &amp; &lt;B&gt;')
  const colors = new Map([...model.matchAll(/<m:colorgroup id="(\d+)"><m:color color="(\S+)FF"/g)].map(([, id, color]) => [id, color.toLowerCase()]))
  const objects = [...model.matchAll(/<object id="(\d+)" name="([^"]*)" type="model" pid="(\d+)" pindex="0">/g)]
  expect(objects.map(([, , name, pid]) => [name, colors.get(pid)])).toEqual([
    ['Terrain, Label', '#d9cdb4'], ['Water', '#3c82c8'], ['Forest', '#3f6b3a'], ['Streets', '#505050'], ['Buildings', '#f2f2f2'],
  ])
  const ids = [...model.matchAll(/ id="(\d+)"/g)].map(([, id]) => id)
  expect(new Set(ids).size).toBe(ids.length)
  const config = strFromU8(files['Metadata/model_settings.config'])
  expect([...config.matchAll(/<part id="(\d+)"[^]*?key="extruder" value="(\d+)"/g)].map(([, id, slot]) => [id, slot]))
    .toEqual(objects.map(([, id]) => [id, id]))
  expect(() => write3mf(wasm, [empty], { title: '', attribution: [] })).toThrow('nothing to export')
})
