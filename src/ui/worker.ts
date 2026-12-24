import type { Result, Settings } from '../core/pipeline'
import type { Reply, Request } from '../core/pipeline.worker'
import type { Dialect, ModelInfo } from '../core/types'

const worker = new Worker(new URL('../core/pipeline.worker.ts', import.meta.url), { type: 'module' })
const waiting = new Map<number, { resolve(r: Reply): void; reject(e: Error): void }>()
let next = 0

worker.onmessage = ({ data }: MessageEvent<Reply>) => {
  const call = waiting.get(data.id)
  waiting.delete(data.id)
  if ('error' in data) call?.reject(new Error(data.error))
  else call?.resolve(data)
}
worker.onerror = (event) => {
  for (const call of waiting.values()) call.reject(new Error(event.message || 'The model builder stopped'))
  waiting.clear()
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never
function ask(request: WithoutId<Request>): Promise<Reply> {
  const id = next++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    worker.postMessage({ ...request, id })
  })
}

export async function build(settings: Settings): Promise<Result> {
  return ((await ask({ type: 'build', settings })) as { result: Result }).result
}

export async function export3mf(info: ModelInfo, dialect: Dialect, origin: [number, number]) {
  return ((await ask({ type: 'export', info, dialect, origin })) as { file: Uint8Array<ArrayBuffer> }).file
}
