import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Settings } from '../../src/core/pipeline'
import { buildModel } from '../../src/core/pipeline'
import { describePlace } from '../../src/core/label'
import { scaleOf, type Frame } from '../../src/core/project'
import { ROLES, surfaces } from '../../src/core/types'
import { mapterhorn } from '../../src/sources/mapterhorn'
import draco3d from 'draco3dgltf'
import { once } from '../../src/core/once'
import { TOWN_SCALE } from '../../src/core/range'
import { details } from '../../src/sources/details'
import { openFreeMap } from '../../src/sources/openfreemap'
import { bytesWith, type GetBytes } from '../../src/sources/source'
import { defaults } from '../../src/ui/saved'
import { fonts, manifold, sources } from '../../tests/helpers'
import { toGlb } from './glb'
import { PLACES, type Place, type PlaceName } from './places'

const MM = defaults.size[0]

function settings({ center, ground, title, rotation = 0, single, untiled }: Place): Settings {
  const frame: Frame = { center, rotation, size: [MM, MM], groundWidth: ground }
  const colorOf = (color: string) => single ?? color
  const flush = { depth: 0.6, raise: 0 }
  return {
    frame,
    colors: Object.fromEntries(ROLES.map((role) => [role, defaults.layers[role].on && (role !== 'town' || scaleOf(frame) >= TOWN_SCALE) && !(single && (role === 'roof' || role === 'flat')) && !(untiled && role === 'roof') ? colorOf(defaults.layers[role].color) : null])) as Settings['colors'],
    inlays: {
      water: single ? { depth: 1, raise: -0.8 } : { depth: 0.8, raise: -0.4 },
      ice: flush, rock: flush, forest: flush, grass: flush, town: flush,
      road: { depth: 0.6, raise: single ? 0.4 : 0.2 },
    },
    label: { title, detail: describePlace(center, scaleOf(frame)), heights: defaults.label.heights ? defaults.label.unit : null, color: colorOf(defaults.label.color), raise: 0.6 },
    fine: true, fillBlanks: true, detail: true, roofs: true, base: 2, exaggeration: 1, buildingScale: 1, smoothing: 1,
  }
}

const download = bytesWith({ 'User-Agent': 'mapslab-site-assets (+https://github.com/mapslab-app/mapslab)' })

export async function buildSlab(name: PlaceName, cache: string) {
  const tiles = join(cache, 'tiles')
  mkdirSync(tiles, { recursive: true })
  const cached: GetBytes = async (url, signal) => {
    const file = join(tiles, createHash('sha1').update(url).digest('hex'))
    if (existsSync(file)) {
      const bytes = readFileSync(file)
      return bytes.length ? new Uint8Array(bytes) : null
    }
    const bytes = await download(url, signal)
    writeFileSync(file, bytes ?? new Uint8Array(0))
    return bytes
  }
  const chosen = settings(PLACES[name])
  const result = await buildModel(await manifold(), {
    fonts: async () => fonts,
    features: openFreeMap(undefined, cached),
    heights: mapterhorn(undefined, cached),
    cover: sources.cover,
    details: details(once(() => draco3d.createDecoderModule({})), cached),
  }, chosen)
  return {
    glb: await toGlb(result, result.attribution),
    /** For the page: a tenth of a millimeter is less than a pixel there. */
    light: () => toGlb(result, result.attribution, 0.1),
    facts: {
      detail: chosen.label!.detail,
      height: Math.round(result.height * 10) / 10,
      triangles: result.parts.reduce((n, p) => n + p.mesh.indices.length / 3, 0),
      layers: surfaces(result.parts).map((s) => s.name),
      attribution: result.attribution,
    },
  }
}
