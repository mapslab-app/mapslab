import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { apply, columnOf, featureZoom, mercatorToModel, tilesCovering, type Affine, type Frame, type TileId } from '../core/project'
import { getBytes, inParallel, type FeatureSource, type Features, type GetBytes, type Ring } from './source'

const GRASS_LANDUSE = new Set(['cemetery', 'pitch', 'zoo', 'playground', 'stadium'])
/** Everything else that is mapped, such as sand, stays terrain. */
const LANDCOVER: Record<string, 'ice' | 'rock' | 'forest' | 'grass'> = {
  ice: 'ice', rock: 'rock', wood: 'forest', grass: 'grass', farmland: 'grass', wetland: 'grass',
}

/** The limit in OpenFreeMap's terms for downloading an area. */
const PARALLEL = 4

const TILE_JSON = 'https://tiles.openfreemap.org/planet'

/** The address of the current map tiles, with places for zoom, column and row. */
export async function mapTiles(get: GetBytes, signal?: AbortSignal, tileJson = TILE_JSON): Promise<string> {
  const index = await get(tileJson, signal)
  if (!index) throw new Error('The map data index is missing')
  const template = JSON.parse(new TextDecoder().decode(index)).tiles?.[0]
  if (typeof template !== 'string' || !template.startsWith('https://')) throw new Error('The map data index names no tiles')
  return template
}
export const tileUrl = (template: string, id: TileId) =>
  template.replace('{z}', String(id.z)).replace('{x}', String(columnOf(id))).replace('{y}', String(id.y))

/** Built-up land. Schools and hospitals lie in the middle of towns. */
const TOWN_LANDUSE = new Set(['residential', 'suburb', 'quarter', 'neighbourhood', 'commercial', 'industrial', 'retail', 'school', 'university', 'college', 'hospital', 'railway'])

/** Vector tiles in the OpenMapTiles schema. */
export function openFreeMap(tileJson = TILE_JSON, get: GetBytes = getBytes): FeatureSource {
  return {
    attribution: ['© OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright)', '© OpenMapTiles (https://openmaptiles.org)', 'OpenFreeMap'],
    async load(frame, signal) {
      const template = await mapTiles(get, signal, tileJson)
      const z = featureZoom(frame)
      const features: Features = {
        water: [], ice: [], rock: [], forest: [], grass: [], town: [], streams: [], roads: [], buildings: [],
      }
      const wanted = tilesCovering(frame, z)
      const found = new Map<TileId, Uint8Array>()
      await inParallel(wanted, PARALLEL, async (id) => {
        const bytes = await get(tileUrl(template, id), signal)
        if (bytes?.length) found.set(id, bytes)
      })
      // In a fixed order, so the same place always gives the same model.
      for (const id of wanted) {
        const bytes = found.get(id)
        if (bytes) readTile(bytes, id, frame, features)
      }
      return features
    },
  }
}

function readTile(bytes: Uint8Array, { z, x, y }: TileId, frame: Frame, out: Features) {
  const { layers } = new VectorTile(new PbfReader(bytes))
  const toModel = mercatorToModel(frame)
  const n = 2 ** z

  function* each(name: string, type: 2 | 3) {
    const layer = layers[name]
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const feature = layer.feature(i)
      if (feature.type === type) yield { p: feature.properties, rings: project(feature, toModel, n, x, y) }
    }
  }

  for (const { p, rings } of each('water', 3)) if (p.brunnel !== 'tunnel') out.water.push(...rings)
  for (const { p, rings } of each('waterway', 2)) {
    if (p.brunnel !== 'tunnel') for (const line of rings) out.streams.push({ line, kind: String(p.class) })
  }
  for (const { p, rings } of each('landcover', 3)) {
    const cover = LANDCOVER[String(p.class)]
    if (cover) out[cover].push(...rings)
  }
  for (const { p, rings } of each('landuse', 3)) {
    if (GRASS_LANDUSE.has(String(p.class))) out.grass.push(...rings)
    else if (TOWN_LANDUSE.has(String(p.class))) out.town.push(...rings)
  }
  for (const { p, rings } of each('transportation', 2)) {
    if (p.brunnel !== 'tunnel') for (const line of rings) out.roads.push({ line, kind: String(p.class), bridge: p.brunnel === 'bridge' })
  }
  for (const { p, rings } of each('building', 3)) {
    const height = Number(p.render_height)
    if (!p.hide_3d) out.buildings.push({ rings, height: height > 0 ? height : 5 })
  }
}

function project(feature: VectorTileFeature, toModel: Affine, n: number, x: number, y: number): Ring[] {
  return feature.loadGeometry().map((ring) => {
    const points = ring.map((q) => apply(toModel, (x + q.x / feature.extent) / n, (y + q.y / feature.extent) / n))
    // Tile polygons wind clockwise as seen on the map.
    return feature.type === 3 ? points.reverse() : points
  })
}
