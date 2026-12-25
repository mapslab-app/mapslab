import type { Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Building, Ring } from '../sources/source'

/** What passes for a small house, in metres. Everything else stays flat. */
const HOUSE = { minWidth: 4.5, maxWidth: 14, maxLength: 25, minArea: 35, maxHeight: 15 }
/** Share of its bounding rectangle a simple outline fills. An L shape fills less. */
const SIMPLE = 0.85
/** Metres of rise per metre from the eaves to the ridge. */
export const PITCH = 0.75
const TYPICAL_WIDTH = 8
/** Houses closer than this many metres share a wall. */
const WALL = 0.5

/** The widest area, in ground metres, where the roof of a typical house still prints as a slope. */
export function roofRange(modelWidth: number, buildingScale: number, layerHeight: number, minFeature: number): number {
  const rise = (PITCH * TYPICAL_WIDTH * buildingScale) / 2
  return modelWidth * Math.min(rise / (2.5 * layerHeight), TYPICAL_WIDTH / (1.5 * minFeature))
}

type Point = [number, number]
type Box = {
  center: Point
  /** Unit vector along the length. */
  along: Point
  halfLength: number
  halfWidth: number
}
/** A gable in mm. It goes on top of the mapped height, because that is often a floor count or a default. */
export type Roof = Box & {
  rise: number
  /** Width of the flat strip on top, so the ridge can be printed. */
  ridge: number
  /** How far the gable runs past both ends. The outline trims it, and no gap is left between joined houses. */
  overlap: number
}

export type RoofOptions = {
  mmPerMeter: number
  buildingScale: number
  layerHeight: number
  minFeature: number
  /** The part of an outline inside the frame. */
  clip: (ring: Ring) => Ring[]
}

/** Guesses a gable for every small house with a simple outline. */
export function guessRoofs(buildings: Building[], o: RoofOptions): Map<Building, Roof[]> {
  const k = o.mmPerMeter
  const houses = buildings
    .filter((b) => b.height <= HOUSE.maxHeight)
    .flatMap((building) =>
      solidOutlines(building.rings).flatMap(o.clip).map((ring) => ({ building, area: ringArea(ring), box: fit(ring) })))
    .filter(({ area, box }) => {
      const width = 2 * box.halfWidth
      return width >= Math.max(HOUSE.minWidth * k, 1.5 * o.minFeature) && width <= HOUSE.maxWidth * k
        && 2 * box.halfLength <= HOUSE.maxLength * k
        && area >= HOUSE.minArea * k * k && area >= SIMPLE * width * 2 * box.halfLength
    })
    .sort((a, b) => b.area - a.area)

  const cell = HOUSE.maxLength * k
  const grid = new Map<string, Box[]>()
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`
  const houseAt = (p: Point) => {
    for (const dx of [-cell, 0, cell]) {
      for (const dy of [-cell, 0, cell]) {
        if (grid.get(key(p[0] + dx, p[1] + dy))?.some((box) => contains(box, p))) return true
      }
    }
    return false
  }
  // Neighboring map tiles repeat houses near their border, sometimes cut short.
  const unique = houses.filter(({ box }) => {
    if (houseAt(box.center)) return false
    const at = key(...box.center)
    grid.set(at, [...(grid.get(at) ?? []), box])
    return true
  })

  const roofs = new Map<Building, Roof[]>()
  for (const { building, box } of unique) {
    const { center, halfLength, halfWidth } = box
    const across: Point = [-box.along[1], box.along[0]]
    const joined = (dir: Point, reach: number) =>
      [1, -1].some((side) => houseAt(move(center, dir, side * (reach + WALL * k))))
    const atEnds = joined(box.along, halfLength)
    // In a row of houses the ridge follows the row, unless the houses are too deep for that.
    const turn = !atEnds && 2 * halfLength <= HOUSE.maxWidth * k && joined(across, halfWidth)
    const [along, length, width] = turn ? [across, halfWidth, halfLength] : [box.along, halfLength, halfWidth]
    const rise = Math.round((PITCH * width * o.buildingScale) / o.layerHeight) * o.layerHeight
    if (rise < 1.5 * o.layerHeight) continue
    const roof = { center, along, halfLength: length, halfWidth: width, rise, ridge: o.minFeature, overlap: WALL * k }
    roofs.set(building, [...(roofs.get(building) ?? []), roof])
  }
  return roofs
}

/** Points along both edges of the ridge. A roof is only sound where all of them lie on the house. */
export function ridgePoints({ center, along, halfLength, ridge }: Roof): Point[] {
  return [-0.9, -0.45, 0, 0.45, 0.9].flatMap((t) =>
    [-0.45, 0.45].map((s) => move(move(center, along, t * halfLength), [-along[1], along[0]], s * ridge)))
}

/** The gable as a solid from `bottom` up, with the slopes starting at `eaves`. */
export function gable(wasm: ManifoldToplevel, roof: Roof, bottom: number, eaves: number): Manifold {
  const { center, along, halfLength, halfWidth, rise, ridge, overlap } = roof
  const profile = [[halfWidth, bottom], [halfWidth, eaves], [ridge / 2, eaves + rise]]
  return wasm.Manifold.hull([-1, 1].flatMap((end) => {
    const middle = move(center, along, end * (halfLength + overlap))
    return profile.flatMap(([out, z]) =>
      [-out, out].map((s): [number, number, number] => [...move(middle, [-along[1], along[0]], s), z]))
  }))
}

const move = ([x, y]: Point, [dx, dy]: Point, by: number): Point => [x + dx * by, y + dy * by]

function contains({ center, along: [ux, uy], halfLength, halfWidth }: Box, [x, y]: Point): boolean {
  const [dx, dy] = [x - center[0], y - center[1]]
  return Math.abs(dx * ux + dy * uy) <= halfLength && Math.abs(dy * ux - dx * uy) <= halfWidth
}

/** Positive for outer rings, negative for holes. */
export const ringArea = (ring: Ring) => ring.reduce((sum, [x, y], i) => {
  const [nx, ny] = ring[(i + 1) % ring.length]
  return sum + (x * ny - nx * y) / 2
}, 0)

/** One feature can hold many buildings: each outer ring is followed by its courtyards. */
const solidOutlines = (rings: Ring[]) => rings.filter((ring, i) => ringArea(ring) > 0 && !(rings[i + 1] && ringArea(rings[i + 1]) < 0))

/** The smallest rectangle around the outline, which always lies flush with one of its sides. */
export function fit(ring: Ring): Box {
  let best: Box = { center: [0, 0], along: [1, 0], halfLength: Infinity, halfWidth: Infinity }
  ring.forEach(([x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length]
    const side = Math.hypot(nx - x, ny - y)
    if (side < 1e-6) return
    const [ux, uy] = [(nx - x) / side, (ny - y) / side]
    const [u0, u1] = range(ring.map(([px, py]) => px * ux + py * uy))
    const [v0, v1] = range(ring.map(([px, py]) => py * ux - px * uy))
    if (!((u1 - u0) * (v1 - v0) < 4 * best.halfLength * best.halfWidth)) return
    const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2]
    const [a, b] = [(u1 - u0) / 2, (v1 - v0) / 2]
    best = {
      center: [u * ux - v * uy, u * uy + v * ux],
      along: a >= b ? [ux, uy] : [-uy, ux],
      halfLength: Math.max(a, b), halfWidth: Math.min(a, b),
    }
  })
  return best
}

const range = (values: number[]) => [Math.min(...values), Math.max(...values)]
