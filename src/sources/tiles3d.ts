import type { DecoderModule } from 'draco3dgltf'
import { MeshoptDecoder } from 'meshoptimizer'
import { corners, type Frame } from '../core/project'
import { release } from '../core/transfer'
import { inParallel, type GetBytes } from './source'

/** A building as triangles. Longitude, latitude and height above the ellipsoid in metres, three numbers per point. */
export type GeoMesh = { points: Float64Array; triangles: Uint32Array }

type Matrix = number[]
type Numbers = Float32Array | Float64Array | Uint32Array
type Volume = { region?: number[]; box?: number[]; sphere?: number[] }
type Content = { uri?: string; url?: string }
type Tile = {
  boundingVolume: Volume; transform?: Matrix; refine?: string
  content?: Content; contents?: Content[]; children?: Tile[]
}
type Accessor = {
  bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean
}
type View = {
  buffer: number; byteOffset?: number; byteLength: number; byteStride?: number
  extensions?: { EXT_meshopt_compression?: { buffer: number; byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string } }
}
type Primitive = {
  attributes: Record<string, number>; indices?: number; mode?: number
  extensions?: { KHR_draco_mesh_compression?: { bufferView: number; attributes: Record<string, number> } }
}
type Node = { mesh?: number; children?: number[]; matrix?: Matrix; translation?: number[]; rotation?: number[]; scale?: number[] }
type Gltf = {
  accessors: Accessor[]; bufferViews: View[]; meshes?: { primitives: Primitive[] }[]; nodes: Node[]
  scenes: { nodes: number[] }[]; scene?: number; extensions?: { CESIUM_RTC?: { center: number[] } }
}

const PARALLEL = 6
const [A, E2] = [6378137, 0.00669437999014]
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
/** glTF has y up, 3D Tiles have z up. */
const Y_UP: Matrix = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]

function multiply(a: Matrix, b: Matrix): Matrix {
  return Array.from({ length: 16 }, (_, i) => {
    const [row, col] = [i % 4, i - (i % 4)]
    return a[row] * b[col] + a[4 + row] * b[col + 1] + a[8 + row] * b[col + 2] + a[12 + row] * b[col + 3]
  })
}
const shift = ([x, y, z]: number[]): Matrix => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]

function nodeMatrix({ matrix, translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: [a, b, c] = [1, 1, 1] }: Node): Matrix {
  return matrix ?? [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0,
    ...t, 1,
  ]
}

function toEarth(lon: number, lat: number, height: number): number[] {
  const [s, c] = [Math.sin(lat), Math.cos(lat)]
  const n = A / Math.sqrt(1 - E2 * s * s)
  return [(n + height) * c * Math.cos(lon), (n + height) * c * Math.sin(lon), (n * (1 - E2) + height) * s]
}

/** Earth-centred metres to degrees and height above the ellipsoid. */
function fromEarth(x: number, y: number, z: number): [number, number, number] {
  const p = Math.hypot(x, y)
  let lat = Math.atan2(z, p * (1 - E2))
  let n = A
  for (let i = 0; i < 4; i++) {
    n = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2)
    lat = Math.atan2(z + E2 * n * Math.sin(lat), p)
  }
  return [(Math.atan2(y, x) * 180) / Math.PI, (lat * 180) / Math.PI, p / Math.cos(lat) - n]
}

/** Far more than any map needs. It ends the search if a survey ever refers back to itself. */
const MOST_FILES = 5000

/**
 * Loads every building of a 3D Tiles set that lies in tiles touching the frame. `convert` gets one building at a time,
 * because the raw survey of a whole city would fill the memory of a phone.
 */
export async function loadTiles3d<T>(
  url: string, frame: Frame, get: GetBytes, draco: () => Promise<DecoderModule>, convert: (mesh: GeoMesh) => T[], signal?: AbortSignal,
): Promise<T[]> {
  const rad = Math.PI / 180
  const ring = corners(frame).map(([lon, lat]) => [lon * rad, lat * rad])
  const [west, east] = [Math.min(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[0]))]
  const [south, north] = [Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[1]))]
  const middle = toEarth((west + east) / 2, (south + north) / 2, 0)
  const reach = Math.max(...ring.map(([lon, lat]) => Math.hypot(...toEarth(lon, lat, 0).map((v, i) => v - middle[i]))))
  const up = middle.map((v) => v / Math.hypot(...middle))

  /** Compares along the ground only, because heights in tile volumes are not dependable. */
  function near({ region, box, sphere }: Volume, m: Matrix): boolean {
    if (region) return region[0] <= east && region[2] >= west && region[1] <= north && region[3] >= south
    const [center, axes] = box ? [box.slice(0, 3), [box.slice(3, 6), box.slice(6, 9), box.slice(9, 12)]] : [sphere!.slice(0, 3), []]
    const turn = ([x, y, z]: number[]) => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z)
    const away = turn(center).map((v, i) => v + m[12 + i] - middle[i])
    const flat = (v: number[]) => {
      const h = v[0] * up[0] + v[1] * up[1] + v[2] * up[2]
      return v.map((c, i) => c - h * up[i])
    }
    const across = flat(away)
    const distance = Math.hypot(...across)
    if (distance < 1) return true
    const toward = across.map((v) => v / distance)
    const extent = sphere ? sphere[3]
      : axes.reduce((sum, axis) => sum + Math.abs(turn(axis).reduce((d, v, i) => d + v * toward[i], 0)), 0)
    return distance <= extent + reach
  }

  const home = new URL(url).origin
  let sets = 0
  const found: { url: string; matrix: Matrix }[] = []
  async function openSet(address: string, matrix: Matrix) {
    if (++sets > MOST_FILES) throw new Error('The building survey has too many parts')
    const bytes = await get(address, signal)
    if (!bytes) return
    const { root } = JSON.parse(new TextDecoder().decode(bytes)) as { root: Tile }
    const nested: { url: string; matrix: Matrix }[] = []
    collect(root, matrix, root.refine ?? 'REPLACE', address, nested)
    await inParallel(nested, PARALLEL, (set) => openSet(set.url, set.matrix))
  }
  function collect(tile: Tile, parent: Matrix, inherited: string, base: string, nested: { url: string; matrix: Matrix }[]) {
    const matrix = tile.transform ? multiply(parent, tile.transform) : parent
    if (!near(tile.boundingVolume, matrix)) return
    const refine = tile.refine ?? inherited
    for (const content of tile.contents ?? (tile.content ? [tile.content] : [])) {
      const target = new URL((content.uri ?? content.url)!, base)
      if (target.origin !== home) throw new Error(`The building survey points to another site, ${target.host}`)
      const address = target.href
      if (/\.json($|\?)/.test(address)) nested.push({ url: address, matrix })
      // A tile that its children replace is only a coarser copy of them.
      else if (refine === 'ADD' || !tile.children?.length) found.push({ url: address, matrix })
    }
    for (const child of tile.children ?? []) collect(child, matrix, refine, base, nested)
  }

  await openSet(url, IDENTITY)
  if (found.length > MOST_FILES) throw new Error('The building survey has too many parts')
  const meshes = new Map<string, T[]>()
  await inParallel(found, PARALLEL, async (tile) => {
    const bytes = await get(tile.url, signal)
    if (bytes) meshes.set(tile.url, (await readModel(bytes, tile.matrix, draco)).flatMap(convert))
  })
  return found.flatMap((tile) => meshes.get(tile.url) ?? [])
}

async function readModel(file: Uint8Array, matrix: Matrix, draco: () => Promise<DecoderModule>): Promise<GeoMesh[]> {
  const head = new DataView(file.buffer, file.byteOffset, file.byteLength)
  let start = 0
  let center = [0, 0, 0]
  if (new TextDecoder().decode(file.subarray(0, 4)) === 'b3dm') {
    const [table, tableBytes, batch, batchBytes] = [12, 16, 20, 24].map((at) => head.getUint32(at, true))
    const features = JSON.parse(new TextDecoder().decode(file.subarray(28, 28 + table)) || '{}')
    if (Array.isArray(features.RTC_CENTER)) center = features.RTC_CENTER
    start = 28 + table + tableBytes + batch + batchBytes
  }
  if (new TextDecoder().decode(file.subarray(start, start + 4)) !== 'glTF') throw new Error('A building tile is damaged')
  const jsonLength = head.getUint32(start + 12, true)
  const gltf = JSON.parse(new TextDecoder().decode(file.subarray(start + 20, start + 20 + jsonLength))) as Gltf
  // Copied, because typed arrays need aligned offsets.
  const binary = file.slice(start + 28 + jsonLength)
  if (gltf.extensions?.CESIUM_RTC) center = gltf.extensions.CESIUM_RTC.center

  await MeshoptDecoder.ready
  const views = new Map<number, Uint8Array>()
  const view = (index: number): Uint8Array => {
    const known = views.get(index)
    if (known) return known
    const { byteOffset = 0, byteLength, extensions } = gltf.bufferViews[index]
    const packed = extensions?.EXT_meshopt_compression
    let bytes = binary.subarray(byteOffset, byteOffset + byteLength)
    if (packed) {
      bytes = new Uint8Array(packed.count * packed.byteStride)
      const source = binary.subarray(packed.byteOffset ?? 0, (packed.byteOffset ?? 0) + packed.byteLength)
      MeshoptDecoder.decodeGltfBuffer(bytes, packed.count, packed.byteStride, source, packed.mode, packed.filter)
    }
    views.set(index, bytes)
    return bytes
  }

  function read(index: number): Float32Array | Float64Array | Uint32Array {
    const { bufferView, byteOffset = 0, componentType, count, type, normalized } = gltf.accessors[index]
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type]!
    // The smallest that holds every value. These arrays are the largest of all.
    const out = new (normalized ? Float64Array : componentType === 5125 ? Uint32Array : Float32Array)(count * width)
    if (bufferView === undefined) return out
    const bytes = view(bufferView)
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const [size, largest, value] = ({
      5120: [1, 127, (at: number) => data.getInt8(at)], 5121: [1, 255, (at: number) => data.getUint8(at)],
      5122: [2, 32767, (at: number) => data.getInt16(at, true)], 5123: [2, 65535, (at: number) => data.getUint16(at, true)],
      5125: [4, 1, (at: number) => data.getUint32(at, true)], 5126: [4, 1, (at: number) => data.getFloat32(at, true)],
    } as Record<number, [number, number, (at: number) => number]>)[componentType]
    const stride = gltf.bufferViews[bufferView].byteStride ?? size * width
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < width; k++) {
        const v = value(byteOffset + i * stride + k * size)
        out[i * width + k] = normalized ? Math.max(-1, v / largest) : v
      }
    }
    return out
  }

  const meshes: GeoMesh[] = []
  const place = (positions: Numbers, ids: ArrayLike<number> | null, indices: ArrayLike<number>, m: Matrix) => {
    const { first, corner } = weld(positions)
    const points = new Float64Array(first.length * 3)
    for (let i = 0; i < first.length; i++) {
      const at = first[i] * 3
      const [x, y, z] = [positions[at], positions[at + 1], positions[at + 2]]
      points.set(fromEarth(
        m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14],
      ), i * 3)
    }
    // Counted first, so that every building gets an array of the right size.
    const idOf = (i: number) => (ids ? ids[indices[i]] : 0)
    const sizes = new Map<number, number>()
    for (let i = 0; i < indices.length; i += 3) sizes.set(idOf(i), (sizes.get(idOf(i)) ?? 0) + 3)
    const groups = new Map([...sizes].map(([id, size]) => [id, { corners: new Uint32Array(size), filled: 0 }]))
    for (let i = 0; i < indices.length; i += 3) {
      const group = groups.get(idOf(i))!
      for (let k = 0; k < 3; k++) group.corners[group.filled++] = corner[indices[i + k]]
    }
    const renumbered = new Int32Array(first.length).fill(-1)
    for (const { corners } of groups.values()) {
      meshes.push(compact(points, corners, renumbered))
      release(corners)
    }
    release(points, first, corner, renumbered)
  }

  async function walk(index: number, parent: Matrix) {
    const node = gltf.nodes[index]
    const m = multiply(parent, nodeMatrix(node))
    for (const primitive of node.mesh === undefined ? [] : gltf.meshes![node.mesh].primitives) {
      if ((primitive.mode ?? 4) !== 4) continue
      const { attributes, extensions } = primitive
      const packed = extensions?.KHR_draco_mesh_compression
      const idName = ['_FEATURE_ID_0', '_BATCHID'].find((name) => name in attributes)
      if (packed) {
        const { positions, ids, indices } = readDraco(await draco(), view(packed.bufferView), packed.attributes.POSITION, idName ? packed.attributes[idName] : undefined)
        place(positions, ids, indices, m)
        release(positions, ids, indices)
      } else {
        const positions = read(attributes.POSITION)
        const indices = primitive.indices === undefined ? Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) : read(primitive.indices)
        const ids = idName ? read(attributes[idName]) : null
        place(positions, ids, indices, m)
        release(positions, ids, indices)
      }
    }
    for (const child of node.children ?? []) await walk(child, m)
  }
  const root = multiply(multiply(matrix, shift(center)), Y_UP)
  for (const node of gltf.scenes[gltf.scene ?? 0].nodes) await walk(node, root)
  release(binary, ...views.values())
  return meshes
}

function readDraco(module: DecoderModule, bytes: Uint8Array, position: number, id?: number) {
  const decoder = new module.Decoder()
  const mesh = new module.Mesh()
  try {
    const status = decoder.DecodeArrayToMesh(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength, mesh)
    const problem = status.ok() ? '' : status.error_msg()
    module.destroy(status)
    if (problem) throw new Error(`A building tile is damaged: ${problem}`)
    /** Has the decoder fill memory of its own, then copies it out. */
    const filled = (size: number, fill: (at: number) => void) => {
      const at = module._malloc(size)
      try {
        fill(at)
        return module.HEAPF32.buffer.slice(at, at + size) as ArrayBuffer
      } finally {
        module._free(at)
      }
    }
    const floats = (unique: number, width: number) => {
      const size = mesh.num_points() * width * 4
      return new Float32Array(filled(size, (at) =>
        decoder.GetAttributeDataArrayForAllPoints(mesh, decoder.GetAttributeByUniqueId(mesh, unique), module.DT_FLOAT32, size, at)))
    }
    const size = mesh.num_faces() * 12
    const indices = new Uint32Array(filled(size, (at) => decoder.GetTrianglesUInt32Array(mesh, size, at)))
    return { positions: floats(position, 3), ids: id === undefined ? null : floats(id, 1), indices }
  } finally {
    module.destroy(mesh)
    module.destroy(decoder)
  }
}

/**
 * Finds the points that are exactly the same. Surveys repeat each corner for every triangle, which takes several times
 * the memory. `first` is one point for each place, `corner` tells the place of every point.
 */
export function weld(positions: Numbers): { first: Uint32Array; corner: Uint32Array } {
  const count = positions.length / 3
  const corner = new Uint32Array(count)
  const first = new Uint32Array(count)
  const slots = new Int32Array(2 ** Math.ceil(Math.log2(count * 2 + 1))).fill(-1)
  const bits = new Uint32Array(new Float32Array(1).buffer)
  const number = new Float32Array(bits.buffer)
  let places = 0
  for (let i = 0; i < count; i++) {
    let hash = 0
    for (let k = 0; k < 3; k++) {
      number[0] = positions[i * 3 + k]
      hash = Math.imul(hash ^ bits[0], 0x9e3779b1)
      hash ^= hash >>> 15
    }
    let slot = hash & (slots.length - 1)
    for (; slots[slot] >= 0; slot = (slot + 1) & (slots.length - 1)) {
      const other = first[slots[slot]] * 3
      if (positions[other] === positions[i * 3] && positions[other + 1] === positions[i * 3 + 1] && positions[other + 2] === positions[i * 3 + 2]) break
    }
    if (slots[slot] < 0) {
      slots[slot] = places
      first[places++] = i
    }
    corner[i] = slots[slot]
  }
  const used = first.slice(0, places)
  release(first, slots)
  return { first: used, corner }
}

/** Keeps only the points in use. `renumbered` is scratch space for all points, -1 before and after. */
function compact(points: Float64Array, corners: Uint32Array, renumbered: Int32Array): GeoMesh {
  const triangles = new Uint32Array(corners.length)
  let count = 0
  corners.forEach((from, i) => {
    if (renumbered[from] < 0) renumbered[from] = count++
    triangles[i] = renumbered[from]
  })
  const kept = new Float64Array(count * 3)
  for (const from of corners) {
    const to = renumbered[from]
    if (to < 0) continue
    for (let k = 0; k < 3; k++) kept[to * 3 + k] = points[from * 3 + k]
    renumbered[from] = -1
  }
  return { points: kept, triangles }
}
