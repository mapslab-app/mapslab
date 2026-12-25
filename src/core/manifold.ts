import Module, { type ManifoldToplevel } from 'manifold-3d'
import wasmUrl from 'manifold-3d/manifold.wasm?url'

export async function loadManifold(): Promise<ManifoldToplevel> {
  const module = await Module({ locateFile: () => wasmUrl })
  ;(module as { setup?: () => void }).setup?.()
  return module
}
