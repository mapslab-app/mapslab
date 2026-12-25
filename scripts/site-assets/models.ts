import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Settings } from '../../src/core/pipeline'
import { buildModel } from '../../src/core/pipeline'
import { describePlace } from '../../src/core/label'
import { scaleOf, type Frame } from '../../src/core/project'
import { mapterhorn } from '../../src/sources/mapterhorn'
import { openFreeMap } from '../../src/sources/openfreemap'
import { bytesWith, type GetBytes } from '../../src/sources/source'
import { fonts, manifold, sources } from '../../tests/helpers'
import { toGlb } from './glb'
import { PLACES, type Place, type PlaceName } from './places'

/** Colors as in the app's defaults. 208 mm is the largest square that leaves room for a prime tower on a 256 mm bed. */
const MM = 208
const COLORS = ['#d9cdb4', '#3c82c8', '#f2f2f2', '#8f8c88', '#3f6b3a', '#8db56b', '#4a4a4a']

function settings({ center, ground, title, rotation = 0, single }: Place): Settings {
  const frame: Frame = { center, rotation, size: [MM, MM], groundWidth: ground }
  const colors = single ? [single] : COLORS
  const flush = { depth: 0.6, raise: 0 }
  const all = { terrain: 1, water: 1, ice: 1, building: 1, rock: 1, forest: 1, grass: 1, road: 1 }
  return {
    frame,
    tools: colors.map((color, i) => ({ id: i + 1, nozzle: 0.4, lineWidth: 0.42, color })),
    assign: single ? all : { terrain: 1, water: 2, ice: 3, building: 3, rock: 4, forest: 5, grass: 6, road: 7 },
    inlays: {
      water: single ? { depth: 1, raise: -0.8 } : { depth: 0.8, raise: -0.4 },
      ice: flush, rock: flush, forest: flush, grass: flush,
      road: { depth: 0.6, raise: single ? 0.4 : 0.2 },
    },
    label: { title, detail: describePlace(center, scaleOf(frame)), heights: null, toolId: single ? 1 : 7, raise: 0.6 },
    fillBlanks: true, detail: false, roofs: true, layerHeight: 0.2, base: 2, exaggeration: 1, buildingScale: 1, smoothing: 1,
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
  }, chosen)
  return {
    glb: await toGlb(result, result.attribution),
    facts: {
      detail: chosen.label!.detail,
      height: Math.round(result.height * 10) / 10,
      triangles: result.parts.reduce((n, p) => n + p.mesh.indices.length / 3, 0),
      layers: result.parts.map((p) => p.name),
      attribution: result.attribution,
    },
  }
}
