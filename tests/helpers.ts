import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Module from 'manifold-3d'
import { init as initWebp } from '@jsquash/webp/decode.js'
import { parse } from 'opentype.js'
import type { Settings } from '../src/core/pipeline'
import { describePlace } from '../src/core/label'
import { scaleOf, type Frame } from '../src/core/project'
import { mapterhorn } from '../src/sources/mapterhorn'
import { openFreeMap } from '../src/sources/openfreemap'
import { worldCover } from '../src/sources/worldcover'
import type { GetBytes } from '../src/sources/source'

// The browser loads this file by URL; Node has to be handed the bytes and lacks ImageData.
globalThis.ImageData ??= class {
  constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
} as unknown as typeof ImageData
await initWebp(await WebAssembly.compile(readFileSync('node_modules/@jsquash/webp/codec/dec/webp_dec.wasm')))

const CACHE = resolve('tests/fixtures/tiles')

/** Tiles come from the network once, then from disk. */
export const cached: GetBytes = async (url) => {
  mkdirSync(CACHE, { recursive: true })
  const file = join(CACHE, createHash('sha1').update(url).digest('hex'))
  if (existsSync(file)) {
    const bytes = readFileSync(file)
    return bytes.length ? new Uint8Array(bytes) : null
  }
  const reply = await fetch(url, { headers: { 'User-Agent': 'mapslab-tests' } })
  if (!reply.ok && reply.status !== 404 && reply.status !== 204) throw new Error(`${reply.status} for ${url}`)
  const bytes = reply.status === 200 ? new Uint8Array(await reply.arrayBuffer()) : null
  // Test files run side by side and must never read a half-written tile.
  const draft = `${file}.${process.pid}`
  writeFileSync(draft, bytes ?? new Uint8Array(0))
  renameSync(draft, file)
  return bytes
}

export const fonts = ['latin', 'latin-ext', 'cyrillic', 'greek', 'vietnamese'].map((subset) => {
  const file = readFileSync(`node_modules/@fontsource/noto-sans/files/noto-sans-${subset}-700-normal.woff`)
  return parse(new Uint8Array(file).buffer)
})

export const sources = {
  fonts: async () => fonts,
  features: openFreeMap(undefined, cached),
  heights: mapterhorn(undefined, cached),
  cover: worldCover('public/landcover/', async (path) => new Uint8Array(readFileSync(path))),
}

export async function manifold() {
  const wasm = await Module()
  ;(wasm as { setup?: () => void }).setup?.()
  return wasm
}

export const PLACES = {
  amsterdam: [4.8952, 52.3702],
  innsbruck: [11.3933, 47.2682],
  manhattan: [-73.985, 40.7484],
  aletsch: [8.0231, 46.5185],
  zurich: [8.5438, 47.3702],
  mittenwald: [11.2625, 47.4425],
} satisfies Record<string, [number, number]>

export function settings(center: [number, number], groundWidth: number, mm = 180, over: Partial<Settings> = {}): Settings {
  const frame: Frame = { center, rotation: 0, size: [mm, mm], groundWidth }
  const colors = ['#D9CDB4', '#3C82C8', '#6FA35B', '#505050', '#F2F2F2', '#8F8C88', '#3F6B3A']
  const skin = { depth: 0.6, raise: 0 }
  return {
    frame,
    tools: colors.map((color, i) => ({ id: i + 1, nozzle: 0.4, lineWidth: 0.42, color })),
    assign: { terrain: 1, water: 2, grass: 3, road: 4, building: 5, ice: 5, rock: 6, forest: 7 },
    inlays: { water: { depth: 0.8, raise: -0.4 }, road: { depth: 0.6, raise: 0.2 }, ice: skin, rock: skin, forest: skin, grass: skin },
    label: { title: 'Test', detail: describePlace(center, scaleOf(frame)), heights: 'm', toolId: 1, raise: 0.6 },
    fillBlanks: true, detail: false, roofs: false, layerHeight: 0.2, base: 2, exaggeration: 1, buildingScale: 1, smoothing: 1,
    ...over,
  }
}
