/**
 * Client for OpenStreetMap's Nominatim geocoder.
 * Caches answers and spaces network requests to respect the public server's usage policy
 * (at most 1 request per second, with caching).
 */

export type SearchHit = { name: string; at: [number, number] }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export type NominatimOptions = {
  base?: string
  /** A Photon server to ask when the first one refuses or does not answer. */
  backup?: string
  minGapMs?: number
  maxEntries?: number
  storageKey?: string
  storage?: Store | null
  fetch?: typeof globalThis.fetch
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

const DEFAULT_BASE = 'https://nominatim.openstreetmap.org'
const DEFAULT_KEY = 'mapslab:nominatim:v2'
/** Kept answers without a date. */
const OLD_KEY = 'mapslab:nominatim:v1'
/** How long answers are kept, because they tell where someone has been looking. */
const KEEP_MS = 7 * 24 * 3600 * 1000
const DEFAULT_GAP_MS = 1100
const DEFAULT_MAX = 100
const TIMEOUT_MS = 10_000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function defaultStorage(): Store | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function hitOf(name: unknown, lon: unknown, lat: unknown): SearchHit | null {
  const at: [number, number] = [Number(lon ?? NaN), Number(lat ?? NaN)]
  return at.every(Number.isFinite) ? { name: String(name || ''), at } : null
}

export function createNominatim(options: NominatimOptions = {}) {
  const base = (options.base?.trim() || DEFAULT_BASE).replace(/\/+$/, '')
  const minGapMs = options.minGapMs ?? DEFAULT_GAP_MS
  const maxEntries = options.maxEntries ?? DEFAULT_MAX
  const storageKey = options.storageKey ?? DEFAULT_KEY
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const doFetch = options.fetch ?? globalThis.fetch
  const now = options.now ?? Date.now
  const wait = options.wait ?? sleep

  const memory = new Map<string, { value: unknown; time: number }>()
  let lastRequest = -Infinity
  let queue: Promise<void> = Promise.resolve()
  read()

  function read() {
    if (!storage) return
    try {
      storage.removeItem(OLD_KEY)
      const raw = storage.getItem(storageKey)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, { value: unknown; time: number }>)) {
          if (v && now() - v.time < KEEP_MS) memory.set(k, v)
        }
      }
      save()
    } catch {
      // Ignore corrupt or blocked storage.
    }
  }

  function remember(key: string, value: unknown) {
    memory.delete(key)
    memory.set(key, { value, time: now() })
    while (memory.size > maxEntries) memory.delete(memory.keys().next().value!)
    save()
  }

  /** Undefined when there is no answer or it is too old. */
  function recall(key: string): unknown {
    const kept = memory.get(key)
    return kept && now() - kept.time < KEEP_MS ? kept.value : undefined
  }

  function save() {
    if (!storage) return
    try {
      if (!memory.size) storage.removeItem(storageKey)
      else storage.setItem(storageKey, JSON.stringify(Object.fromEntries(memory)))
    } catch {
      // Storage may be full or disabled in private browsing.
    }
  }

  function requestJson(url: string): Promise<unknown> {
    const run = async () => {
      const gap = minGapMs - (now() - lastRequest)
      if (gap > 0) await wait(gap)
      lastRequest = now()
      const response = await doFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (!response.ok) throw new Error(`status ${response.status}`)
      return response.json()
    }
    const result = queue.then(run, run)
    queue = result.then(() => {}, () => {})
    return result
  }

  async function search(query: string): Promise<SearchHit | null> {
    const clean = query.trim()
    if (!clean) return null
    const key = `s:${clean.toLowerCase()}`
    const kept = recall(key)
    if (kept !== undefined) return kept as SearchHit | null
    let value: SearchHit | null
    try {
      const data = await requestJson(`${base}/search?format=jsonv2&limit=1&q=${encodeURIComponent(clean)}`)
      const [hit] = Array.isArray(data) ? data : []
      value = hitOf(hit?.name, hit?.lon, hit?.lat)
    } catch (error) {
      if (!options.backup) throw error
      const data = (await requestJson(`${options.backup}/api/?limit=1&q=${encodeURIComponent(clean)}`)) as {
        features?: { properties?: { name?: string }; geometry?: { coordinates?: unknown[] } }[]
      }
      const hit = data.features?.[0]
      value = hitOf(hit?.properties?.name, hit?.geometry?.coordinates?.[0], hit?.geometry?.coordinates?.[1])
    }
    remember(key, value)
    return value
  }

  /** Forgets every answer, here and in the browser. */
  function clear() {
    memory.clear()
    save()
  }

  return { search, clear }
}
