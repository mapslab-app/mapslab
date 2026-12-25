import type { CoverGrid } from '../core/cover'
import type { Frame } from '../core/project'

export type Ring = [number, number][]
export type Road = { line: Ring; kind: string; bridge?: boolean }
export type Building = { rings: Ring[]; height: number }

/** All coordinates are model mm. Outer rings run counterclockwise, holes clockwise. */
export type Features = {
  water: Ring[]; ice: Ring[]; rock: Ring[]; forest: Ring[]; grass: Ring[]; /** Built-up land. */ town: Ring[]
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

/** Runs `job` for every item, at most `limit` at a time. After a failure it starts no more. */
export async function inParallel<T>(items: T[], limit: number, job: (item: T) => Promise<void>) {
  const queue = items.values()
  let failed = false
  await Promise.all(Array.from({ length: limit }, async () => {
    for (const item of queue) {
      if (failed) return
      try {
        await job(item)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }))
}

const ATTEMPTS = 3
const TIMEOUT = 30_000

/** Returns null for a tile that does not exist. Tries again when the server is busy or the connection drops. */
export const bytesWith = (headers?: HeadersInit): GetBytes => async (url, signal) => {
  for (let attempt = 1; ; attempt++) {
    const last = attempt === ATTEMPTS
    try {
      const reply = await request(url, signal, headers)
      if (reply.status === 404 || reply.status === 204) return null
      if (reply.bytes) return reply.bytes
      if (last || (reply.status !== 429 && reply.status < 500)) {
        throw new Refused(`Map data request failed (${reply.status}) for ${host(url)}`)
      }
    } catch (error) {
      if (signal?.aborted || error instanceof Refused) throw error
      if (last) throw new Error(`No answer from ${host(url)}. Check your connection and try again.`, { cause: error })
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * 3 ** (attempt - 1)))
    signal?.throwIfAborted()
  }
}

export const getBytes: GetBytes = bytesWith()

/** An answer that another attempt would not change. */
class Refused extends Error {}

const host = (url: string) => (URL.canParse(url) ? new URL(url).host : url)

/** One attempt. The time limit includes the download itself. */
async function request(url: string, signal?: AbortSignal, headers?: HeadersInit): Promise<{ status: number; bytes?: Uint8Array }> {
  signal?.throwIfAborted()
  const limit = new AbortController()
  const cancel = () => limit.abort(signal?.reason)
  const timer = setTimeout(() => limit.abort(new DOMException('Timed out', 'TimeoutError')), TIMEOUT)
  signal?.addEventListener('abort', cancel)
  try {
    const response = await fetch(url, { signal: limit.signal, ...(headers && { headers }) })
    if (!response.ok || response.status === 204) return { status: response.status }
    return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}
