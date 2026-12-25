import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { paintRoofs } from '../../src/core/paint'
import type { Result } from '../../src/core/pipeline'
import { surfaces, type Part } from '../../src/core/types'

const linear = (hex: string) =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })

type View = { buffer: 0 | 1; byteOffset: number; byteLength: number; byteStride?: number; target: number; extensions: object }

/**
 * Writes the print parts as one GLB: the same triangles, with positions rounded to 1/16383 of the longest side
 * and packed with meshopt. With a `tolerance` in mm, everything but the letters loses detail smaller than that. Each part stays its own node, in millimetres with z up.
 */
export async function toGlb({ parts }: Result, attribution: string[], tolerance = 0): Promise<Uint8Array> {
  await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready])
  const lighter = (part: Part): Part => {
    if (!tolerance || part.role === 'label') return part
    const { positions, indices } = part.mesh
    const mesh = { positions, indices: MeshoptSimplifier.simplify(indices, positions, 3, 0, tolerance, ['ErrorAbsolute', 'Prune'])[0].slice() }
    if (!part.paints?.length) return { ...part, mesh }
    const { roofs, ...painted } = paintRoofs(mesh)
    return { ...part, mesh: painted, paints: part.paints.map((paint) => (
      paint.role === 'roof' ? { ...paint, from: roofs.sloping, to: roofs.flat } : { ...paint, from: roofs.flat, to: mesh.indices.length }
    )) }
  }
  const shown = surfaces(parts.map(lighter))
  const colors = [...new Set(shown.map((s) => s.color))]
  const extent = parts.reduce((top, { mesh }) => mesh.positions.reduce((a, b) => Math.max(a, b), top), 0)
  const step = extent / 16383
  const chunks: Uint8Array[] = []
  const views: View[] = []
  const accessors: object[] = []
  let packed = 0
  let unpacked = 0

  function view(encoded: Uint8Array, mode: 'ATTRIBUTES' | 'TRIANGLES', count: number, stride: number) {
    const byteLength = count * stride
    views.push({
      buffer: 1, byteOffset: unpacked, byteLength, target: mode === 'TRIANGLES' ? 34963 : 34962,
      ...(mode === 'ATTRIBUTES' && { byteStride: stride }),
      extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: packed, byteLength: encoded.length, byteStride: stride, count, mode } },
    })
    const room = (encoded.length + 3) & ~3
    const padded = new Uint8Array(room)
    padded.set(encoded)
    chunks.push(padded)
    packed += room
    unpacked += (byteLength + 3) & ~3
    return views.length - 1
  }

  const meshes = shown.map(({ name, color, mesh, ranges }) => {
    const indices = new Uint32Array(ranges.reduce((sum, [from, to]) => sum + to - from, 0))
    let filled = 0
    for (const [from, to] of ranges) {
      indices.set(mesh.indices.subarray(from, to), filled)
      filled += to - from
    }
    const [remap, unique] = MeshoptEncoder.reorderMesh(indices, true, true)
    const quantized = new Int16Array(unique * 4)
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let v = 0; v < remap.length; v++) {
      if (remap[v] === 0xffffffff) continue
      for (let a = 0; a < 3; a++) {
        const q = Math.round(mesh.positions[v * 3 + a] / step)
        quantized[remap[v] * 4 + a] = q
        min[a] = Math.min(min[a], q)
        max[a] = Math.max(max[a], q)
      }
    }
    const bytes = new Uint8Array(quantized.buffer)
    accessors.push({ bufferView: view(MeshoptEncoder.encodeVertexBuffer(bytes, unique, 8), 'ATTRIBUTES', unique, 8), componentType: 5122, count: unique, type: 'VEC3', min, max })
    const index = new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength)
    accessors.push({ bufferView: view(MeshoptEncoder.encodeIndexBuffer(index, indices.length, 4), 'TRIANGLES', indices.length, 4), componentType: 5125, count: indices.length, type: 'SCALAR' })
    return { name, primitives: [{ attributes: { POSITION: accessors.length - 2 }, indices: accessors.length - 1, material: colors.indexOf(color) }] }
  })

  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'mapslab', copyright: attribution.join('; ') },
    extensionsUsed: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
    extensionsRequired: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: meshes.map((_, i) => i) }],
    nodes: meshes.map(({ name }, mesh) => ({ name, mesh, scale: [step, step, step] })),
    meshes, accessors, bufferViews: views,
    materials: colors.map((color) => ({ pbrMetallicRoughness: { baseColorFactor: [...linear(color), 1], metallicFactor: 0 } })),
    buffers: [{ byteLength: packed }, { byteLength: unpacked, extensions: { EXT_meshopt_compression: { fallback: true } } }],
  })
  const text = Buffer.from(json)
  const jsonLength = (text.length + 3) & ~3
  const out = Buffer.alloc(12 + 8 + jsonLength + 8 + packed, 0x20)
  out.writeUInt32LE(0x46546c67, 0)
  out.writeUInt32LE(2, 4)
  out.writeUInt32LE(out.length, 8)
  out.writeUInt32LE(jsonLength, 12)
  out.writeUInt32LE(0x4e4f534a, 16)
  text.copy(out, 20)
  out.writeUInt32LE(packed, 20 + jsonLength)
  out.writeUInt32LE(0x004e4942, 24 + jsonLength)
  Buffer.concat(chunks).copy(out, 28 + jsonLength)
  return out
}
