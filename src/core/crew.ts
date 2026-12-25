import type { BlockJob, BuildBlocks, Pieces } from './blocks'
import type { Done, Order } from './block.worker'

/** More hands barely help, because the terrain takes its time as well. */
const MOST = 8

/** Leaves a processor for the builder itself. Small devices also have little memory. */
export function crewSize({ hardwareConcurrency = 2, deviceMemory = 8 }: { hardwareConcurrency?: number; deviceMemory?: number }): number {
  return Math.max(1, Math.min(MOST, hardwareConcurrency - 1, Math.floor(deviceMemory)))
}

/** Shares the work out evenly, with the largest jobs first. Gives the jobs of each worker by index. */
export function share(sizes: number[], workers: number): number[][] {
  const hands = Array.from({ length: workers }, () => ({ load: 0, jobs: [] as number[] }))
  for (const index of sizes.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a])) {
    const freest = hands.reduce((a, b) => (b.load < a.load ? b : a))
    freest.load += sizes[index]
    freest.jobs.push(index)
  }
  return hands.map((hand) => hand.jobs).filter((jobs) => jobs.length)
}

const triangles = (job: BlockJob) => [...job.buildings, ...job.foundations].reduce((sum, m) => sum + m.indices.length / 3, 0)

/** Workers that build city blocks side by side. `alone` takes over when they fail. */
export function hireCrew(size: number, alone: () => Promise<BuildBlocks>, signal?: AbortSignal): { build: BuildBlocks; dismiss(): void } {
  const workers: Worker[] = []
  const dismiss = () => workers.splice(0).forEach((worker) => worker.terminate())
  signal?.addEventListener('abort', dismiss)
  const listen = (worker: Worker, on: (done: Done) => void, failed: (error: Error) => void) => {
    worker.onmessage = ({ data }: MessageEvent<Done>) => (typeof data === 'object' && 'error' in data ? failed(new Error(data.error)) : on(data))
    worker.onerror = (event) => failed(new Error(event.message || 'A block worker stopped'))
    worker.onmessageerror = () => failed(new Error('A block worker sent something unreadable'))
    signal?.addEventListener('abort', () => failed(signal.reason))
  }
  const ready = Promise.all(Array.from({ length: size }, () => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./block.worker.ts', import.meta.url), { type: 'module' })
    workers.push(worker)
    listen(worker, () => resolve(), reject)
  })))
  ready.catch(() => {})

  const build: BuildBlocks = async (plan, jobs) => {
    const instead = async (error: unknown) => {
      dismiss()
      if (signal?.aborted) throw error
      console.warn('Building the city blocks one by one:', error)
      return (await alone())(plan, jobs)
    }
    try {
      await ready
    } catch (error) {
      return instead(error)
    }
    const pieces = new Promise<Pieces[]>((resolve, reject) => {
      const result: Pieces[] = []
      let left = jobs.length
      if (!left) resolve(result)
      share(jobs.map(triangles), workers.length).forEach((own, i) => {
        listen(workers[i], (done) => {
          if (done === 'ready' || !('index' in done)) return
          result[done.index] = done.pieces
          if (!--left) resolve(result)
        }, reject)
        workers[i].postMessage({ plan, jobs: own.map((index) => ({ index, job: jobs[index] })) } satisfies Order)
      })
    })
    return { pieces: pieces.catch(async (error) => (await instead(error)).pieces) }
  }
  return { build, dismiss }
}
