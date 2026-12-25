import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { buildModel } from '../src/core/pipeline'
import type { Frame } from '../src/core/project'
import { inParallel, type GetBytes } from '../src/sources/source'
import { worldCover } from '../src/sources/worldcover'
import { manifold, settings } from './helpers'

const disk: GetBytes = async (path) => new Uint8Array(readFileSync(path))
const frame = (center: [number, number], groundWidth = 10_000): Frame => ({ center, rotation: 0, size: [180, 180], groundWidth })
const load = (f: Frame) => worldCover('public/landcover/', disk).load(f, 61, 61)

it('finds the right cover in known places', async () => {
  const middle = async (center: [number, number]) => {
    const share = (await load(frame(center)))!.share
    return Object.entries(share).map(([name, values]) => [name, values[30 * 61 + 30]] as const).sort((a, b) => b[1] - a[1])[0]
  }
  expect((await middle([8.03, 46.5]))[0]).toBe('ice') // Aletsch glacier
  expect((await middle([10.68, 45.6]))[1]).toBe(0) // Lake Garda
})

it('fills all of a map or none of it', async () => {
  expect(await load(frame([11.5, 47.5]))).not.toBeNull()
  expect(await load(frame([11.5, 48]))).toBeNull()
  expect(await load(frame([-73.985, 40.7484]))).toBeNull()
  expect(await load(frame([11.5, 47.5], 2000))).toBeNull()
})

it('still builds when the land cover cannot be loaded', async () => {
  const flat = {
    fonts: async () => [],
    features: { attribution: [], load: async () => ({ water: [], ice: [], rock: [], forest: [], grass: [], town: [], streams: [], roads: [], buildings: [] }) },
    heights: { attribution: [], load: async (_: Frame, cols: number, rows: number) => ({ cols, rows, meters: new Float32Array(cols * rows) }) },
  }
  const page: GetBytes = async () => new TextEncoder().encode('<!doctype html>')
  const s = settings([8.03, 46.5], 10_000, 60, { label: null })
  const result = await buildModel(await manifold(), { ...flat, cover: worldCover('landcover/', page) }, s)
  expect(result.coverFailed).toBe(true)
  expect(result.parts.map((p) => p.role)).toEqual(['terrain'])
})

it('never runs more jobs at once than allowed', async () => {
  let [running, most, done] = [0, 0, 0]
  await inParallel(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
    most = Math.max(most, ++running)
    await new Promise((r) => setTimeout(r, 1))
    running--
    done++
  })
  expect([most, done]).toEqual([4, 20])
})
