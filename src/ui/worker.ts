import type { Result, Settings } from '../core/pipeline'
import type { Reply, Request } from '../core/pipeline.worker'
import type { ModelInfo } from '../core/types'

const waiting = new Map<number, { resolve(r: Reply): void; reject(e: Error): void }>()
let next = 0
let worker: Worker | undefined = start()
let built = false

/** Whether the worker still holds a model to export. */
export const hasModel = () => built

function start(): Worker {
  const started = new Worker(new URL('../core/pipeline.worker.ts', import.meta.url), { type: 'module' })
  started.onmessage = ({ data }: MessageEvent<Reply>) => {
    const call = waiting.get(data.id)
    waiting.delete(data.id)
    if ('error' in data) call?.reject(new Error(data.error))
    else call?.resolve(data)
  }
  started.onerror = (event) => stop(event.message)
  started.onmessageerror = () => stop()
  return started
}

/** The next request starts a new worker. */
function stop(reason?: string) {
  worker?.terminate()
  worker = undefined
  built = false
  for (const call of waiting.values()) call.reject(new Error(reason || 'The model builder stopped'))
  waiting.clear()
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never
function ask(request: WithoutId<Request>): Promise<Reply> {
  const id = next++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    worker ??= start()
    worker.postMessage({ ...request, id })
  })
}

export async function build(settings: Settings): Promise<Result> {
  const { result } = (await ask({ type: 'build', settings })) as { result: Result }
  built = true
  return result
}

export async function export3mf(info: ModelInfo) {
  return ((await ask({ type: 'export', info })) as { file: Uint8Array<ArrayBuffer> }).file
}
