import { FEATURE, STEEPEST, TILED } from './fine'
import type { Mesh, PaintedMesh } from './types'

const [WALL, SLOPING, FLAT] = [0, 1, 2]

/**
 * Finds the roof faces of a building and sorts its triangles into walls, sloping roofs and flat roofs. The shape stays
 * as it is: roof colors only lie on the surface, and the slicer decides how deep they go.
 * `runs` limits the search to some stretches of the indices.
 */
export function paintRoofs({ positions, indices }: Mesh, runs: [from: number, to: number][] = [[0, indices.length]]): PaintedMesh {
  const count = indices.length / 3
  const kinds = new Uint8Array(count)
  const areas = new Float32Array(count)
  const flattest = Math.cos((TILED * Math.PI) / 180)
  const steepest = Math.cos((STEEPEST * Math.PI) / 180)
  for (const [from, to] of runs) {
    for (let t = from / 3; t < to / 3; t++) {
      const [a, b, c] = [indices[t * 3] * 3, indices[t * 3 + 1] * 3, indices[t * 3 + 2] * 3]
      const [ux, uy, uz] = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]]
      const [vx, vy, vz] = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]]
      const up = ux * vy - uy * vx
      const size = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, up)
      areas[t] = size / 2
      if (up > size * steepest) kinds[t] = up < size * flattest ? SLOPING : FLAT
    }
  }
  absorbSlivers(positions, indices, kinds, areas)

  const sizes = [0, 0, 0]
  for (const kind of kinds) sizes[kind] += 3
  const at = [0, sizes[WALL], sizes[WALL] + sizes[SLOPING]]
  const roofs = { sloping: at[SLOPING], flat: at[FLAT] }
  const sorted = new Uint32Array(indices.length)
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) sorted[at[kinds[t]]++] = indices[t * 3 + k]
  }
  return { positions, indices: sorted, roofs }
}

/** Strips too narrow to print, such as the flat top of a ridge, take the color of the roof around them. */
function absorbSlivers(positions: Float32Array, indices: Uint32Array, kinds: Uint8Array, areas: Float32Array) {
  const points = positions.length / 3
  const next = (i: number) => (i % 3 === 2 ? i - 2 : i + 1)
  const roofEdges = new Map<number, number>()
  kinds.forEach((kind, t) => {
    if (kind !== WALL) for (let i = t * 3; i < t * 3 + 3; i++) roofEdges.set(indices[i] * points + indices[next(i)], t)
  })
  const seen = new Uint8Array(kinds.length)
  const before = kinds.slice()
  for (let first = 0; first < kinds.length; first++) {
    if (seen[first] || before[first] === WALL) continue
    seen[first] = 1
    const patch = [first]
    let [area, rim, shared] = [0, 0, 0]
    for (let at = 0; at < patch.length; at++) {
      area += areas[patch[at]]
      for (let i = patch[at] * 3; i < patch[at] * 3 + 3; i++) {
        const [a, b] = [indices[i], indices[next(i)]]
        const other = roofEdges.get(b * points + a)
        if (other !== undefined && before[other] === before[first]) {
          if (!seen[other]) patch.push(other)
          seen[other] = 1
          continue
        }
        const length = Math.hypot(...[0, 1, 2].map((k) => positions[a * 3 + k] - positions[b * 3 + k]))
        rim += length
        if (other !== undefined) shared += length
      }
    }
    if (2 * area < 1.5 * FEATURE * rim && shared > rim / 2) for (const t of patch) kinds[t] = before[first] === FLAT ? SLOPING : FLAT
  }
}

/** One mesh from several painted ones that do not touch. */
export function joinPainted(meshes: PaintedMesh[]): PaintedMesh {
  const positions = new Float32Array(meshes.reduce((sum, m) => sum + m.positions.length, 0))
  const indices = new Uint32Array(meshes.reduce((sum, m) => sum + m.indices.length, 0))
  const roofs = { sloping: 0, flat: 0 }
  let at = 0
  const add = (range: (m: PaintedMesh) => [number, number]) => {
    let point = 0
    for (const mesh of meshes) {
      const [from, to] = range(mesh)
      for (let i = from; i < to; i++) indices[at++] = mesh.indices[i] + point
      point += mesh.positions.length / 3
    }
  }
  let filled = 0
  for (const mesh of meshes) {
    positions.set(mesh.positions, filled)
    filled += mesh.positions.length
  }
  add((m) => [0, m.roofs.sloping])
  roofs.sloping = at
  add((m) => [m.roofs.sloping, m.roofs.flat])
  roofs.flat = at
  add((m) => [m.roofs.flat, m.indices.length])
  return { positions, indices, roofs }
}
