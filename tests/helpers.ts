import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Module from 'manifold-3d'
import sharp from 'sharp'
import type { Settings } from '../src/core/pipeline'
import type { Frame } from '../src/core/project'
import { mapterhorn } from '../src/sources/mapterhorn'
import { openFreeMap } from '../src/sources/openfreemap'
import { getBytes, type GetBytes } from '../src/sources/source'

const CACHE = resolve('tests/fixtures/tiles')

/** Tiles come from the network once, then from disk. */
const cached: GetBytes = async (url) => {
  mkdirSync(CACHE, { recursive: true })
  const file = join(CACHE, createHash('sha1').update(url).digest('hex'))
  if (existsSync(file)) {
    const bytes = readFileSync(file)
    return bytes.length ? new Uint8Array(bytes) : null
  }
  const bytes = await getBytes(url)
  writeFileSync(file, bytes ?? new Uint8Array(0))
  return bytes
}

export const sources = {
  features: openFreeMap(undefined, cached),
  heights: mapterhorn(
    async (webp) => new Uint8Array(await sharp(webp).ensureAlpha().raw().toBuffer()),
    undefined,
    cached,
  ),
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
} satisfies Record<string, [number, number]>

export function settings(center: [number, number], groundWidth: number, mm = 180, over: Partial<Settings> = {}): Settings {
  const frame: Frame = { center, rotation: 0, size: [mm, mm], groundWidth }
  const colors = ['#D9CDB4', '#3C82C8', '#6FA35B', '#505050', '#F2F2F2']
  return {
    frame,
    tools: colors.map((color, i) => ({ id: i + 1, nozzle: 0.4, lineWidth: 0.42, color })),
    assign: { terrain: 1, water: 2, green: 3, road: 4, building: 5 },
    inlays: { water: { depth: 0.8, raise: -0.4 }, green: { depth: 0.6, raise: 0 }, road: { depth: 0.6, raise: 0 } },
    layerHeight: 0.2, base: 2, exaggeration: 1, buildingScale: 1, smoothing: 1,
    ...over,
  }
}
