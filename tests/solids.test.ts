import { strFromU8, unzipSync } from 'fflate'
import { expect, it } from 'vitest'
import { buildModel, type Settings } from '../src/core/pipeline'
import { write3mf } from '../src/core/3mf'
import { SKINS, type Part } from '../src/core/types'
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
  s.label = { title: 'ÀÉẪ', detail: '', heights: null, toolId: 1, raise: label }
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

it('builds a single-color model and one with mixed nozzles', async () => {
  const single = await flat(0.4, 0.6, (s) => {
    s.tools = [s.tools[0]]
    for (const role of [...SKINS, 'building'] as const) s.assign[role] = 1
  })
  expect([single.tools.length, single.swaps]).toEqual([1, 0])
  const mixed = await flat(0.2, 0.6, (s) => Object.assign(s.tools[6], { nozzle: 0.8, lineWidth: 0.84 }))
  expect(mixed.parts.map((p) => p.role)).toContain('forest')
})

it('writes files whose triangles and filaments add up', async () => {
  const { parts, tools } = await flat(0.2, 0.6)
  const empty: Part = { role: 'ice', name: 'Ice', toolId: 1, mesh: { positions: new Float32Array(), indices: new Uint32Array() } }
  const triangles = parts.reduce((n, p) => n + p.mesh.indices.length / 3, 0)
  for (const dialect of ['bambu', 'prusa'] as const) {
    const files = unzipSync(write3mf([...parts, empty], { title: 'A & <B>', attribution: ['Test'] }, dialect, [1, 2]))
    const model = strFromU8(files['3D/3dmodel.model'])
    expect(model.match(/<triangle /g)).toHaveLength(triangles)
    expect(model).toContain('A &amp; &lt;B&gt;')
    const config = strFromU8(files[dialect === 'bambu' ? 'Metadata/model_settings.config' : 'Metadata/Slic3r_PE_model.config'])
    const slots = [...config.matchAll(/key="extruder" value="(\d+)"/g)].slice(1).map((m) => Number(m[1]))
    expect(slots).toEqual(parts.map((p) => p.toolId))
    expect(Math.max(...slots)).toBe(tools.length)
    if (dialect === 'prusa') expect(config).toContain(`lastid="${triangles - 1}"`)
  }
  expect(() => write3mf([empty], { title: '', attribution: [] }, 'bambu', [0, 0])).toThrow('nothing to export')
})
