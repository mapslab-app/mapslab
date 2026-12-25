import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Ring } from '../sources/source'
import { FEATURE, footing, ROOF, TILED } from './fine'
import { Arena } from './layers'
import { heightAt, type Surface } from './terrain'
import type { Mesh, Role } from './types'

/** Surveyed buildings lose corners that matter less than this, in mm. */
const TOLERANCE = 0.02

/** Make sloping or flat roofs a part of their own. Otherwise they stay with the building. */
export type RoofColors = { tiled?: boolean; flat?: boolean }
/** What all city blocks of a model share. */
export type BlockPlan = RoofColors & {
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
export type Pieces = Partial<Record<Role, Mesh>>

/** What the detailed buildings may be split into. */
export const HOUSES = ['building', 'roof', 'flat'] as const satisfies Role[]

/** Hands out the jobs, and then gives their pieces in the same order. */
export type BuildBlocks = (plan: BlockPlan, jobs: BlockJob[]) => Promise<{ pieces: Promise<Pieces[]> }>

/** Builds one block after the other. */
export const inTurn = (wasm: ManifoldToplevel): BuildBlocks => async (plan, jobs) => {
  const pieces = jobs.map((job) => buildBlock(wasm, plan, job))
  return { pieces: Promise.resolve(pieces) }
}

export function buildBlock(wasm: ManifoldToplevel, plan: BlockPlan, job: BlockJob): Pieces {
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
    const split = withRoofs(wasm, local, local.keep(held.simplify(TOLERANCE)), plan)
    return Object.fromEntries(Object.entries(split).map(([role, solid]) => [role, toMesh(solid)]))
  } finally {
    local.free()
  }
}

/** Splits buildings into walls and the roofs that get their own color. */
export function withRoofs(wasm: ManifoldToplevel, local: Arena, whole: Manifold, o: RoofColors): Partial<Record<Role, Manifold>> {
  if (!o.tiled && !o.flat) return { building: whole }
  const column = (area: CrossSection) => local.keep(area.extrude(whole.boundingBox().max[2] + 1))
  const slopes = local.keep(sloping(wasm, local, whole))
  const below = local.keep(whole.translate(0, 0, -ROOF))
  // One cut gives both sides, which is much faster than cutting the roofs out of the walls again.
  const cut = (solid: Manifold, by: Manifold) => solid.split(by).map((part) => local.keep(part))
  if (o.tiled && o.flat) {
    const [building, top] = cut(whole, below)
    const [roof, flat] = cut(top, column(slopes))
    return { building, roof, flat }
  }
  const { min, max } = whole.boundingBox()
  const plate = local.keep(local.keep(wasm.CrossSection.square([max[0] - min[0] + 2, max[1] - min[1] + 2])).translate(min[0] - 1, min[1] - 1))
  const plain = o.tiled ? local.keep(plate.subtract(slopes)) : slopes
  const [building, top] = cut(whole, local.keep(below.add(column(plain))))
  return { building, [o.tiled ? 'roof' : 'flat']: top }
}

/** Ground plan of every roof that slopes, from pitched roofs to spires. */
function sloping(wasm: ManifoldToplevel, local: Arena, solid: Manifold): CrossSection {
  const { positions, indices } = toMesh(solid)
  const flattest = Math.cos((TILED * Math.PI) / 180)
  const faces: [number, number][][] = []
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => positions.subarray(indices[i + k] * 3, indices[i + k] * 3 + 3))
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const up = ux * vy - uy * vx
    const slope = up / Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, up)
    if (slope > 0.02 && slope < flattest) faces.push([[a[0], a[1]], [b[0], b[1]], [c[0], c[1]]])
  }
  // Takes in the flat strip along each ridge, then drops slivers such as walls that lean a little.
  const grow = (area: CrossSection, by: number) => local.keep(area.offset(by, 'Miter', 2))
  const closed = grow(grow(local.keep(new wasm.CrossSection(faces)), 0.6 * FEATURE), -0.6 * FEATURE)
  return grow(grow(closed, -FEATURE / 2), FEATURE / 2).intersect(closed)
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

/** All pieces of one color in one mesh. `more` are buildings that may touch them. */
export function joinPieces(wasm: ManifoldToplevel, pieces: Pieces[], role: Role, more?: Mesh): Mesh | undefined {
  const apart = pieces.flatMap((piece) => piece[role] ?? [])
  if (!apart.length) return more
  const placed = sideBySide(apart)
  if (!more) return placed
  const local = new Arena()
  try {
    return toMesh(local.keep(local.keep(solidOf(wasm, placed)).add(local.keep(solidOf(wasm, more)))))
  } finally {
    local.free()
  }
}
