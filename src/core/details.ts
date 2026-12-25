import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import type { BuildingMesh, BuildingPart, Details } from '../sources/details'
import type { HeightGrid, Ring } from '../sources/source'
import { touches, type Arena } from './layers'
import { fit, ringArea } from './roofs'
import { roofSolid, slopedRoof, usualRise } from './shapes'
import { heightAt, type Surface } from './terrain'

/** Roof patches smaller than this, such as chimneys, are lost to the nozzle anyway. In mm². */
const SPECK = 0.12
/** Detail that is merged away before the pieces are joined, in mm. */
const FINE = 0.04

export type DetailOptions = {
  mmPerMeter: number
  buildingScale: number
  minFeature: number
  layerHeight: number
  /** How far buildings reach into the ground, in mm. */
  embed: number
  /** Least height above the ground, in mm. */
  clearance: number
  /** Clockwise from north, in degrees. */
  rotation: number
}
export type DetailedBuildings = {
  solids: Manifold[]
  /** The ground they take, before anything too thin is dropped. */
  rings: Ring[]
}

/** Turns surveyed or described buildings into closed solids that stand on the printed ground. */
export function detailedBuildings(
  wasm: ManifoldToplevel, arena: Arena, source: Details, grid: HeightGrid, ground: Surface, o: DetailOptions,
): DetailedBuildings {
  const meters: Surface = { ...ground, z: grid.meters }
  const solids: Manifold[] = []
  const rings: Ring[] = []
  const snap = (z: number) => Math.round(z / o.layerHeight) * o.layerHeight
  const perMeter = o.mmPerMeter * o.buildingScale
  const offset = source.datum === 'ellipsoid' ? seaLevel(source.meshes, meters) : 0

  for (const mesh of source.meshes) {
    const { points } = mesh
    const stand = standing(points, 3)
    const height = (z: number) => Math.max(stand.printed + (z - offset - stand.meters) * perMeter, stand.least)
    for (const patch of roofPatches(mesh)) {
      if (patch.area < SPECK || !patch.outline.some((ring) => touches(ring, ground.size))) continue
      const raw = arena.keep(new wasm.Manifold(columnMesh(wasm, points, patch.triangles, height, stand.floor)))
      if (raw.status() !== 'NoError' || raw.isEmpty()) continue
      // Joining thousands of solids is the slow part, and it is faster with fewer triangles.
      const solid = arena.keep(raw.simplify(FINE))
      if (solid.isEmpty()) continue
      solids.push(solid)
      rings.push(...patch.outline)
    }
  }
  for (const part of source.parts) described(part)
  return { solids, rings }

  /** Where a building meets the ground. */
  function standing(points: ArrayLike<number>, stride: number) {
    let [low, high, meter] = [Infinity, -Infinity, Infinity]
    for (let i = 0; i < points.length; i += stride) {
      const z = heightAt(ground, points[i], points[i + 1])
      low = Math.min(low, z)
      high = Math.max(high, z)
      meter = Math.min(meter, heightAt(meters, points[i], points[i + 1]))
    }
    return { printed: low, meters: meter, least: snap(high + o.clearance), floor: Math.max(o.layerHeight, snap(low - o.embed)) }
  }

  function described({ rings: own, bottom, top, roof }: BuildingPart) {
    const area: CrossSection = arena.keep(new wasm.CrossSection(own.filter((r) => r.length > 2)))
    if (area.isEmpty()) return
    const stand = standing(own.flat(2), 2)
    const floor = bottom > 0 ? stand.printed + bottom * perMeter : stand.floor
    const total = Math.max(stand.printed + top * perMeter, floor + o.layerHeight, bottom > 0 ? 0 : stand.least)
    const outer = own[0]
    const halfWidth = fit(outer).halfWidth / o.mmPerMeter
    const rise = roof ? Math.min((roof.height ?? usualRise(roof.shape, halfWidth, top - bottom)) * perMeter, total - floor) : 0
    const column = (z: number) => arena.keep(arena.keep(area.extrude(z - floor)).translate(0, 0, floor))
    const falls = roof?.direction === undefined ? undefined : ((90 - roof.direction + o.rotation) * Math.PI) / 180
    if (roof?.shape === 'skillion' && rise > o.layerHeight) {
      solids.push(slopedRoof(arena, area, outer, floor, total - rise, rise, falls))
      rings.push(...own)
      return
    }
    const shaped = roof && own.length === 1 && rise > o.layerHeight
      && roofSolid(wasm, arena, outer, roof.shape, floor, total - rise, rise, o.minFeature, { across: roof.across })
    if (shaped) {
      const trimmed = arena.keep(shaped.intersect(column(total + 1)))
      if (trimmed.isEmpty()) solids.push(column(total))
      else solids.push(trimmed)
    } else solids.push(column(total))
    rings.push(...own)
  }
}

/** Surveyed heights can count from the ellipsoid, tens of metres off. Most buildings start at the ground, which tells the difference. */
function seaLevel(meshes: BuildingMesh[], meters: Surface): number {
  const gaps = meshes.map(({ points }) => {
    let [x, y, low] = [0, 0, Infinity]
    for (let i = 0; i < points.length; i += 3) if (points[i + 2] < low) [x, y, low] = [points[i], points[i + 1], points[i + 2]]
    return low - heightAt(meters, x, y)
  }).sort((a, b) => a - b)
  return gaps[gaps.length >> 1] ?? 0
}

type Patch = { triangles: number[]; outline: Ring[]; /** On the ground plan, in mm². */ area: number }

/**
 * The parts of a building that face up, as patches of connected triangles. Survey models have holes, missing floors
 * and loose walls, but a roof patch pulled down to the ground is always closed. Overhangs get filled, which also prints better.
 */
export function roofPatches({ points, triangles }: BuildingMesh): Patch[] {
  // Copies of a corner are joined at about a hundredth of a millimeter.
  const ids = new Map<string, number>()
  const joined = Array.from({ length: points.length / 3 }, (_, i) => {
    const key = `${Math.round(points[i * 3] * 100)},${Math.round(points[i * 3 + 1] * 100)},${Math.round(points[i * 3 + 2] * 50)}`
    const known = ids.get(key)
    if (known === undefined) ids.set(key, i)
    return known ?? i
  })
  const count = joined.length
  const edges = new Map<number, number>()
  const faces: [number, number, number][] = []
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [joined[triangles[i]], joined[triangles[i + 1]], joined[triangles[i + 2]]]
    if (a === b || b === c || a === c) continue
    const [ax, ay] = [points[a * 3], points[a * 3 + 1]]
    const up = (points[b * 3] - ax) * (points[c * 3 + 1] - ay) - (points[c * 3] - ax) * (points[b * 3 + 1] - ay)
    if (up < 1e-6) continue
    const own = [a * count + b, b * count + c, c * count + a]
    if (own.some((e) => edges.has(e))) continue
    for (const e of own) edges.set(e, faces.length)
    faces.push([a, b, c])
  }
  const opposite = (a: number, b: number) => edges.get(b * count + a)
  // A surface that winds over itself would become a solid with walls inside, so what lies above goes in a patch of its own.
  const corners = faces.map((face) => face.flatMap((i) => [points[i * 3], points[i * 3 + 1]]))
  const patchOf = new Int32Array(faces.length).fill(-1)
  const patches: Patch[] = []
  for (let first = 0; first < faces.length; first++) {
    if (patchOf[first] >= 0) continue
    const own = patches.length
    patchOf[first] = own
    const queue = [first]
    for (let at = 0; at < queue.length; at++) {
      const [a, b, c] = faces[queue[at]]
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const other = opposite(p, q)
        if (other === undefined || patchOf[other] >= 0 || queue.some((f) => overlap(corners[f], corners[other]))) continue
        patchOf[other] = own
        queue.push(other)
      }
    }
    const next = new Map<number, number[]>()
    for (const face of queue) {
      const [a, b, c] = faces[face]
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const other = opposite(p, q)
        if (other === undefined || patchOf[other] !== own) next.set(p, [...(next.get(p) ?? []), q])
      }
    }
    const outline: Ring[] = []
    for (const start of next.keys()) {
      const ring: Ring = []
      for (let at: number | undefined = start; at !== undefined; at = next.get(at)?.pop()) ring.push([points[at * 3], points[at * 3 + 1]])
      if (ring.length > 3) outline.push(ring.slice(0, -1))
    }
    patches.push({ triangles: queue.flatMap((f) => faces[f]), outline, area: outline.reduce((sum, ring) => sum + ringArea(ring), 0) })
  }
  return patches
}

/** Whether two counterclockwise triangles share more than an edge on the ground plan. */
function overlap(s: number[], t: number[]): boolean {
  const apart = (a: number[], b: number[]) => [0, 2, 4].some((i) => {
    const [x, y] = [a[i], a[i + 1]]
    const [dx, dy] = [a[(i + 2) % 6] - x, a[(i + 3) % 6] - y]
    const slack = 1e-3 * Math.hypot(dx, dy)
    return [0, 2, 4].every((j) => dx * (b[j + 1] - y) - dy * (b[j] - x) < slack)
  })
  return !apart(s, t) && !apart(t, s)
}

/** A roof patch pulled down to `floor`. */
function columnMesh(wasm: ManifoldToplevel, points: Float64Array, triangles: number[], height: (z: number) => number, floor: number) {
  const numbers = new Map<number, number>()
  const top: number[] = []
  const local = triangles.map((i) => {
    let to = numbers.get(i)
    if (to === undefined) {
      numbers.set(i, (to = top.length / 3))
      top.push(points[i * 3], points[i * 3 + 1], height(points[i * 3 + 2]))
    }
    return to
  })
  const n = top.length / 3
  const positions = new Float32Array(2 * top.length)
  positions.set(top)
  for (let i = 0; i < n; i++) positions.set([top[i * 3], top[i * 3 + 1], floor], (n + i) * 3)
  const directed = new Set<number>()
  for (let i = 0; i < local.length; i += 3) for (let k = 0; k < 3; k++) directed.add(local[i + k] * n + local[i + ((k + 1) % 3)])
  const indices: number[] = []
  for (let i = 0; i < local.length; i += 3) {
    const [a, b, c] = [local[i], local[i + 1], local[i + 2]]
    indices.push(a, b, c, n + a, n + c, n + b)
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      if (!directed.has(q * n + p)) indices.push(p, n + p, n + q, p, n + q, q)
    }
  }
  return new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: Uint32Array.from(indices) })
}
