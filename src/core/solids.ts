import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import { FEATURE, footing, HIDDEN, ROOF, SKIN, STAND_OUT, TILED } from './fine'
import type { Lettering } from './label'
import { Arena, type Areas } from './layers'
import { gable, ridgePoints, type Roof } from './roofs'
import { eroded, gridPoints, groundFlatness, heightAt, terrainMesh, type Surface } from './terrain'
import { SKINS, type Mesh, type Role, type Skin } from './types'

/** City blocks are built in groups about this wide, in mm. */
const BLOCK = 10
/** Surveyed buildings lose corners that matter less than this, in mm. */
const TOLERANCE = 0.02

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
): Partial<Record<Role, Mesh>> {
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
  // City blocks do not touch, so each group of them is built, split into colors and freed on its own. All at once,
  // a dense city takes more than the 4 GB that WebAssembly can have.
  const rest = blocks.length ? arena.keep(Manifold.union(blocks)) : null
  const pieces = extra.buildings.length ? cityBlocks() : []
  const split = rest && withRoofs(rest, arena)
  const houses: Partial<Record<Role, Mesh>> = {}
  for (const role of ['building', 'roof', 'flat'] as const) {
    const apart = pieces.flatMap((piece) => piece[role] ?? [])
    if (!apart.length) {
      if (split?.[role]) solids[role] = split[role]
      continue
    }
    const placed = sideBySide(apart)
    if (split?.[role]) solids[role] = arena.keep(arena.keep(solidOf(wasm, placed)).add(split[role]))
    else houses[role] = placed
  }
  if (rest) cuts.push(rest)
  if (label) cuts.push(label.cut)
  solids.terrain = cuts.length ? arena.keep(land.subtract(arena.keep(Manifold.union(cuts)))) : land
  for (const [role, solid] of Object.entries(solids) as [Role, Manifold][]) houses[role] = toMesh(solid)
  return houses

  /** The detailed buildings on their foundations, in groups that do not touch. */
  function cityBlocks(): Partial<Record<Role, Mesh>>[] {
    const footprints = areas.detailed.decompose().map((one) => arena.keep(one))
    const boxes = footprints.map((one) => one.bounds())
    // One foundation for all that touch. Without it, earth would fill every hairline gap between two walls.
    const foundations = footprints.map((footprint) => {
      const bottom = footing(groundUnder(footprint).low - o.embed)
      return arena.keep(arena.keep(footprint.extrude(ceiling)).translate(0, 0, bottom))
    })
    const columns = arena.keep(solidOf(wasm, sideBySide(foundations.map(toMesh))))
    cuts.push(columns)
    const sunk = arena.keep(columns.intersect(land)).decompose().map((one) => arena.keep(one))
    const near = Array.from(footprints, (): Manifold[] => [])
    for (const one of sunk) {
      const { min, max } = one.boundingBox()
      let [best, least] = [0, Infinity]
      boxes.forEach((box, i) => {
        const off = Math.abs(box.min[0] - min[0]) + Math.abs(box.min[1] - min[1]) + Math.abs(box.max[0] - max[0]) + Math.abs(box.max[1] - max[1])
        if (off < least) [best, least] = [i, off]
      })
      near[best].push(one)
    }
    const bounds = extra.buildings.map((one) => one.boundingBox())

    const groups = new Map<string, number[]>()
    boxes.forEach(({ min, max }, i) => {
      const key = `${Math.floor((min[0] + max[0]) / 2 / BLOCK)},${Math.floor((min[1] + max[1]) / 2 / BLOCK)}`
      groups.set(key, [...(groups.get(key) ?? []), i])
    })
    return [...groups.values()].map((own) => {
      const local = new Arena()
      try {
        const buildings = extra.buildings.filter((_, b) => own.some((i) =>
          bounds[b].min[0] < boxes[i].max[0] && bounds[b].max[0] > boxes[i].min[0] && bounds[b].min[1] < boxes[i].max[1] && bounds[b].max[1] > boxes[i].min[1]))
        const area = local.keep(wasm.CrossSection.union(own.map((i) => footprints[i])))
        const above = local.keep(local.keep(Manifold.union(buildings)).intersect(local.keep(area.extrude(100_000))))
        const standing = local.keep(Manifold.union([above, ...own.flatMap((i) => near[i])]))
        const held = local.keep(Manifold.union([standing, ...(extra.floating ? supports(standing, local) : [])]))
        const split = withRoofs(local.keep(held.simplify(TOLERANCE)), local)
        return Object.fromEntries(Object.entries(split).map(([role, solid]) => [role, toMesh(solid)]))
      } finally {
        local.free()
      }
    })
  }

  /** Splits buildings into walls and the roofs that get their own color. */
  function withRoofs(whole: Manifold, local: Arena): Partial<Record<Role, Manifold>> {
    if (!o.tiled && !o.flat) return { building: whole }
    const column = (area: CrossSection) => local.keep(area.extrude(whole.boundingBox().max[2] + 1))
    const slopes = local.keep(sloping(whole, local))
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
  function sloping(solid: Manifold, local: Arena): CrossSection {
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
  function supports(shapes: Manifold, local: Arena): Manifold[] {
    return shapes.decompose().map((piece) => local.keep(piece)).flatMap((piece) => {
      const { min, max } = piece.boundingBox()
      const under = heightAt(ground, (min[0] + max[0]) / 2, (min[1] + max[1]) / 2)
      if (min[2] <= under) return []
      const foot = footing(under - o.embed)
      return [local.keep(local.keep(local.keep(piece.slice(min[2] + 0.01)).extrude(min[2] + 0.02 - foot)).translate(0, 0, foot))]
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

/** One mesh from several that do not touch. */
function sideBySide(meshes: Mesh[]): Mesh {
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

export function toMesh(solid: Manifold): Mesh {
  const { numProp, vertProperties, triVerts } = solid.getMesh()
  if (numProp !== 3) throw new Error(`Expected bare positions, got ${numProp} properties per vertex`)
  return { positions: vertProperties, indices: triVerts }
}
