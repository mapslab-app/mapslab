import { strFromU8, unzipSync } from 'fflate'
import { expect, it } from 'vitest'
import { addBlocks, buildGround, buildModel, planModel, type Settings, type Sources } from '../src/core/pipeline'
import { bodies, write3mf } from '../src/core/3mf'
import { solidOf } from '../src/core/blocks'
import { ROLES, surfaces, type Part, type Role } from '../src/core/types'
import type { BuildingMesh, Details, DetailSource } from '../src/sources/details'
import type { Features } from '../src/sources/source'
import { fonts, manifold, settings } from './helpers'

const square = (x: number, y: number, side: number): [number, number][] => [[x, y], [x + side, y], [x + side, y + side], [x, y + side]]

/** Flat ground with a street, a lake and a very low house, so every height is known. */
async function flat(...args: Parameters<typeof place>) {
  const [sources, s] = place(...args)
  return buildModel(await manifold(), sources, s)
}

function place(raise: number, label: number, change: (s: Settings, f: Features) => void = () => {}, metersAt = (_x: number, _y: number) => 0, details?: Details): [Sources, Settings] {
  const features: Features = {
    water: [square(10, 40, 20)], ice: [], rock: [], forest: [square(-10, -10, 80)], grass: [], town: [], streams: [],
    roads: [{ kind: 'primary', line: [[-5, 35], [65, 35]] }], buildings: [{ rings: [square(40, 45, 5)], height: 0.1 }],
  }
  const s = settings([11, 47], 600, 60)
  s.inlays.road = { depth: 0.6, raise }
  s.label = { title: 'ÀÉẪ', detail: '', heights: null, color: s.colors.terrain, raise: label }
  change(s, features)
  return [{
    features: { attribution: [], load: async () => features },
    heights: { attribution: [], load: async (_, cols, rows) => ({
      cols, rows, meters: Float32Array.from({ length: cols * rows }, (_, i) => metersAt((i % cols) / (cols - 1), Math.floor(i / cols) / (rows - 1))),
    }) },
    cover: { attribution: [], load: async () => null },
    fonts: async () => fonts,
    ...(details && { details: { load: async () => details } as DetailSource }),
  }, s]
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
  const both = (await flat(0.2, 0.6, (s, f) => {
    town(s, f)
    Object.assign(s.colors, { roof: '#b5553c', flat: '#b4b1ab' })
  })).parts
  const building = (from: Part[]) => from.find((p) => p.role === 'building')!
  /** Highest and lowest corner, west and east end, and area seen from above. */
  const look = (from: Part[], role: Role) => {
    const { mesh, ranges } = surfaces(from).find((s) => s.role === role)!
    const corners = ranges.flatMap(([a, b]) => [...mesh.indices.subarray(a, b)]).map((i) => mesh.positions.subarray(i * 3, i * 3 + 3))
    const along = (k: number) => corners.map((c) => c[k])
    let area = 0
    for (let i = 0; i < corners.length; i += 3) {
      const [a, b, c] = corners.slice(i, i + 3)
      area += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2
    }
    return { low: Math.min(...along(2)), high: Math.max(...along(2)), west: Math.min(...along(0)), east: Math.max(...along(0)), area }
  }
  // Paint changes nothing about the shape, and there is no roof solid.
  for (const own of [parts, both]) {
    expect(own.map((p) => p.role)).toEqual(plain.map((p) => p.role))
    expect(building(own).mesh).toEqual(building(plain).mesh)
  }
  expect(surfaces(plain).some((s) => s.role === 'roof')).toBe(false)
  const roof = look(parts, 'roof')
  expect(roof).toMatchObject({ west: expect.closeTo(40, 1), east: expect.closeTo(41.2, 1), area: expect.closeTo(1.2 * 0.9, 2) })
  // Not one painted face reaches down the wall below the eaves: 6 m are 0.6 mm.
  expect(roof.low).toBeGreaterThan(top(plain, 'terrain') + 0.55)
  expect(look(both, 'flat').area).toBeCloseTo(100, 1)
  expect(look(both, 'flat').low).toBeCloseTo(look(both, 'flat').high, 4)
})

it('keeps the roofs painted when the building shares its color with another layer', async () => {
  const wasm = await manifold()
  const { parts } = await flat(0.2, 0.6, (s, f) => {
    f.buildings = [{ rings: [square(45, 42, 10)], height: 20 }]
    Object.assign(s.colors, { flat: '#b4b1ab', building: s.colors.road })
  })
  const joined = bodies(wasm, parts).find((b) => b.name === 'Streets, Buildings')!
  expect(joined.paints).toHaveLength(1)
  const [{ from, to }] = joined.paints
  // One flat roof of two triangles, and no street.
  expect(to - from).toBe(6)
  const model = strFromU8(unzipSync(write3mf(wasm, parts, { title: '', attribution: [] }))['3D/3dmodel.model'])
  const group = model.match(/<m:colorgroup id="(\d+)"><m:color color="#B4B1ABFF"/)![1]
  const count = new Set(parts.map((p) => p.color)).size
  const mark = `${(count + 1 - 3).toString(16).toUpperCase()}C`
  expect(model.split(` pid="${group}" p1="0" paint_color="${mark}" slic3rpe:mmu_segmentation="${mark}"/>`)).toHaveLength(3)
})

it('colors roofs of houses barely wide enough for one', async () => {
  const { parts } = await flat(0.2, 0.6, (s, f) => {
    Object.assign(s, { roofs: true })
    s.colors.roof = '#b5553c'
    // 0.35 mm wide.
    s.frame.groundWidth = 860
    f.buildings = [{ rings: [[[40, 45], [40.7, 45], [40.7, 45.35], [40, 45.35]]], height: 6 }]
  })
  expect(surfaces(parts).some((s) => s.role === 'roof')).toBe(true)
})

/** Gabled and flat houses all over the model, some of them wall to wall. */
function city(): Details {
  const meshes = Array.from({ length: 60 }, (_, i): BuildingMesh => {
    const [x, y, rise] = [4 + (i % 10) * 5, 5 + Math.floor(i / 10) * 9, i % 3 ? 20 : 0]
    const [w, e] = [x, x + (i % 2 ? 4 : 5)]
    return {
      points: Float64Array.from([w, y, 30, e, y, 30, e, y + 2, 30 + rise, w, y + 2, 30 + rise, e, y + 4, 30, w, y + 4, 30]),
      triangles: Uint32Array.from([0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5]),
    }
  })
  return { name: 'Test', attribution: [], meshes, parts: [], datum: 'sea' }
}

it('builds the same model in the three steps that phones take', async () => {
  const wasm = await manifold()
  const [sources, s] = place(0.2, 0.6, (s) => {
    s.detail = true
    Object.assign(s.colors, { roof: '#b5553c', flat: '#b4b1ab' })
  }, undefined, city())
  const whole = await buildModel(wasm, sources, s)
  // Copied as on the way between workers, which shows that nothing of WebAssembly is left in it.
  const plan = structuredClone(await planModel(wasm, sources, s))
  const { result, blocks } = structuredClone(await buildGround(wasm, plan, s))
  const { timings: _, ...steps } = await addBlocks(wasm, result, blocks!, s)
  const { timings: __, ...once } = whole
  expect(steps).toEqual(once)
  expect(surfaces(steps.parts).map((s) => s.role)).toContain('roof')
})

it('loses nothing when a surveyed city is built block by block', async () => {
  const wasm = await manifold()
  const { parts } = await flat(0.2, 0.6, (s, f) => {
    f.roads = []
    s.detail = true
  }, undefined, city())
  const solid = solidOf(wasm, parts.find((p) => p.role === 'building')!.mesh)
  expect(solid.status()).toBe('NoError')
  expect(solid.volume()).toBeGreaterThan(60 * 4 * 4 * 3)
  const terrain = solidOf(wasm, parts.find((p) => p.role === 'terrain')!.mesh)
  expect(solid.intersect(terrain).volume()).toBeLessThan(1e-3)
})

it('gives towns a color of their own, under everything else', async () => {
  const town = (color: string | null) => flat(0.2, 0.6, (s, f) => {
    f.forest = [square(5, 5, 12)]
    f.town = [square(4, 4, 50)]
    s.colors.town = color
  })
  const [off, on] = [(await town(null)).parts, (await town('#c4886a')).parts]
  expect(off.some((p) => p.role === 'town')).toBe(false)
  expect(on.find((p) => p.role === 'town')).toMatchObject({ name: 'Towns', color: '#c4886a' })
  for (const role of ['water', 'forest', 'road', 'building'] as const) {
    expect(on.find((p) => p.role === role)!.mesh.indices.length).toBe(off.find((p) => p.role === role)!.mesh.indices.length)
  }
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
