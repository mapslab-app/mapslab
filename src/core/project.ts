export const EARTH = 40075016.686

/** The selected area: a rectangle on the ground and the print it becomes. */
export type Frame = {
  center: [lon: number, lat: number]
  /** Clockwise from north, in degrees. */
  rotation: number
  /** Model width and depth in mm. */
  size: [number, number]
  /** Ground metres per model width. */
  groundWidth: number
}

export type Affine = [a: number, b: number, c: number, d: number, e: number, f: number]

export const mmPerMeter = (f: Frame) => f.size[0] / f.groundWidth
export const scaleOf = (f: Frame) => Math.round(1000 / mmPerMeter(f))

export function toMercator([lon, lat]: [number, number]): [number, number] {
  const s = Math.sin((lat * Math.PI) / 180)
  return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]
}

export function fromMercator([x, y]: [number, number]): [number, number] {
  return [(x - 0.5) * 360, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI]
}

/** Mercator (0..1) to model mm. Mercator stretch is constant enough within one print to treat as linear. */
export function mercatorToModel(f: Frame): Affine {
  const [cx, cy] = toMercator(f.center)
  const k = EARTH * Math.cos((f.center[1] * Math.PI) / 180) * mmPerMeter(f)
  const r = (f.rotation * Math.PI) / 180
  const a = k * Math.cos(r)
  const b = k * Math.sin(r)
  // Mercator y points south, model y points north.
  return [a, b, b, -a, f.size[0] / 2 - a * cx - b * cy, f.size[1] / 2 - b * cx + a * cy]
}

export const apply = ([a, b, c, d, e, f]: Affine, x: number, y: number): [number, number] => [
  a * x + b * y + e,
  c * x + d * y + f,
]

export function invert([a, b, c, d, e, f]: Affine): Affine {
  const det = a * d - b * c
  return [d / det, -b / det, -c / det, a / det, (b * f - d * e) / det, (c * e - a * f) / det]
}

/** Corners in lon/lat, starting front left and going counterclockwise. */
export function corners(f: Frame): [number, number][] {
  const back = invert(mercatorToModel(f))
  const [w, h] = f.size
  return ([[0, 0], [w, 0], [w, h], [0, h]] as const).map(([x, y]) => fromMercator(apply(back, x, y)))
}

export type TileId = { z: number; x: number; y: number }

export function tilesCovering(f: Frame, z: number): TileId[] {
  const n = 2 ** z
  const points = corners(f).map(toMercator)
  const xs = points.map((p) => Math.floor(p[0] * n))
  const ys = points.map((p) => Math.floor(p[1] * n))
  const tiles: TileId[] = []
  for (let y = Math.max(0, Math.min(...ys)); y <= Math.min(n - 1, Math.max(...ys)); y++) {
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) tiles.push({ z, x, y })
  }
  return tiles
}

const MAX_TILES = 48
/** The first zoom with buildings, so it is worth more tiles than usual. */
const BUILDING_ZOOM = 13
const MAX_TILES_WITH_BUILDINGS = 90

/** The most detailed map zoom that covers the frame with a reasonable download. */
export function featureZoom(f: Frame): number {
  let z = 14
  while (z > 6 && tilesCovering(f, z).length > (z === BUILDING_ZOOM ? MAX_TILES_WITH_BUILDINGS : MAX_TILES)) z--
  return z
}

export const hasBuildings = (f: Frame) => featureZoom(f) >= BUILDING_ZOOM
