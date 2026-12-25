import type { Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Ring } from '../sources/source'
import { footing } from './fine'
import { Arena } from './layers'
import { joinPainted, paintRoofs } from './paint'
import { heightAt, type Surface } from './terrain'
import type { Mesh, PaintedMesh } from './types'

/** What all city blocks of a model share. */
export type BlockPlan = {
  /** How much detail corners may lose, in mm. */
  corners: number
  /** How far buildings reach into the ground, in mm. */
  embed: number
  /** Given when some buildings may have parts that nothing holds up. */
  ground: Surface | null
}
/** Some city blocks that touch no others, ready to be sent to a worker. */
export type BlockJob = {
  /** Outlines on the ground plan. */
  area: Ring[]
  buildings: Mesh[]
  /** The part below the ground, under each outline. */
  foundations: Mesh[]
}

/** Hands out the jobs, and then gives their pieces in the same order. */
export type BuildBlocks = (plan: BlockPlan, jobs: BlockJob[]) => Promise<{ pieces: Promise<PaintedMesh[]> }>

/** Builds one block after the other. */
export const inTurn = (wasm: ManifoldToplevel): BuildBlocks => async (plan, jobs) => {
  const pieces = jobs.map((job) => buildBlock(wasm, plan, job))
  return { pieces: Promise.resolve(pieces) }
}

export function buildBlock(wasm: ManifoldToplevel, plan: BlockPlan, job: BlockJob): PaintedMesh {
  const { Manifold } = wasm
  const local = new Arena()
  const union = (solids: Manifold[]) => local.keep(Manifold.union(solids))
  // Surveys hold a few shapes that no solid can be made of.
  const solids = (meshes: Mesh[]) => meshes.map((mesh) => local.keep(solidOf(wasm, mesh))).filter((solid) => solid.status() === 'NoError')
  try {
    const area = local.keep(new wasm.CrossSection(job.area))
    const above = local.keep(union(solids(job.buildings)).intersect(local.keep(area.extrude(100_000))))
    const standing = union([above, ...solids(job.foundations)])
    const held = union([standing, ...(plan.ground ? supports(local, standing, plan.ground, plan.embed) : [])])
    return paintRoofs(toMesh(local.keep(held.simplify(plan.corners))))
  } finally {
    local.free()
  }
}

/** Pillars under parts that hang in the air on their own, such as a sphere on legs too thin for the map. */
function supports(local: Arena, shapes: Manifold, ground: Surface, embed: number): Manifold[] {
  return shapes.decompose().map((piece) => local.keep(piece)).flatMap((piece) => {
    const { min, max } = piece.boundingBox()
    const under = heightAt(ground, (min[0] + max[0]) / 2, (min[1] + max[1]) / 2)
    if (min[2] <= under) return []
    const foot = footing(under - embed)
    return [local.keep(local.keep(local.keep(piece.slice(min[2] + 0.01)).extrude(min[2] + 0.02 - foot)).translate(0, 0, foot))]
  })
}

export const solidOf = (wasm: ManifoldToplevel, { positions, indices }: Mesh): Manifold =>
  new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: indices }))

export function toMesh(solid: Manifold): Mesh {
  const { numProp, vertProperties, triVerts } = solid.getMesh()
  if (numProp !== 3) throw new Error(`Expected bare positions, got ${numProp} properties per vertex`)
  return { positions: vertProperties, indices: triVerts }
}

/** One mesh from several that do not touch. */
export function sideBySide(meshes: Mesh[]): Mesh {
  const positions = new Float32Array(meshes.reduce((sum, m) => sum + m.positions.length, 0))
  const indices = new Uint32Array(meshes.reduce((sum, m) => sum + m.indices.length, 0))
  let [point, corner] = [0, 0]
  for (const mesh of meshes) {
    positions.set(mesh.positions, point)
    indices.set(mesh.indices.map((i) => i + point / 3), corner)
    point += mesh.positions.length
    corner += mesh.indices.length
  }
  return { positions, indices }
}

/** All buildings in one mesh. `more` may touch the pieces, which never touch each other. */
export function joinPieces(wasm: ManifoldToplevel, pieces: PaintedMesh[], more?: Mesh): PaintedMesh | undefined {
  const placed = pieces.length ? joinPainted(pieces) : undefined
  if (!more) return placed
  if (!placed) return paintRoofs(more)
  const local = new Arena()
  try {
    return paintRoofs(toMesh(local.keep(local.keep(solidOf(wasm, placed)).add(local.keep(solidOf(wasm, more))))))
  } finally {
    local.free()
  }
}
