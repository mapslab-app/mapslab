import { afterEach, expect, it, vi } from 'vitest'
import { xml } from '../src/core/3mf/package'
import { mapterhorn } from '../src/sources/mapterhorn'
import { getBytes, inParallel } from '../src/sources/source'

it('starts no more downloads after one has failed', async () => {
  const started: number[] = []
  const job = async (n: number) => {
    started.push(n)
    await Promise.resolve()
    if (n === 1) throw new Error('busy')
  }
  await expect(inParallel([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 2, job)).rejects.toThrow('busy')
  await new Promise((done) => setTimeout(done, 5))
  expect(started.length).toBeLessThan(5)
})

it('leaves out characters XML cannot hold', () => {
  expect(xml('a\u0000b\u001f & <c>\n')).toBe('ab &amp; &lt;c&gt;\n')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Answers with one status after the other; 0 is a dropped connection. */
function serve(...statuses: number[]) {
  const fetch = vi.fn(async () => {
    const status = statuses.shift()!
    if (!status) throw new TypeError('offline')
    return new Response(status === 200 ? 'ok' : null, { status })
  })
  vi.stubGlobal('fetch', fetch)
  vi.useFakeTimers()
  return fetch
}
const outcome = async (load: Promise<unknown>) => {
  const settled = load.then((v) => v, (e: Error) => e.message)
  await vi.runAllTimersAsync()
  return settled
}

it('tries again when the server is busy, but not when it says no', async () => {
  let fetch = serve(503, 0, 200)
  expect(await outcome(getBytes('https://tiles.test/1'))).toEqual(new TextEncoder().encode('ok'))
  expect(fetch).toHaveBeenCalledTimes(3)
  fetch = serve(429, 429, 429)
  expect(await outcome(getBytes('https://tiles.test/1'))).toBe('Map data request failed (429) for tiles.test')
  fetch = serve(403)
  expect(await outcome(getBytes('https://tiles.test/1'))).toMatch('403')
  expect(fetch).toHaveBeenCalledTimes(1)
  serve(404)
  expect(await outcome(getBytes('https://tiles.test/1'))).toBeNull()
})

it('gives up on a server that never answers, and stops at once when cancelled', async () => {
  const hang = vi.fn((_: string, { signal }: RequestInit) =>
    new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))))
  vi.stubGlobal('fetch', hang)
  vi.useFakeTimers()
  expect(await outcome(getBytes('https://tiles.test/1'))).toMatch('No answer from tiles.test')
  expect(hang).toHaveBeenCalledTimes(3)
  hang.mockClear()
  const cancel = new AbortController()
  const load = getBytes('https://tiles.test/1', cancel.signal)
  cancel.abort()
  await expect(load).rejects.toThrow(/abort/i)
  expect(hang).toHaveBeenCalledTimes(1)
})

it('does not pass off missing terrain as flat land', async () => {
  const frame = { center: [8, 46] as [number, number], rotation: 0, size: [100, 100] as [number, number], groundWidth: 2000 }
  await expect(mapterhorn('x', async () => null).load(frame, 10, 10)).rejects.toThrow('missing')
})
