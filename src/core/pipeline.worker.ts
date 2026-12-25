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
import { inTurn } from './blocks'
import { crewSize, hireCrew } from './crew'
import { loadManifold } from './manifold'
import { once } from './once'
import { buildModel, type Result, type Settings } from './pipeline'
import { DETAIL_RANGE } from './range'
import type { ModelInfo } from './types'

export type Request =
  | { id: number; type: 'build'; settings: Settings }
  | { id: number; type: 'export'; info: ModelInfo }
export type Reply = { id: number } & ({ result: Result } | { file: Uint8Array<ArrayBuffer> } | { error: string })

const fonts = once(() => Promise.all([latin, latinExt, cyrillic, greek, vietnamese].map(async (url) => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load the letters (${response.status})`)
  return parse(await response.arrayBuffer())
})))
// Built workers live in assets/, one level below the page.
const landcover = new URL(import.meta.env.DEV ? '/landcover/' : '../landcover/', self.location.href).href
const sources = { features: openFreeMap(), heights: mapterhorn(), cover: worldCover(landcover), details: details(once(() => draco3d({ locateFile: () => dracoUrl }))), fonts }
const loadWasm = () => once(loadManifold)
let wasm = loadWasm()
// A head start. If it fails, the first build tries again and reports the problem.
wasm().catch(() => {})
let model: Result | undefined
let loading: AbortController | undefined

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  let signal: AbortSignal | undefined
  try {
    if (data.type === 'build') {
      loading?.abort()
      signal = (loading = new AbortController()).signal
      const { detail, colors, frame } = data.settings
      const detailed = detail && colors.building !== null && frame.groundWidth <= DETAIL_RANGE
      // Hired early, so that they are ready when the map has arrived.
      const crew = detailed ? hireCrew(crewSize(navigator), async () => inTurn(await wasm()), signal) : undefined
      try {
        model = await buildModel(await wasm(), sources, data.settings, signal, crew?.build)
      } finally {
        crew?.dismiss()
      }
      postMessage({ id: data.id, result: model } satisfies Reply)
    } else {
      if (!model) throw new Error('Build a model first')
      const file = write3mf(await wasm(), model.parts, data.info)
      postMessage({ id: data.id, file } satisfies Reply, { transfer: [file.buffer] })
    }
  } catch (error) {
    // A module that ran out of memory stays broken, so the next request gets a fresh one.
    if (!signal?.aborted) wasm = loadWasm()
    postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) } satisfies Reply)
  }
}
