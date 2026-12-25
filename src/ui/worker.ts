import type { Plan, Result, Settings } from '../core/pipeline'
import type { Reply, Request } from '../core/pipeline.worker'
import { handheld } from './device'
import { buffersIn } from '../core/transfer'
import type { ModelInfo, Part } from '../core/types'

type Built = Extract<Reply, { result: Result }>

const start = () => new Worker(new URL('../core/pipeline.worker.ts', import.meta.url), { type: 'module' })
/** The first build finds its worker ready. */
let spare: Worker | undefined = start()

/**
 * Every request gets a worker of its own, which ends with it. A build can fill more than a gigabyte, and only the
 * end of its worker gives all of that back. Phones reload a page that holds on to so much.
 */
function ask<R extends Reply>(request: Request, transfer: Transferable[] = []): Promise<R> {
  const worker = spare ?? start()
  spare = undefined
  return new Promise<R>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Reply>) => ('error' in data ? reject(new Error(data.error)) : resolve(data as R))
    worker.onerror = (event) => reject(new Error(event.message || 'The model builder stopped'))
    worker.onmessageerror = () => reject(new Error('The model builder stopped'))
    worker.postMessage(request, transfer)
  }).finally(() => worker.terminate())
}

export async function build(settings: Settings): Promise<Result> {
  if (!handheld) return (await ask<Built>({ type: 'build', settings })).result
  // Slower, but a phone has no memory for everything at once.
  const { plan } = await ask<{ plan: Plan }>({ type: 'plan', settings })
  const { result, blocks } = await ask<Built>({ type: 'ground', settings, plan }, buffersIn(plan))
  if (!blocks) return result
  return (await ask<Built>({ type: 'blocks', settings, result, blocks }, buffersIn([result, blocks]))).result
}

export async function export3mf(parts: Part[], info: ModelInfo) {
  return (await ask<{ file: Uint8Array<ArrayBuffer> }>({ type: 'export', parts, info })).file
}
