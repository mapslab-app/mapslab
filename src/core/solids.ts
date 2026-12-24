import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Lettering } from './label'
import type { Arena, Areas } from './layers'
import { gable, ridgePoints, type Roof } from './roofs'
import { eroded, heightAt, terrainMesh, type Surface } from './terrain'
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
  wasm: ManifoldToplevel, arena: Arena, ground: Surface, areas: Areas, label: Lettering | null, o: SolidOptions,
): Partial<Record<Role, Manifold>> {
  const { Manifold } = wasm
  const solidUnder = (s: Surface) => {
    const { positions, indices } = terrainMesh(s)
    const dense = arena.keep(new Manifold(new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: indices })))
    return arena.keep(dense.simplify(FLATNESS))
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

  const blocks = areas.buildings.flatMap(({ height, area, roofs }) =>
    area.decompose().flatMap((footprint) => block(arena.keep(footprint), height, roofs)),
  )
  if (blocks.length) {
    solids.building = arena.keep(Manifold.union(blocks))
    cuts.push(solids.building)
  }
  if (label) cuts.push(label.cut)
  solids.terrain = cuts.length ? arena.keep(land.subtract(arena.keep(Manifold.union(cuts)))) : land
  return solids

  /** Flat top, base sunk below the lowest ground it touches, both on whole print layers. Pitched roofs sit on top. */
  function block(footprint: CrossSection, height: number, roofs: Roof[]): Manifold[] {
    let low = Infinity
    let high = -Infinity
    for (const ring of footprint.toPolygons()) {
      for (const [x, y] of ring) {
        const z = heightAt(ground, x, y)
        low = Math.min(low, z)
        high = Math.max(high, z)
      }
    }
    const snap = (z: number) => Math.round(z / o.layerHeight) * o.layerHeight
    const bottom = Math.max(o.layerHeight, snap(low - o.embed))
    const top = Math.max(snap((low + high) / 2 + height), snap(high) + o.layerHeight)
    const column = (z: number) => arena.keep(arena.keep(footprint.extrude(z - bottom)).translate(0, 0, bottom))

    const { min, max } = footprint.bounds()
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
