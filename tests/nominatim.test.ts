import { expect, it, vi } from 'vitest'
import { createNominatim } from '../src/ui/nominatim'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
    size: () => map.size,
  }
}

it('caches results across instances', async () => {
  const storage = memoryStorage()
  const fetch = vi.fn(async () => new Response(JSON.stringify([{ name: 'Innsbruck', lon: '11.3933', lat: '47.2682' }])))
  const first = createNominatim({ storage, fetch, minGapMs: 0 })
  expect(await first.search('  Innsbruck ')).toEqual({ name: 'Innsbruck', at: [11.3933, 47.2682] })
  expect(await first.search('innsbruck')).toEqual({ name: 'Innsbruck', at: [11.3933, 47.2682] })
  expect(fetch).toHaveBeenCalledTimes(1)

  // A reloaded page reads the cached answers without hitting the network.
  const second = createNominatim({ storage, fetch, minGapMs: 0 })
  expect(await second.search('INNSBRUCK')).toEqual({ name: 'Innsbruck', at: [11.3933, 47.2682] })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('spaces concurrent network requests by at least minGapMs and does not cache failures', async () => {
  let clock = 10_000
  const waits: number[] = []
  const wait = async (ms: number) => {
    waits.push(ms)
    clock += ms
  }
  let calls = 0
  const fetch = vi.fn(async (_url: string | URL | Request) => {
    calls++
    if (calls === 1) return new Response(null, { status: 503 })
    return new Response(JSON.stringify([{ name: 'Place', lon: '4.9', lat: '52.3' }]))
  })
  const nominatim = createNominatim({
    base: 'https://geo.example.com/',
    storage: null,
    fetch,
    minGapMs: 1100,
    now: () => clock,
    wait,
  })
  const [failed, ok] = await Promise.allSettled([nominatim.search('A'), nominatim.search('B')])
  expect(failed.status).toBe('rejected')
  expect(ok.status).toBe('fulfilled')
  expect(waits).toEqual([1100])
  expect(fetch.mock.calls[0][0]).toMatch(/^https:\/\/geo\.example\.com\/search\?/)

  // A failed query is retried on the next attempt rather than cached.
  expect(await nominatim.search('A')).toEqual({ name: 'Place', at: [4.9, 52.3] })
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('forgets answers after a week, or at once when asked', async () => {
  const storage = memoryStorage()
  storage.setItem('mapslab:nominatim:v1', '{"s:bern":null}')
  let clock = 0
  const fetch = vi.fn(async () => new Response(JSON.stringify([{ name: 'Bern', lon: '7.45', lat: '46.95' }])))
  const open = () => createNominatim({ storage, fetch, minGapMs: 0, now: () => clock })
  await open().search('Bern')
  expect(storage.size()).toBe(1)
  clock += 6 * 24 * 3600 * 1000
  await open().search('Bern')
  expect(fetch).toHaveBeenCalledTimes(1)
  clock += 2 * 24 * 3600 * 1000
  const late = open()
  expect(storage.size()).toBe(0)
  await late.search('Bern')
  expect(fetch).toHaveBeenCalledTimes(2)
  late.clear()
  expect(storage.size()).toBe(0)
  await late.search('Bern')
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('asks the backup when the first server refuses', async () => {
  const fetch = vi.fn(async (url: string | URL | Request) => String(url).startsWith('https://photon.example')
    ? new Response(JSON.stringify({ features: [{ properties: { name: 'Bern' }, geometry: { coordinates: [7.45, 46.95] } }] }))
    : new Response(null, { status: 429 }))
  const open = (backup?: string) => createNominatim({ storage: null, fetch, minGapMs: 0, backup })
  expect(await open('https://photon.example').search('Bern')).toEqual({ name: 'Bern', at: [7.45, 46.95] })
  await expect(open().search('Bern')).rejects.toThrow('429')
})

it('ignores an answer without a position', async () => {
  const fetch = async () => new Response(JSON.stringify([{ name: 'Nowhere', lon: 'x' }]))
  expect(await createNominatim({ storage: null, fetch, minGapMs: 0 }).search('Nowhere')).toBeNull()
})

it('still works when storage throws', async () => {
  const broken = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('quota') },
    removeItem() { throw new Error('blocked') },
  }
  const fetch = vi.fn(async () => new Response(JSON.stringify([])))
  const nominatim = createNominatim({ storage: broken, fetch, minGapMs: 0 })
  expect(await nominatim.search('Nowhere')).toBeNull()
  expect(await nominatim.search('nowhere')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(1)
})
