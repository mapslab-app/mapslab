import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Lettering } from './label'
import type { Arena, Areas } from './layers'
import { gable, ridgePoints, type Roof } from './roofs'
import { eroded, gridPoints, heightAt, terrainMesh, type Surface } from './terrain'
import { SKINS, type Mesh, type Role, type Skin } from './types'

/** Terrain detail below this many mm is merged away. A print layer is several times thicker. */
const FLATNESS = 0.03

export type Inlay = { depth: number; raise: number }
export type SolidOptions = {
  inlays: Record<Skin, Inlay>
  /** Least sideways thickness of a skin, in mm. */
  skin: number
  embed: number
  layerHeight: number
}

export function buildSolids(
  wasm: ManifoldToplevel, arena: Arena, ground: Surface, areas: Areas, label: Lettering | null, extra: { buildings: Manifold[]; bridges: Manifold[]; /** Some buildings may have parts that nothing holds up. */ floating?: boolean }, o: SolidOptions,
): Partial<Record<Role, Manifold>> {
  const { Manifold } = wasm
  const solidUnder = (s: Surface) => {
    const { positions, indices } = terrainMesh(s)
    const dense = new Manifold(new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: indices }))
    try {
      return arena.keep(dense.simplify(FLATNESS))
    } finally {
      // By far the largest mesh, so it does not wait for the arena.
      dense.delete()
    }
  }
  const land = solidUnder(ground)
  const core = solidUnder(eroded(ground, o.skin))
  const ceiling = land.boundingBox().max[2] + 10
  const shifted = (solid: Manifold, dz: number) => (dz ? arena.keep(solid.translate(0, 0, dz)) : solid)

  const solids: Partial<Record<Role, Manifold>> = {}
  const cuts: Manifold[] = []
  for (const role of SKINS) {
    if (areas.skins[role].isEmpty()) continue
    const { depth, raise } = o.inlays[role]
    const column = arena.keep(areas.skins[role].extrude(ceiling))
    const cut = arena.keep(column.subtract(shifted(core, -depth)))
    cut.status() // Booleans are lazy; evaluate once here because two results build on it.
    solids[role] = arena.keep(cut.intersect(shifted(land, raise)))
    cuts.push(cut)
  }

  if (extra.bridges.length) {
    const decks = arena.keep(Manifold.union(extra.bridges))
    for (const role of SKINS) {
      const skin = solids[role]
      if (role !== 'road' && skin) solids[role] = arena.keep(skin.subtract(decks))
    }
    solids.road = solids.road ? arena.keep(solids.road.add(decks)) : decks
    cuts.push(decks)
  }

  /** Even the lowest building stands a layer above the streets. */
  const clearance = o.layerHeight + (solids.road ? Math.max(0, o.inlays.road.raise) : 0)
  const blocks = areas.buildings.flatMap(({ height, area, roofs }) =>
    area.decompose().map((footprint) => arena.keep(footprint)).flatMap((footprint) => block(footprint, height, roofs)),
  )
  if (extra.buildings.length) {
    const column = arena.keep(areas.detailed.extrude(100_000))
    const shapes = arena.keep(arena.keep(Manifold.union(extra.buildings)).intersect(column))
    blocks.push(shapes)
    if (extra.floating) blocks.push(...supports(shapes))
  }
  if (blocks.length) {
    solids.building = arena.keep(Manifold.union(blocks))
    cuts.push(solids.building)
  }
  if (label) cuts.push(label.cut)
  solids.terrain = cuts.length ? arena.keep(land.subtract(arena.keep(Manifold.union(cuts)))) : land
  return solids

  /** Pillars under parts that hang in the air on their own, such as a sphere on legs too thin for the map. */
  function supports(shapes: Manifold): Manifold[] {
    return shapes.decompose().map((piece) => arena.keep(piece)).flatMap((piece) => {
      const { min, max } = piece.boundingBox()
      const under = heightAt(ground, (min[0] + max[0]) / 2, (min[1] + max[1]) / 2)
      if (min[2] <= under) return []
      const foot = Math.max(o.layerHeight, under - o.embed)
      return [arena.keep(arena.keep(arena.keep(piece.slice(min[2] + 0.01)).extrude(min[2] + 0.02 - foot)).translate(0, 0, foot))]
    })
  }

  /** Flat top, base sunk below the lowest ground it touches, both on whole print layers. Pitched roofs sit on top. */
  function block(footprint: CrossSection, height: number, roofs: Roof[]): Manifold[] {
    let low = Infinity
    let high = -Infinity
    const { min, max } = footprint.bounds()
    // Large buildings can span a dip or a hump that their outline never touches.
    const within = gridPoints(ground, min, max)
    const winding = within.length ? footprint.windingNumber(within) : []
    for (const [x, y] of [...footprint.toPolygons().flat(), ...within.filter((_, i) => winding[i])]) {
      const z = heightAt(ground, x, y)
      low = Math.min(low, z)
      high = Math.max(high, z)
    }
    const snap = (z: number) => Math.round(z / o.layerHeight) * o.layerHeight
    const bottom = Math.max(o.layerHeight, snap(low - o.embed))
    const top = Math.max(snap((low + high) / 2 + height), snap(high + clearance))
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

export function toMesh(solid: Manifold): Mesh {
  const { numProp, vertProperties, triVerts } = solid.getMesh()
  if (numProp !== 3) throw new Error(`Expected bare positions, got ${numProp} properties per vertex`)
  return { positions: vertProperties, indices: triVerts }
}
