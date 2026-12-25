import { parse } from 'opentype.js'
import cyrillic from '@fontsource/noto-sans/files/noto-sans-cyrillic-700-normal.woff?url'
import greek from '@fontsource/noto-sans/files/noto-sans-greek-700-normal.woff?url'
import latinExt from '@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff?url'
import latin from '@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff?url'
import vietnamese from '@fontsource/noto-sans/files/noto-sans-vietnamese-700-normal.woff?url'
import draco3d from 'draco3dgltf/draco_decoder_gltf_nodejs.js'
import dracoUrl from 'draco3dgltf/draco_decoder_gltf.wasm?url'
import { details } from '../sources/details'
import { mapterhorn } from '../sources/mapterhorn'
import { openFreeMap } from '../sources/openfreemap'
import { worldCover } from '../sources/worldcover'
import { write3mf } from './3mf'
import { inTurn, type BuildBlocks } from './blocks'
import { crewSize, FEW, hireCrew } from './crew'
import { loadManifold } from './manifold'
import { once } from './once'
import { addBlocks, buildGround, buildModel, planModel, type Blocks, type Plan, type Result, type Settings } from './pipeline'
import { DETAIL_RANGE } from './range'
import { buffersIn } from './transfer'
import type { ModelInfo, Part } from './types'

export type Request =
  | { type: 'build'; settings: Settings }
  /** The same in three steps, each in a worker of its own. */
  | { type: 'plan'; settings: Settings }
  | { type: 'ground'; settings: Settings; plan: Plan }
  | { type: 'blocks'; settings: Settings; result: Result; blocks: Blocks }
  | { type: 'export'; parts: Part[]; info: ModelInfo }
export type Reply = { plan: Plan } | { result: Result; blocks?: Blocks | null } | { file: Uint8Array<ArrayBuffer> } | { error: string }

const fonts = once(() => Promise.all([latin, latinExt, cyrillic, greek, vietnamese].map(async (url) => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load the letters (${response.status})`)
  return parse(await response.arrayBuffer())
})))
// Built workers live in assets/, one level below the page.
const landcover = new URL(import.meta.env.DEV ? '/landcover/' : '../landcover/', self.location.href).href
const sources = { features: openFreeMap(), heights: mapterhorn(), cover: worldCover(landcover), details: details(once(() => draco3d({ locateFile: () => dracoUrl }))), fonts }
const wasm = once(loadManifold)
// A head start. If it fails, the build tries again and reports the problem.
wasm().catch(() => {})

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const reply = await answer(data)
    postMessage(reply, { transfer: buffersIn(reply) })
  } catch (error) {
    postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies Reply)
  }
}

async function answer(data: Request): Promise<Reply> {
  switch (data.type) {
    case 'build': return { result: await build(data.settings) }
    case 'plan': return { plan: await planModel(await wasm(), sources, data.settings) }
    case 'ground': return buildGround(await wasm(), data.plan, data.settings)
    case 'blocks': return { result: await withCrew(async (build) => addBlocks(await wasm(), data.result, data.blocks, data.settings, build), FEW) }
    case 'export': return { file: write3mf(await wasm(), data.parts, data.info) }
  }
}

async function build(settings: Settings): Promise<Result> {
  const { detail, colors, frame } = settings
  const detailed = detail && colors.building !== null && frame.groundWidth <= DETAIL_RANGE
  const model = async (blocks?: BuildBlocks) => buildModel(await wasm(), sources, settings, undefined, blocks)
  // Hired early, so that they are ready when the map has arrived.
  return detailed ? withCrew(model) : model()
}

async function withCrew<T>(work: (blocks: BuildBlocks) => Promise<T>, most?: number): Promise<T> {
  const crew = hireCrew(crewSize(navigator, most), async () => inTurn(await wasm()))
  try {
    return await work(crew.build)
  } finally {
    crew.dismiss()
  }
}
