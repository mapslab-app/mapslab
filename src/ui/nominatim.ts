/**
 * Client for OpenStreetMap's Nominatim geocoder.
 * Caches answers and spaces network requests to respect the public server's usage policy
 * (at most 1 request per second, with caching).
 */

export type SearchHit = { name: string; at: [number, number] }
export type NominatimOptions = {
  base?: string
  minGapMs?: number
  maxEntries?: number
  storageKey?: string
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
  fetch?: typeof globalThis.fetch
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

const DEFAULT_BASE = 'https://nominatim.openstreetmap.org'
const DEFAULT_KEY = 'mapslab:nominatim:v1'
const DEFAULT_GAP_MS = 1100
const DEFAULT_MAX = 100

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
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

  const memory = new Map<string, unknown>()
  let loaded = false
  let lastRequest = -Infinity
  let queue: Promise<void> = Promise.resolve()

  function hydrate() {
    if (loaded) return
    loaded = true
    if (!storage) return
    try {
      const raw = storage.getItem(storageKey)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) memory.set(k, v)
      }
    } catch {
      // Ignore corrupt or blocked storage.
    }
  }

  function remember(key: string, value: unknown) {
    memory.delete(key)
    memory.set(key, value)
    while (memory.size > maxEntries) memory.delete(memory.keys().next().value!)
    if (!storage) return
    try {
      storage.setItem(storageKey, JSON.stringify(Object.fromEntries(memory)))
    } catch {
      // Storage may be full or disabled in private browsing.
    }
  }

  function requestJson(url: string, timeoutMs: number): Promise<unknown> {
    const run = async () => {
      const gap = minGapMs - (now() - lastRequest)
      if (gap > 0) await wait(gap)
      lastRequest = now()
      const response = await doFetch(url, { signal: AbortSignal.timeout(timeoutMs) })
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
    hydrate()
    const key = `s:${clean.toLowerCase()}`
    if (memory.has(key)) return memory.get(key) as SearchHit | null
    const data = await requestJson(`${base}/search?format=jsonv2&limit=1&q=${encodeURIComponent(clean)}`, 10_000)
    const [hit] = Array.isArray(data) ? data : []
    const value: SearchHit | null = hit ? { name: hit.name || '', at: [Number(hit.lon), Number(hit.lat)] } : null
    remember(key, value)
    return value
  }

  async function reverse(at: [number, number], zoom: number): Promise<string | null> {
    hydrate()
    const lat = at[1].toFixed(4)
    const lon = at[0].toFixed(4)
    const key = `r:${zoom}:${lat},${lon}`
    if (memory.has(key)) return memory.get(key) as string | null
    const found = (await requestJson(`${base}/reverse?format=jsonv2&zoom=${zoom}&lat=${lat}&lon=${lon}`, 5000)) as {
      name?: string; display_name?: string
    }
    const name = found?.name || found?.display_name?.split(',')[0] || null
    remember(key, name)
    return name
  }

  return { search, reverse }
}
