import { VectorTile } from '@mapbox/vector-tile'
import type { DecoderModule } from 'draco3dgltf'
import { PbfReader } from 'pbf'
import { PMTiles } from 'pmtiles'
import { once } from '../core/once'
import { apply, columnOf, corners, mercatorToModel, tileCount, tilesCovering, toMercator, type Frame } from '../core/project'
import { DETAIL_RANGE } from '../core/range'
import { ROOF_SHAPES, type RoofShape } from '../core/shapes'
import { getBytes, inParallel, type GetBytes, type Ring } from './source'
import { loadTiles3d, type GeoMesh } from './tiles3d'

/** Points are x and y in model mm and height in metres. */
export type BuildingMesh = { points: Float64Array; triangles: Uint32Array }
/** A building, or one part of it, described by numbers. Heights are metres above the ground. */
export type BuildingPart = {
  rings: Ring[]; bottom: number; top: number
  roof: { shape: RoofShape; height?: number; /** Compass direction the roof falls toward. */ direction?: number; across: boolean } | null
}
export type Details = {
  /** Shown to the user. */
  name: string
  attribution: string[]
  meshes: BuildingMesh[]
  /** What the heights of the meshes count from. */
  datum: 'sea' | 'ellipsoid'
  parts: BuildingPart[]
}
export interface DetailSource {
  /** Returns null where nothing better than the plain map is known. */
  load(frame: Frame, signal?: AbortSignal): Promise<Details | null>
}

type Survey = Pick<Details, 'name' | 'attribution' | 'datum'> & { url: string; box: [west: number, south: number, east: number, north: number] }
/** Official surveys. All of them allow use, changes and sharing as long as they are named. */
const SURVEYS: Survey[] = [
  {
    name: 'swissBUILDINGS3D', attribution: ['Buildings: ©swisstopo, swissBUILDINGS3D, simplified'], datum: 'sea',
    url: 'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json', box: [5.95, 45.8, 10.5, 47.82],
  },
  {
    name: '3DBAG', datum: 'ellipsoid',
    attribution: ['Buildings: © 3DBAG by tudelft3d and 3DGI, simplified (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/)'],
    url: 'https://data.3dbag.nl/latest/cesium3dtiles/lod22/tileset.json', box: [3.3, 50.75, 7.25, 53.6],
  },
]

const OVERTURE = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/'
const ZOOM = 14
const MAX_TILES = 24

export function details(draco: () => Promise<DecoderModule>, get: GetBytes = getBytes): DetailSource {
  /** Only the last two monthly releases stay online. */
  const archive = once(async () => {
    const list = await get(`${OVERTURE}?list-type=2&delimiter=/&prefix=tiles/`)
    const releases = [...new TextDecoder().decode(list ?? new Uint8Array()).matchAll(/<Prefix>(tiles\/\d[^<]*)<\/Prefix>/g)].map((m) => m[1]).sort()
    if (!releases.length) throw new Error('No building release found')
    return new PMTiles(`${OVERTURE}${releases.at(-1)}buildings.pmtiles`)
  })

  return {
    async load(frame, signal) {
      if (frame.groundWidth * Math.max(1, frame.size[1] / frame.size[0]) > DETAIL_RANGE) return null
      const ring = corners(frame)
      for (const { box: [west, south, east, north], url, ...survey } of SURVEYS) {
        if (!ring.every(([lon, lat]) => lon > west && lon < east && lat > south && lat < north)) continue
        const meshes = (await loadTiles3d(url, frame, get, draco, signal)).flatMap((mesh) => toModel(mesh, frame))
        // The boxes reach into neighboring countries.
        if (meshes.length && coversFrame(meshes, frame)) return { ...survey, meshes, parts: [] }
      }
      return overture(frame, await archive(), signal)
    },
  }
}

function toModel({ points, triangles }: GeoMesh, frame: Frame): BuildingMesh[] {
  const m = mercatorToModel(frame)
  const out = new Float64Array(points.length)
  let [left, right, front, back] = [Infinity, -Infinity, Infinity, -Infinity]
  for (let i = 0; i < points.length; i += 3) {
    const [x, y] = apply(m, ...toMercator([points[i], points[i + 1]]))
    out.set([x, y, points[i + 2]], i)
    left = Math.min(left, x)
    right = Math.max(right, x)
    front = Math.min(front, y)
    back = Math.max(back, y)
  }
  return right > 0 && left < frame.size[0] && back > 0 && front < frame.size[1] ? [{ points: out, triangles }] : []
}

/** At a border the survey ends inside the frame. Then one source for all of it looks better than two. */
function coversFrame(meshes: BuildingMesh[], { size: [w, h] }: Frame): boolean {
  const quarters = new Set(meshes.map(({ points: [x, y] }) => (x > w / 2 ? 1 : 0) + (y > h / 2 ? 2 : 0)))
  return quarters.size === 4
}

async function overture(frame: Frame, archive: PMTiles, signal?: AbortSignal): Promise<Details | null> {
  if (tileCount(frame, ZOOM) > MAX_TILES) return null
  const toMm = mercatorToModel(frame)
  const n = 2 ** ZOOM
  const wanted = tilesCovering(frame, ZOOM)
  const found = new Map<object, VectorTile>()
  await inParallel(wanted, 4, async (id) => {
    const tile = await archive.getZxy(ZOOM, columnOf(id), id.y, signal)
    if (tile) found.set(id, new VectorTile(new PbfReader(new Uint8Array(tile.data))))
  })
  const parts: BuildingPart[] = []
  for (const id of wanted) {
    const layers = found.get(id)?.layers ?? {}
    for (const name of ['building', 'building_part']) {
      for (let i = 0; i < (layers[name]?.length ?? 0); i++) {
        const feature = layers[name].feature(i)
        const p = feature.properties
        const shape = ROOF_SHAPES.find((s) => s === p.roof_shape)
        // Without parts or a roof the plain map knows as much. The outline of a building with parts is only their hull.
        if (feature.type !== 3 || p.is_underground || (name === 'building' && (p.has_parts || !shape))) continue
        const rings = feature.loadGeometry().map((ring) =>
          ring.map((q) => apply(toMm, (id.x + q.x / feature.extent) / n, (id.y + q.y / feature.extent) / n)).reverse())
        const bottom = Number(p.min_height) || (Number(p.min_floor) || 0) * 3
        const top = Number(p.height) || (Number(p.num_floors) || 0) * 3 || bottom + 5
        if (top <= bottom) continue
        parts.push({
          rings, bottom, top,
          roof: shape ? {
            shape, height: Number(p.roof_height) || undefined, across: p.roof_orientation === 'across',
            direction: p.roof_direction === undefined ? undefined : Number(p.roof_direction),
          } : null,
        })
      }
    }
  }
  if (!parts.length) return null
  return {
    name: 'Overture', meshes: [], datum: 'sea', parts,
    attribution: ['Building parts: © OpenStreetMap contributors, Overture Maps Foundation (ODbL)'],
  }
}
