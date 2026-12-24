import type { CoverGrid } from '../core/cover'
import type { Frame } from '../core/project'

export type Ring = [number, number][]
export type Road = { line: Ring; kind: string }
export type Building = { rings: Ring[]; height: number }

/** All coordinates are model mm. Outer rings run counterclockwise, holes clockwise. */
export type Features = {
  water: Ring[]; ice: Ring[]; rock: Ring[]; forest: Ring[]; grass: Ring[]
  streams: Road[]; roads: Road[]; buildings: Building[]
}

/** Ground heights in metres on a regular grid over the model, row 0 at the front edge. */
export type HeightGrid = { cols: number; rows: number; meters: Float32Array }

export interface FeatureSource {
  attribution: string[]
  load(frame: Frame, signal?: AbortSignal): Promise<Features>
}
export interface HeightSource {
  attribution: string[]
  load(frame: Frame, cols: number, rows: number, signal?: AbortSignal): Promise<HeightGrid>
}

export interface CoverSource {
  attribution: string[]
  /** Returns null where there is no data or the map is too detailed for it. */
  load(frame: Frame, cols: number, rows: number, signal?: AbortSignal): Promise<CoverGrid | null>
}

export type GetBytes = (url: string, signal?: AbortSignal) => Promise<Uint8Array | null>

/** Runs `job` for every item, at most `limit` at a time. */
export async function inParallel<T>(items: T[], limit: number, job: (item: T) => Promise<void>) {
  const queue = items.values()
  await Promise.all(Array.from({ length: limit }, async () => {
    for (const item of queue) await job(item)
  }))
}

/** Returns null for a tile that does not exist. */
export const getBytes: GetBytes = async (url, signal) => {
  const response = await fetch(url, { signal })
  if (response.status === 404 || response.status === 204) return null
  if (!response.ok) throw new Error(`Map data request failed (${response.status}) for ${new URL(url).host}`)
  return new Uint8Array(await response.arrayBuffer())
}
