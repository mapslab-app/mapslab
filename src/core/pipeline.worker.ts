import Module, { type ManifoldToplevel } from 'manifold-3d'
import { parse, type Font } from 'opentype.js'
import cyrillic from '@fontsource/noto-sans/files/noto-sans-cyrillic-700-normal.woff?url'
import greek from '@fontsource/noto-sans/files/noto-sans-greek-700-normal.woff?url'
import latinExt from '@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff?url'
import latin from '@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff?url'
import vietnamese from '@fontsource/noto-sans/files/noto-sans-vietnamese-700-normal.woff?url'
import wasmUrl from 'manifold-3d/manifold.wasm?url'
import { mapterhorn } from '../sources/mapterhorn'
import { openFreeMap } from '../sources/openfreemap'
import { write3mf } from './3mf'
import { buildModel, type Result, type Settings } from './pipeline'
import type { Dialect, ModelInfo } from './types'

export type Request =
  | { id: number; type: 'build'; settings: Settings }
  | { id: number; type: 'export'; info: ModelInfo; dialect: Dialect; origin: [number, number] }
export type Reply = { id: number } & ({ result: Result } | { file: Uint8Array<ArrayBuffer> } | { error: string })

let loadedFonts: Promise<Font[]> | undefined
const fonts = () => (loadedFonts ??= Promise.all([latin, latinExt, cyrillic, greek, vietnamese].map(async (url) =>
  parse(await (await fetch(url)).arrayBuffer()))))
const sources = { features: openFreeMap(), heights: mapterhorn(), fonts }
const wasm: Promise<ManifoldToplevel> = Module({ locateFile: () => wasmUrl }).then((m) => {
  ;(m as { setup?: () => void }).setup?.()
  return m
})
let model: Result | undefined
let loading: AbortController | undefined

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'build') {
      loading?.abort()
      loading = new AbortController()
      model = await buildModel(await wasm, sources, data.settings, loading.signal)
      postMessage({ id: data.id, result: model } satisfies Reply)
    } else {
      if (!model) throw new Error('Build a model first')
      const file = write3mf(model.parts, data.info, data.dialect, data.origin)
      postMessage({ id: data.id, file } satisfies Reply, { transfer: [file.buffer] })
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) } satisfies Reply)
  }
}
