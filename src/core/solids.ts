import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import { footing, HIDDEN, SKIN, STAND_OUT, type Fineness } from './fine'
import { inTurn, joinPieces, sideBySide, solidOf, toMesh, type BlockJob, type BuildBlocks } from './blocks'
import type { Lettering } from './label'
import { Arena, type Areas } from './layers'
import { gable, ridgePoints, type Roof } from './roofs'
import { eroded, gridPoints, groundFlatness, heightAt, terrainMesh, type Surface } from './terrain'
import { SKINS, type Mesh, type PaintedMesh, type Role, type Skin } from './types'

/** City blocks are built in groups about this wide, in mm. */
const BLOCK = 10
/** Triangles of foundations that are cut at once. */
const BATCH = 60_000

export type Inlay = { depth: number; raise: number }
export type Solids = Partial<Record<Exclude<Role, 'building'>, Mesh>> & { building?: PaintedMesh }
export type SolidOptions = {
  fineness: Fineness
  inlays: Record<Skin, Inlay>
  /** How far buildings reach into the ground, in mm. */
  embed: number
}

export async function buildSolids(
  wasm: ManifoldToplevel, arena: Arena, ground: Surface, areas: Areas, label: Lettering | null, extra: { /** Emptied once they are on their way, to save memory. */ buildings: Mesh[]; bridges: Manifold[]; /** Some buildings may have parts that nothing holds up. */ floating?: boolean }, o: SolidOptions,
  blocksOf: BuildBlocks = inTurn(wasm),
): Promise<Solids> {
  const { Manifold } = wasm
  const flatness = groundFlatness(ground, o.fineness)
  const land = arena.keep(solidOf(wasm, terrainMesh(ground, flatness)))
  const ceiling = land.boundingBox().max[2] + 10
  const done: Partial<Record<Skin | 'terrain', Mesh>> = {}
  const solids: Partial<Record<Skin, Manifold>> = {}
  const cuts: Manifold[] = []
  // Freed before the terrain is cut, which needs the most memory of all.
  const skins = new Arena()
  const shifted = (solid: Manifold, dz: number) => (dz ? skins.keep(solid.translate(0, 0, dz)) : solid)
  try {
    const core = skins.keep(solidOf(wasm, terrainMesh(eroded(ground, SKIN), HIDDEN * flatness)))
    for (const role of SKINS) {
      if (areas.skins[role].isEmpty()) continue
      const { depth, raise } = o.inlays[role]
      const column = skins.keep(areas.skins[role].extrude(ceiling))
      const cut = arena.keep(column.subtract(shifted(core, -depth)))
      cut.status() // Booleans are lazy; evaluate once here because two results build on it.
      solids[role] = skins.keep(cut.intersect(shifted(land, raise)))
      cuts.push(cut)
    }

    if (extra.bridges.length) {
      const decks = arena.keep(Manifold.union(extra.bridges))
      for (const role of SKINS) {
        const skin = solids[role]
        if (role !== 'road' && skin) solids[role] = skins.keep(skin.subtract(decks))
      }
      solids.road = solids.road ? skins.keep(solids.road.add(decks)) : decks
      cuts.push(decks)
    }
    for (const role of SKINS) {
      const skin = solids[role]
      if (skin) done[role] = toMesh(skin)
    }
  } finally {
    skins.free()
  }

  /** Even the lowest building stands out above the streets. */
  const clearance = STAND_OUT + (done.road ? Math.max(0, o.inlays.road.raise) : 0)
  const blocks = areas.buildings.flatMap(({ height, area, roofs }) =>
    area.decompose().map((footprint) => arena.keep(footprint)).flatMap((footprint) => block(footprint, height, roofs)),
  )
  const rest = blocks.length ? arena.keep(Manifold.union(blocks)) : null
  // City blocks do not touch, so each group of them is built and freed on its own. All at once,
  // a dense city takes more than the 4 GB that WebAssembly can have.
  const started = extra.buildings.length
    ? await blocksOf({ corners: o.fineness.corners, embed: o.embed, ground: extra.floating ? ground : null }, cityBlocks()) : null
  // If the terrain fails first, nobody waits for the pieces.
  started?.pieces.catch(() => {})
  if (rest) cuts.push(rest)
  if (label) cuts.push(label.cut)
  const more = rest ? toMesh(rest) : undefined
  // Cut now, while the blocks are being built, and with as little in memory as possible.
  let terrain = land
  for (const cut of cuts) {
    const whole = terrain
    terrain = arena.keep(whole.subtract(cut))
    terrain.status()
    arena.drop(whole)
    arena.drop(cut)
  }
  done.terrain = toMesh(terrain)
  arena.drop(terrain)

  const pieces = (await started?.pieces) ?? []
  const building = joinPieces(wasm, pieces, more)
  return { ...done, ...(building && { building }) }

  /** The detailed buildings on their foundations, in groups that do not touch. */
  function cityBlocks(): BlockJob[] {
    const local = new Arena()
    try {
      return jobs(local)
    } finally {
      local.free()
      extra.buildings.length = 0
    }
  }

  function jobs(local: Arena): BlockJob[] {
    const footprints = areas.detailed.decompose().map((one) => local.keep(one))
    const boxes = footprints.map((one) => one.bounds())
    // One foundation for all that touch. Without it, earth would fill every hairline gap between two walls.
    const foundations = footprints.map((footprint) => {
      const bottom = footing(groundUnder(footprint).low - o.embed)
      const flat = footprint.extrude(ceiling)
      const placed = flat.translate(0, 0, bottom)
      const mesh = toMesh(placed)
      flat.delete()
      placed.delete()
      return mesh
    })
    // A few at a time, because a whole city at once takes more memory than phones have.
    const sunk = batches(foundations).flatMap((batch) => {
      const columns = arena.keep(solidOf(wasm, sideBySide(batch)))
      cuts.push(columns)
      const own = new Arena()
      const meshes = own.keep(columns.intersect(land)).decompose().map((one) => toMesh(own.keep(one)))
      own.free()
      return meshes
    })
    const near = Array.from(footprints, (): Mesh[] => [])
    for (const one of sunk) {
      const { min, max } = boundsOf(one.positions)
      let [best, least] = [0, Infinity]
      boxes.forEach((box, i) => {
        const off = Math.abs(box.min[0] - min[0]) + Math.abs(box.min[1] - min[1]) + Math.abs(box.max[0] - max[0]) + Math.abs(box.max[1] - max[1])
        if (off < least) [best, least] = [i, off]
      })
      near[best].push(one)
    }
    const bounds = extra.buildings.map(({ positions }) => boundsOf(positions))

    const groups = new Map<string, number[]>()
    boxes.forEach(({ min, max }, i) => {
      const key = `${Math.floor((min[0] + max[0]) / 2 / BLOCK)},${Math.floor((min[1] + max[1]) / 2 / BLOCK)}`
      groups.set(key, [...(groups.get(key) ?? []), i])
    })
    return [...groups.values()].map((own) => ({
      area: own.flatMap((i) => footprints[i].toPolygons()),
      buildings: extra.buildings.filter((_, b) => own.some((i) =>
        bounds[b].min[0] < boxes[i].max[0] && bounds[b].max[0] > boxes[i].min[0] && bounds[b].min[1] < boxes[i].max[1] && bounds[b].max[1] > boxes[i].min[1])),
      foundations: own.flatMap((i) => near[i]),
    }))
  }

  /** Lowest and highest ground under a building. */
  function groundUnder(footprint: CrossSection): { low: number; high: number } {
    let [low, high] = [Infinity, -Infinity]
    const { min, max } = footprint.bounds()
    // Large buildings can span a dip or a hump that their outline never touches.
    const within = gridPoints(ground, min, max)
    const winding = within.length ? footprint.windingNumber(within) : []
    for (const [x, y] of [...footprint.toPolygons().flat(), ...within.filter((_, i) => winding[i])]) {
      const z = heightAt(ground, x, y)
      low = Math.min(low, z)
      high = Math.max(high, z)
    }
    return { low, high }
  }

  /** Flat top, base sunk below the lowest ground it touches, whatever the slope. Pitched roofs sit on top. */
  function block(footprint: CrossSection, height: number, roofs: Roof[]): Manifold[] {
    const { min, max } = footprint.bounds()
    const { low, high } = groundUnder(footprint)
    const bottom = footing(low - o.embed)
    const top = Math.max((low + high) / 2 + height, high + clearance)
    const column = (z: number) => arena.keep(arena.keep(footprint.extrude(z - bottom)).translate(0, 0, bottom))

    const own = roofs.filter((roof) => {
      const [x, y] = roof.center
      return x > min[0] && x < max[0] && y > min[1] && y < max[1]
        && footprint.windingNumber(ridgePoints(roof)).every(Boolean)
    })
    if (!own.length) return [column(top)]
    const trim = column(top + Math.max(...own.map((r) => r.rise)) + 1)
    return [column(top), ...own.map((roof) => arena.keep(arena.keep(gable(wasm, roof, bottom, top)).intersect(trim)))]
  }
}

/** Splits foundations into groups of roughly equal size. */
function batches(meshes: Mesh[]): Mesh[][] {
  const groups: Mesh[][] = []
  let room = 0
  for (const mesh of meshes) {
    if (room <= 0) {
      groups.push([])
      room = BATCH
    }
    groups.at(-1)!.push(mesh)
    room -= mesh.indices.length / 3
  }
  return groups
}

function boundsOf(positions: Float32Array) {
  const [min, max] = [[Infinity, Infinity], [-Infinity, -Infinity]]
  positions.forEach((v, i) => {
    if (i % 3 === 2) return
    min[i % 3] = Math.min(min[i % 3], v)
    max[i % 3] = Math.max(max[i % 3], v)
  })
  return { min, max }
}
