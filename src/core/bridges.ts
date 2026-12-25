import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import { FLOOR } from './fine'
import type { Arena } from './layers'
import { gridPoints, heightAt, type Surface } from './terrain'

/** Thickness of a real bridge deck, in metres. */
const DECK = 1.5
/** Thinner decks would break, in mm. */
const THINNEST = 0.6
/** A lower gap under a deck fills up in most printers, in mm. */
const LOWEST_GAP = 0.4
/** Decks longer than this get piers, so nothing hangs in the air much further, in mm. */
const SPAN = 15
const PIER = 1.2

export type BridgeOptions = { mmPerMeter: number; /** Height of the streets above the ground, in mm. */ raise: number; embed: number }

/** Decks from bank to bank. Without them streets would dive to the river, because terrain data leaves bridges out. */
export function bridgeDecks(wasm: ManifoldToplevel, arena: Arena, area: CrossSection, ground: Surface, o: BridgeOptions): Manifold[] {
  return area.decompose().map((one) => arena.keep(one)).flatMap((outline) => {
    const corners = outline.toPolygons().flat() as [number, number][]
    const [ux, uy] = direction(corners)
    const along = (p: ArrayLike<number>) => p[0] * ux + p[1] * uy
    const reach = corners.map(along)
    const [from, to] = [Math.min(...reach), Math.max(...reach)]
    if (to - from < 0.5) return []
    // The banks: the highest ground near either end.
    const bank = (end: number) => corners.reduce((top, p) =>
      (Math.abs(along(p) - end) < Math.max(0.8, (to - from) * 0.05) ? Math.max(top, heightAt(ground, ...p)) : top), -Infinity)
    const [start, slope] = [bank(from), (bank(to) - bank(from)) / (to - from)]
    const deck = (p: ArrayLike<number>) => start + (along(p) - from) * slope + o.raise
    const thickness = Math.max(THINNEST, DECK * o.mmPerMeter)

    const { min, max } = outline.bounds()
    const grid = gridPoints(ground, min, max)
    const winding = grid.length ? outline.windingNumber(grid) : []
    const under = [...corners, ...grid.filter((_, i) => winding[i])]
    const low = under.reduce((least, p) => Math.min(least, heightAt(ground, ...p)), Infinity)
    const gap = under.reduce((most, p) => Math.max(most, deck(p) - thickness - heightAt(ground, ...p)), -Infinity)
    const floor = Math.max(FLOOR, low - o.embed)
    const top = Math.max(deck([ux * from, uy * from]), deck([ux * to, uy * to])) + 1
    const sloped = (z0: (p: ArrayLike<number>) => number) => arena.keep(arena.keep(outline.extrude(1)).warp((v) => {
      v[2] = v[2] > 0.5 ? deck(v) : z0(v)
    }))
    // Too low for a gap that would survive printing: a solid causeway.
    if (gap < LOWEST_GAP) return [sloped(() => Math.min(floor, start - thickness))]
    const solids = [sloped((p) => deck(p) - thickness)]
    const piers = Math.floor((to - from) / SPAN)
    for (let i = 1; i <= piers; i++) {
      const at = from + ((to - from) * i) / (piers + 1)
      const turned = arena.keep(arena.keep(wasm.CrossSection.square([PIER, 2000], true)).rotate((Math.atan2(uy, ux) * 180) / Math.PI))
      const middle = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]
      const shift = at - along(middle)
      const foot = arena.keep(arena.keep(turned.translate(middle[0] + shift * ux, middle[1] + shift * uy)).intersect(outline))
      if (foot.isEmpty()) continue
      const z = deck([ux * at, uy * at]) - thickness / 2
      if (z > floor && z < top) solids.push(arena.keep(arena.keep(foot.extrude(z - floor)).translate(0, 0, floor)))
    }
    return solids
  })
}

/** The direction in which the points spread most. */
function direction(points: [number, number][]): [number, number] {
  const mean = [0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length)
  let [xx, xy, yy] = [0, 0, 0]
  for (const [x, y] of points) {
    xx += (x - mean[0]) ** 2
    xy += (x - mean[0]) * (y - mean[1])
    yy += (y - mean[1]) ** 2
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2
  return [Math.cos(angle), Math.sin(angle)]
}
