import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { apply, featureZoom, mercatorToModel, tilesCovering, type Affine, type Frame, type TileId } from '../core/project'
import { getBytes, inParallel, type FeatureSource, type Features, type GetBytes, type Ring } from './source'

const GRASS_LANDUSE = new Set(['cemetery', 'pitch', 'zoo', 'playground', 'stadium'])
/** Everything else that is mapped, such as sand, stays terrain. */
const LANDCOVER: Record<string, 'ice' | 'rock' | 'forest' | 'grass'> = {
  ice: 'ice', rock: 'rock', wood: 'forest', grass: 'grass', farmland: 'grass', wetland: 'grass',
}

/** The limit in OpenFreeMap's terms for downloading an area. */
const PARALLEL = 4

/** Vector tiles in the OpenMapTiles schema. */
export function openFreeMap(tileJson = 'https://tiles.openfreemap.org/planet', get: GetBytes = getBytes): FeatureSource {
  return {
    attribution: ['© OpenStreetMap contributors (ODbL)', '© OpenMapTiles', 'OpenFreeMap'],
    async load(frame, signal) {
      const index = await get(tileJson, signal)
      if (!index) throw new Error('The map data index is missing')
      const { tiles: [template] } = JSON.parse(new TextDecoder().decode(index))

      const z = featureZoom(frame)
      const features: Features = {
        water: [], ice: [], rock: [], forest: [], grass: [], streams: [], roads: [], buildings: [],
      }
      await inParallel(tilesCovering(frame, z), PARALLEL, async (id) => {
        const url = template.replace('{z}', id.z).replace('{x}', id.x).replace('{y}', id.y)
        const bytes = await get(url, signal)
        if (bytes?.length) readTile(bytes, id, frame, features)
      })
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
  for (const { p, rings } of each('landuse', 3)) if (GRASS_LANDUSE.has(String(p.class))) out.grass.push(...rings)
  for (const { p, rings } of each('transportation', 2)) {
    if (p.brunnel !== 'tunnel') for (const line of rings) out.roads.push({ line, kind: String(p.class) })
  }
  for (const { p, rings } of each('building', 3)) {
    if (!p.hide_3d) out.buildings.push({ rings, height: Number(p.render_height) || 5 })
  }
}

function project(feature: VectorTileFeature, toModel: Affine, n: number, x: number, y: number): Ring[] {
  return feature.loadGeometry().map((ring) => {
    const points = ring.map((q) => apply(toModel, (x + q.x / feature.extent) / n, (y + q.y / feature.extent) / n))
    // Tile polygons wind clockwise as seen on the map.
    return feature.type === 3 ? points.reverse() : points
  })
}
