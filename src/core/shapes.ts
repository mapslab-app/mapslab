import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Ring } from '../sources/source'
import type { Arena } from './layers'
import { fit, PITCH, ringArea } from './roofs'

/** Roof shapes as the map names them. */
export const ROOF_SHAPES = [
  'flat', 'gabled', 'hipped', 'half_hipped', 'pyramidal', 'skillion', 'gambrel', 'mansard', 'saltbox', 'round', 'dome', 'onion', 'spherical',
] as const
export type RoofShape = (typeof ROOF_SHAPES)[number]

const arc = (steps: number, to: number) => Array.from({ length: steps + 1 }, (_, i) => (i / steps) * to)
const circle = (radius: number, z: number): [number, number, number][] =>
  arc(23, (23 / 24) * 2 * Math.PI).map((a) => [radius * Math.cos(a), radius * Math.sin(a), z])

/**
 * Corners of a roof over a rectangle: along the ridge, across it (both -1 to 1), and height (0 to 1).
 * `end` is how far a slope of the same pitch reaches in from the short side.
 */
function outline(shape: RoofShape, end: number, ridge: number): [number, number, number][] {
  const base: [number, number, number][] = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]
  const bar = (u: number, v: number, z: number, at = 0): [number, number, number][] =>
    [[-u, at - v, z], [u, at - v, z], [u, at + v, z], [-u, at + v, z]]
  switch (shape) {
    case 'gabled': return [...base, ...bar(1, ridge, 1)]
    case 'hipped': return [...base, ...bar(Math.max(0.02, 1 - end), ridge, 1)]
    case 'half_hipped': return [...base, ...bar(1, 0.5, 0.5), ...bar(Math.max(0.02, 1 - end / 2), ridge, 1)]
    case 'pyramidal': return [...base, ...bar(ridge * end, ridge, 1)]
    case 'gambrel': return [...base, ...bar(1, 0.6, 0.65), ...bar(1, ridge, 1)]
    case 'mansard': return [...base, ...bar(1 - 0.3 * end, 0.7, 1)]
    case 'saltbox': return [...base, ...bar(1, ridge, 1, 0.35)]
    case 'round': return arc(12, Math.PI).flatMap((a) => [-1, 1].map((u): [number, number, number] => [u, Math.cos(a), Math.sin(a)]))
    case 'dome': case 'spherical': return arc(6, Math.PI / 2).flatMap((a) => circle(Math.max(0.02, Math.cos(a)), Math.sin(a)))
    case 'onion': return [...arc(5, 1).flatMap((a) => circle(Math.cos(a), 0.7 * Math.sin(a))), ...circle(ridge / 2, 1)]
    case 'skillion': case 'flat': return []
  }
}

/** Metres from the eaves to the top, for a roof whose height the map does not give. */
export function usualRise(shape: RoofShape, halfWidth: number, height: number): number {
  if (shape === 'flat') return 0
  const rise = ['dome', 'round', 'spherical'].includes(shape) ? halfWidth : shape === 'onion' ? 2.5 * halfWidth : PITCH * halfWidth
  return Math.min(rise, 0.6 * height)
}

/** The roof as a solid from `floor` over `eaves` to `eaves + rise`. It overlaps the outline, which has to trim it. */
export function roofSolid(
  wasm: ManifoldToplevel, arena: Arena, ring: Ring, shape: RoofShape, floor: number, eaves: number, rise: number, ridge: number,
  turn: { across: boolean },
): Manifold | null {
  const box = fit(ring)
  // On an L or a courtyard a single roof would be wrong in most places.
  if (shape === 'flat' || rise <= 0 || !(Math.abs(ringArea(ring)) > 0.7 * 4 * box.halfLength * box.halfWidth)) return null
  const round = ['dome', 'onion', 'spherical'].includes(shape)
  let { along: [ux, uy], halfLength, halfWidth } = box
  if (turn.across && !round) [ux, uy, halfLength, halfWidth] = [-uy, ux, halfWidth, halfLength]
  const points = outline(shape, Math.min(1, halfWidth / halfLength), Math.min(0.5, ridge / 2 / halfWidth))
  const at = (u: number, v: number, z: number): [number, number, number] => [
    box.center[0] + u * halfLength * ux - v * halfWidth * uy, box.center[1] + u * halfLength * uy + v * halfWidth * ux, z,
  ]
  const foot = round ? circle(1, 0) : outline('pyramidal', 1, 0.1).slice(0, 4)
  return arena.keep(wasm.Manifold.hull([
    ...foot.map(([u, v]) => at(u, v, floor)), ...points.map(([u, v, z]) => at(u, v, eaves + z * rise)),
  ]))
}

/**
 * One plane from edge to edge, over an outline of any shape. Towers that taper are often mapped as several of these.
 * `falls` points downhill, counterclockwise from the x axis in radians.
 */
export function slopedRoof(arena: Arena, area: CrossSection, ring: Ring, floor: number, eaves: number, rise: number, falls?: number): Manifold {
  const { along } = fit(ring)
  const [dx, dy] = falls === undefined ? [-along[1], along[0]] : [-Math.cos(falls), -Math.sin(falls)]
  const reach = ring.map(([x, y]) => x * dx + y * dy)
  const [low, high] = [Math.min(...reach), Math.max(...reach)]
  return arena.keep(arena.keep(area.extrude(1)).warp((v) => {
    v[2] = v[2] > 0.5 ? Math.max(floor + 0.01, eaves + (rise * (v[0] * dx + v[1] * dy - low)) / (high - low)) : floor
  }))
}
