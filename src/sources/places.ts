import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { EARTH, tilesCovering, toMercator } from '../core/project'
import { mapTiles, tileUrl } from './openfreemap'
import { getBytes, type GetBytes } from './source'

export type Settlement = { name: string; kind: string; /** Lower is more important. */ rank: number; /** From the spot, in metres. */ away: number }

/** How far each kind of settlement gives its name to the land around it, in metres. */
const REACH: Record<string, number> = { city: 8000, town: 3000, village: 1500 }
/** Frames wider than this take the name of the most important place in them. */
export const WIDE = 40_000

/** The settlement a spot belongs to. In a wide frame, the most important one in view. */
export function nameOf(places: Settlement[], ground: number): string | null {
  const wide = ground > WIDE
  const near = places.filter(({ kind, away }) => REACH[kind] && away < (wide ? ground / 2 : 20_000))
  // The centers of the largest cities are far from their edges.
  const distance = ({ kind, rank, away }: Settlement) => away / (REACH[kind] * (rank <= 3 ? 2 : 1))
  near.sort((a, b) => (wide ? a.rank - b.rank : distance(a) - distance(b)) || a.away - b.away)
  return near[0]?.name ?? null
}

/** Names a spot from the map tiles, in the given language where the map knows it. */
export async function placeAt(at: [number, number], ground: number, language: string, get: GetBytes = getBytes): Promise<string | null> {
  const template = await mapTiles(get)
  const [zoom, width] = ground > WIDE ? [8, ground] : [10, 20_000]
  const spot = toMercator(at)
  const meters = EARTH * Math.cos((at[1] * Math.PI) / 180)
  const tiles = tilesCovering({ center: at, rotation: 0, size: [100, 100], groundWidth: width }, zoom)
  const places = await Promise.all(tiles.map(async (id): Promise<Settlement[]> => {
    const bytes = await get(tileUrl(template, id))
    const layer = bytes?.length ? new VectorTile(new PbfReader(bytes)).layers.place : undefined
    return Array.from({ length: layer?.length ?? 0 }, (_, i) => {
      const feature = layer!.feature(i)
      const [[point]] = feature.loadGeometry()
      const p = feature.properties
      const [x, y] = [(id.x + point.x / feature.extent) / 2 ** id.z, (id.y + point.y / feature.extent) / 2 ** id.z]
      return {
        name: String(p[`name:${language}`] ?? p.name ?? ''), kind: String(p.class), rank: Number(p.rank ?? 99),
        away: Math.hypot(x - spot[0], y - spot[1]) * meters,
      }
    }).filter((place) => place.name)
  }))
  return nameOf(places.flat(), ground)
}
