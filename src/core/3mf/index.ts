import type { Manifold, ManifoldToplevel } from 'manifold-3d'
import { Arena } from '../layers'
import { solidOf } from '../blocks'
import { paintRoofs } from '../paint'
import type { Mesh, ModelInfo, Part } from '../types'
import { modelEntries } from './model'
import { pack } from './package'

/** Everything of one color, as one solid. Some of its triangles can be painted in another color. */
export type Body = { name: string; color: string; mesh: Mesh; paints: { name: string; color: string; from: number; to: number }[] }

/** Parts of the same color become one solid, so a model in a single color has no walls inside. */
export function bodies(wasm: ManifoldToplevel, parts: Part[]): Body[] {
  const byColor = new Map<string, Part[]>()
  for (const part of parts) {
    if (part.mesh.indices.length) byColor.set(part.color, [...(byColor.get(part.color) ?? []), part])
  }
  return [...byColor].map(([color, own]) => {
    const name = own.map((p) => p.name).join(', ')
    if (own.length === 1) return { name, color, mesh: own[0].mesh, paints: own[0].paints ?? [] }
    const painted = own.find((p) => p.paints?.length)
    const arena = new Arena()
    try {
      const solids = own.map((p) => arena.keep(arena.keep(solidOf(wasm, p.mesh)).asOriginal()))
      const whole = arena.keep(wasm.Manifold.union(solids))
      if (whole.status() !== 'NoError') throw new Error(`Could not join ${name} (${whole.status()})`)
      const { mesh, runs } = withOrigin(whole, painted && solids[own.indexOf(painted)])
      if (!painted) return { name, color, mesh, paints: [] }
      // Joining cuts the triangles anew, so the roofs have to be found again.
      const { roofs, ...again } = paintRoofs(mesh, runs)
      const ranges = { roof: [roofs.sloping, roofs.flat], flat: [roofs.flat, mesh.indices.length] }
      return { name, color, mesh: again, paints: painted.paints!.map((paint) => {
        const [from, to] = ranges[paint.role as 'roof' | 'flat']
        return { ...paint, from, to }
      }) }
    } finally {
      arena.free()
    }
  })
}

/** A mesh, with the stretches of its indices that come from the solid `of`. */
function withOrigin(solid: Manifold, of?: Manifold): { mesh: Mesh; runs: [number, number][] } {
  const { vertProperties, triVerts, runIndex, runOriginalID } = solid.getMesh()
  const id = of?.originalID()
  const runs = [...runOriginalID].flatMap((own, i): [number, number][] => (own === id ? [[runIndex[i], runIndex[i + 1]]] : []))
  return { mesh: { positions: vertProperties, indices: triVerts }, runs }
}

export function write3mf(wasm: ManifoldToplevel, parts: Part[], info: ModelInfo) {
  const colored = bodies(wasm, parts)
  if (!colored.length) throw new Error('There is nothing to export')
  return pack(modelEntries(colored, info))
}
