import { expect, it, vi } from 'vitest'
import { createNominatim } from '../src/ui/nominatim'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
  }
}

it('caches search and reverse results across instances', async () => {
  const storage = memoryStorage()
  const fetch = vi.fn(async (url: string | URL | Request) => {
    const href = String(url)
    if (href.includes('/search?')) return new Response(JSON.stringify([{ name: 'Innsbruck', lon: '11.3933', lat: '47.2682' }]))
    return new Response(JSON.stringify({ name: 'Innsbruck', display_name: 'Innsbruck, Tyrol, Austria' }))
  })
  const first = createNominatim({ storage, fetch, minGapMs: 0 })
  expect(await first.search('  Innsbruck ')).toEqual({ name: 'Innsbruck', at: [11.3933, 47.2682] })
  expect(await first.search('innsbruck')).toEqual({ name: 'Innsbruck', at: [11.3933, 47.2682] })
  expect(await first.reverse([11.39331, 47.26821], 10)).toBe('Innsbruck')
  expect(fetch).toHaveBeenCalledTimes(2)

  // A reloaded page reads the cached answers without hitting the network.
  const second = createNominatim({ storage, fetch, minGapMs: 0 })
  expect(await second.search('INNSBRUCK')).toEqual({ name: 'Innsbruck', at: [11.3933, 47.2682] })
  expect(await second.reverse([11.39334, 47.26824], 10)).toBe('Innsbruck')
  expect(fetch).toHaveBeenCalledTimes(2)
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

it('still works when storage throws', async () => {
  const broken = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('quota') },
  }
  const fetch = vi.fn(async () => new Response(JSON.stringify([])))
  const nominatim = createNominatim({ storage: broken, fetch, minGapMs: 0 })
  expect(await nominatim.search('Nowhere')).toBeNull()
  expect(await nominatim.search('nowhere')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(1)
})
