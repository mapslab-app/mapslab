import type { ManifoldToplevel } from 'manifold-3d'
import { Arena } from '../layers'
import { solidOf, toMesh } from '../blocks'
import type { Mesh, ModelInfo, Part } from '../types'
import { modelEntries } from './model'
import { pack } from './package'

/** Everything of one color, as one solid. */
export type Body = { name: string; color: string; mesh: Mesh }

/** Parts of the same color become one solid, so a model in a single color has no walls inside. */
export function bodies(wasm: ManifoldToplevel, parts: Part[]): Body[] {
  const byColor = new Map<string, Part[]>()
  for (const part of parts) {
    if (part.mesh.indices.length) byColor.set(part.color, [...(byColor.get(part.color) ?? []), part])
  }
  return [...byColor].map(([color, own]) => {
    const name = own.map((p) => p.name).join(', ')
    if (own.length === 1) return { name, color, mesh: own[0].mesh }
    const arena = new Arena()
    try {
      const whole = arena.keep(wasm.Manifold.union(own.map((p) => arena.keep(solidOf(wasm, p.mesh)))))
      if (whole.status() !== 'NoError') throw new Error(`Could not join ${name} (${whole.status()})`)
      return { name, color, mesh: toMesh(whole) }
    } finally {
      arena.free()
    }
  })
}

export function write3mf(wasm: ManifoldToplevel, parts: Part[], info: ModelInfo) {
  const colored = bodies(wasm, parts)
  if (!colored.length) throw new Error('There is nothing to export')
  return pack(modelEntries(colored, info))
}
