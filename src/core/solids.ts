import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import { FEATURE, footing, HIDDEN, ROOF, SKIN, STAND_OUT, TILED } from './fine'
import type { Lettering } from './label'
import type { Arena, Areas } from './layers'
import { gable, ridgePoints, type Roof } from './roofs'
import { eroded, gridPoints, groundFlatness, heightAt, terrainMesh, type Surface } from './terrain'
import { SKINS, type Mesh, type Role, type Skin } from './types'

export type Inlay = { depth: number; raise: number }
export type SolidOptions = {
  inlays: Record<Skin, Inlay>
  /** How far buildings reach into the ground, in mm. */
  embed: number
  /** Make sloping or flat roofs a part of their own. Otherwise they stay with the building. */
  tiled?: boolean
  flat?: boolean
}

export function buildSolids(
  wasm: ManifoldToplevel, arena: Arena, ground: Surface, areas: Areas, label: Lettering | null, extra: { buildings: Manifold[]; bridges: Manifold[]; /** Some buildings may have parts that nothing holds up. */ floating?: boolean }, o: SolidOptions,
): Partial<Record<Role, Manifold>> {
  const { Manifold } = wasm
  const solidUnder = (s: Surface, flatness: number) => arena.keep(solidOf(wasm, terrainMesh(s, flatness)))
  const flatness = groundFlatness(ground)
  const land = solidUnder(ground, flatness)
  const core = solidUnder(eroded(ground, SKIN), HIDDEN * flatness)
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

  /** Even the lowest building stands out above the streets. */
  const clearance = STAND_OUT + (solids.road ? Math.max(0, o.inlays.road.raise) : 0)
  const blocks = areas.buildings.flatMap(({ height, area, roofs }) =>
    area.decompose().map((footprint) => arena.keep(footprint)).flatMap((footprint) => block(footprint, height, roofs)),
  )
  if (extra.buildings.length) {
    const column = arena.keep(areas.detailed.extrude(100_000))
    const above = arena.keep(arena.keep(Manifold.union(extra.buildings)).intersect(column))
    // One foundation for all that touch. Without it, earth would fill every hairline gap between two walls.
    const foundations = areas.detailed.decompose().map((one) => arena.keep(one)).map((footprint) => {
      const bottom = footing(groundUnder(footprint).low - o.embed)
      return arena.keep(arena.keep(footprint.extrude(ceiling)).translate(0, 0, bottom))
    })
    const shapes = arena.keep(above.add(arena.keep(arena.keep(Manifold.union(foundations)).intersect(land))))
    blocks.push(shapes)
    if (extra.floating) blocks.push(...supports(shapes))
  }
  if (blocks.length) {
    solids.building = arena.keep(Manifold.union(blocks))
    cuts.push(solids.building)
    if (o.tiled || o.flat) {
      const slopes = arena.keep(arena.keep(sloping(solids.building)).extrude(solids.building.boundingBox().max[2] + 1))
      const top = arena.keep(solids.building.subtract(shifted(solids.building, -ROOF)))
      const [tiled, flat] = top.split(slopes).map((part) => arena.keep(part))
      solids.building = arena.keep(solids.building.subtract(o.tiled && o.flat ? top : o.tiled ? tiled : flat))
      if (o.tiled) solids.roof = tiled
      if (o.flat) solids.flat = flat
    }
  }
  if (label) cuts.push(label.cut)
  solids.terrain = cuts.length ? arena.keep(land.subtract(arena.keep(Manifold.union(cuts)))) : land
  return solids

  /** Ground plan of every roof that slopes, from pitched roofs to spires. */
  function sloping(solid: Manifold): CrossSection {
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
    const grow = (area: CrossSection, by: number) => arena.keep(area.offset(by, 'Miter', 2))
    const closed = grow(grow(arena.keep(new wasm.CrossSection(faces)), 0.6 * FEATURE), -0.6 * FEATURE)
    return grow(grow(closed, -FEATURE), FEATURE).intersect(closed)
  }

  /** Pillars under parts that hang in the air on their own, such as a sphere on legs too thin for the map. */
  function supports(shapes: Manifold): Manifold[] {
    return shapes.decompose().map((piece) => arena.keep(piece)).flatMap((piece) => {
      const { min, max } = piece.boundingBox()
      const under = heightAt(ground, (min[0] + max[0]) / 2, (min[1] + max[1]) / 2)
      if (min[2] <= under) return []
      const foot = footing(under - o.embed)
      return [arena.keep(arena.keep(arena.keep(piece.slice(min[2] + 0.01)).extrude(min[2] + 0.02 - foot)).translate(0, 0, foot))]
    })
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

export const solidOf = (wasm: ManifoldToplevel, { positions, indices }: Mesh): Manifold =>
  new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: indices }))

export function toMesh(solid: Manifold): Mesh {
  const { numProp, vertProperties, triVerts } = solid.getMesh()
  if (numProp !== 3) throw new Error(`Expected bare positions, got ${numProp} properties per vertex`)
  return { positions: vertProperties, indices: triVerts }
}
