import { buildBlock, type BlockJob, type BlockPlan } from './blocks'
import { loadManifold } from './manifold'
import { buffersIn } from './transfer'
import type { PaintedMesh } from './types'

export type Order = { plan: BlockPlan; jobs: { index: number; job: BlockJob }[] }
export type Done = 'ready' | { index: number; piece: PaintedMesh } | { error: string }

const say = (done: Done, transfer: Transferable[] = []) => postMessage(done, { transfer })
const wasm = loadManifold()
wasm.then(() => say('ready'), fail)

self.onmessage = async ({ data: { plan, jobs } }: MessageEvent<Order>) => {
  try {
    for (const { index, job } of jobs) {
      const piece = buildBlock(await wasm, plan, job)
      say({ index, piece }, buffersIn(piece))
    }
  } catch (error) {
    fail(error)
  }
}

function fail(error: unknown) {
  say({ error: error instanceof Error ? error.message : String(error) })
}
