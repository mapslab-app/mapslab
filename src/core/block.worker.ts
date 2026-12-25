import { buildBlock, type BlockJob, type BlockPlan, type Pieces } from './blocks'
import { loadManifold } from './manifold'

export type Order = { plan: BlockPlan; jobs: { index: number; job: BlockJob }[] }
export type Done = 'ready' | { index: number; pieces: Pieces } | { error: string }

const say = (done: Done, transfer: Transferable[] = []) => postMessage(done, { transfer })
const wasm = loadManifold()
wasm.then(() => say('ready'), fail)

self.onmessage = async ({ data: { plan, jobs } }: MessageEvent<Order>) => {
  try {
    for (const { index, job } of jobs) {
      const pieces = buildBlock(await wasm, plan, job)
      say({ index, pieces }, Object.values(pieces).flatMap((m) => [m.positions.buffer, m.indices.buffer]))
    }
  } catch (error) {
    fail(error)
  }
}

function fail(error: unknown) {
  say({ error: error instanceof Error ? error.message : String(error) })
}
