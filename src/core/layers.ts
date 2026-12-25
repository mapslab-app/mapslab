import type { CrossSection, ManifoldToplevel } from 'manifold-3d'
import type { Building, Features, Ring, Road } from '../sources/source'
import { COVERS, outline, type CoverGrid } from './cover'
import { FEATURE, HEIGHT_STEP, LINE, type Fineness } from './fine'
import { guessRoofs, roofRange, type Roof } from './roofs'
import { SKINS, type Role, type Skin } from './types'

/** Remembers WASM objects, which are not garbage collected, so they can be freed together. */
export class Arena {
  #items = new Set<{ delete(): void }>()
  keep<T extends { delete(): void }>(item: T): T {
    this.#items.add(item)
    return item
  }
  /** Frees one item early. */
  drop(item: { delete(): void }) {
    if (this.#items.delete(item)) item.delete()
  }
  free() {
    for (const item of this.#items) item.delete()
    this.#items.clear()
  }
}

/** Typical carriageway widths in metres. */
const ROAD_WIDTH: Record<string, number> = {
  motorway: 24, trunk: 18, primary: 14, secondary: 11, tertiary: 9, minor: 7, busway: 6, service: 4, track: 3, rail: 5,
}
/** How many times wider than real a road may be drawn before it is left out. Major roads get more leeway. */
const MAX_WIDENING: Record<string, number> = { motorway: 40, trunk: 20, primary: 10, secondary: 6 }
const STREAM_WIDTH: Record<string, number> = { river: 12, canal: 10, stream: 3 }

export type BuildingBand = { height: number; area: CrossSection; roofs: Roof[] }
export type Areas = { skins: Record<Skin, CrossSection>; buildings: BuildingBand[]; bridges: CrossSection; /** Ground under the detailed buildings. */ detailed: CrossSection }

export type LayerOptions = {
  fineness: Pick<Fineness, 'corners' | 'gaps'>
  size: [number, number]
  /** Width of the plain earth border that keeps the cut sides one color, in mm. */
  rim: number
  mmPerMeter: number
  enabled: Record<Role, boolean>
  buildingScale: number
  /** Guess pitched roofs for small houses, if the model is large enough to show them. */
  roofs: boolean
  /** Outlines of buildings that come with their own shape, and whether they are all there is. */
  detailed: { rings: Ring[]; complete: boolean } | null
  /** Build bridges as decks instead of streets on the ground. */
  bridges: boolean
  /** Fills land the map leaves blank. */
  cover: CoverGrid | null
}

/** Splits the ground plan into areas that never overlap: buildings first, then the skins in their order. */
export function layoutAreas(wasm: ManifoldToplevel, arena: Arena, features: Features, o: LayerOptions): Areas {
  const { CrossSection } = wasm
  const keep = <T extends { delete(): void }>(item: T) => arena.keep(item)
  const plate = keep(keep(CrossSection.square([o.size[0] - 2 * o.rim, o.size[1] - 2 * o.rim])).translate(o.rim, o.rim))
  const none = keep(new CrossSection([]))
  const area = (rings: Ring[]) => keep(new CrossSection(rings.filter((r) => r.length > 2 && touches(r, o.size))))
  const grow = (s: CrossSection, by: number) => keep(s.offset(by, 'Miter', 2))
  /** Drops anything thinner than `width`. Growing back can overshoot at sharp corners, so clip to the original. */
  const open = (s: CrossSection, width: number) => keep(grow(grow(s, -width / 2), width / 2).intersect(s))
  /** Fills gaps narrower than `width`. */
  const close = (s: CrossSection, width: number) => grow(grow(s, width / 2), -width / 2)
  const tidy = (s: CrossSection) => keep(s.simplify(o.fineness.corners))
  const minus = (a: CrossSection, b: CrossSection) => keep(a.subtract(b))
  const inside = (s: CrossSection) => keep(s.intersect(plate))

  const detailed = o.detailed && o.enabled.building
    ? tidy(open(inside(close(keep(new CrossSection(o.detailed.rings)), o.fineness.gaps)), FEATURE / 2)) : none
  const buildings = o.enabled.building && !o.detailed?.complete ? bands() : []
  const built = keep(CrossSection.union([detailed, ...buildings.map((b) => b.area)]))

  const roadWidth = ({ kind }: Road) => {
    const real = (ROAD_WIDTH[kind] ?? 0) * o.mmPerMeter
    if (!real || LINE / real > (MAX_WIDENING[kind] ?? 3)) return 0
    return Math.max(real, LINE)
  }
  const streamWidth = ({ kind }: Road) => {
    const real = (STREAM_WIDTH[kind] ?? 0) * o.mmPerMeter
    return real < LINE * 0.35 ? 0 : Math.max(real, LINE)
  }

  const outlines: Record<Skin, () => Ring[]> = {
    road: () => ribbons(o.bridges ? features.roads.filter((r) => !r.bridge) : features.roads, roadWidth, o.size),
    water: () => [...features.water, ...ribbons(features.streams, streamWidth, o.size)],
    ice: () => features.ice,
    forest: () => features.forest,
    rock: () => features.rock,
    grass: () => features.grass,
    town: () => features.town,
  }
  const skins = {} as Record<Skin, CrossSection>
  let taken = built
  for (const skin of SKINS) {
    if (!o.enabled[skin]) {
      skins[skin] = none
      continue
    }
    const free = minus(inside(area(outlines[skin]())), taken)
    skins[skin] = tidy(open(free, FEATURE))
    taken = keep(taken.add(skins[skin]))
  }
  if (o.cover) fillBlanks(o.cover)
  const bridges = o.bridges && o.enabled.road
    ? tidy(open(minus(inside(area(ribbons(features.roads.filter((r) => r.bridge), roadWidth, o.size))), built), FEATURE)) : none
  return { skins, buildings, bridges, detailed }

  /** Each outline includes the covers before it, so neighbors meet without a gap. */
  function fillBlanks({ cols, rows, share }: CoverGrid) {
    const sum = new Float32Array(cols * rows)
    for (const cover of COVERS) {
      if (!o.enabled[cover]) continue
      share[cover].forEach((v, i) => (sum[i] += v))
      const blank = minus(inside(area(outline(sum, cols, rows, o.size))), taken)
      // What the map itself drew has passed this test before and stays as it is.
      skins[cover] = tidy(keep(open(keep(skins[cover].add(blank)), FEATURE).add(skins[cover])))
      taken = keep(taken.add(skins[cover]))
    }
  }

  /** Tallest first; each band excludes the taller ones, so a tower keeps its shape inside a lower block. */
  function bands(): BuildingBand[] {
    const byHeight = new Map<number, Building[]>()
    for (const b of features.buildings) {
      const steps = Math.max(1, Math.round((b.height * o.mmPerMeter * o.buildingScale) / HEIGHT_STEP))
      const group = byHeight.get(steps)
      if (group) group.push(b)
      else byHeight.set(steps, [b])
    }
    const roofs = o.roofs ? pitched() : undefined
    let taller = detailed
    const result: BuildingBand[] = []
    for (const [steps, group] of [...byHeight].sort((a, b) => b[0] - a[0])) {
      const footprint = area(group.flatMap((b) => b.rings))
      const cleaned = open(close(footprint, FEATURE / 2), FEATURE)
      const visible = tidy(open(minus(inside(cleaned), taller), FEATURE / 2))
      if (visible.isEmpty()) continue
      result.push({ height: steps * HEIGHT_STEP, area: visible, roofs: group.flatMap((b) => roofs?.get(b) ?? []) })
      taller = keep(taller.add(visible))
    }
    return result
  }

  function pitched() {
    const { mmPerMeter, buildingScale } = o
    if (o.size[0] / mmPerMeter > roofRange(o.size[0], buildingScale)) return
    return guessRoofs(features.buildings, {
      mmPerMeter, buildingScale,
      clip: (ring) => {
        if (!touches(ring, o.size)) return []
        const within = ring.every(([x, y]) => x > o.rim && x < o.size[0] - o.rim && y > o.rim && y < o.size[1] - o.rim)
        return within ? [ring] : inside(area([ring])).toPolygons()
      },
    })
  }
}

export function touches(ring: Ring, [w, h]: [number, number], margin = 0): boolean {
  let [left, right, front, back] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const [x, y] of ring) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    front = Math.min(front, y)
    back = Math.max(back, y)
  }
  return right > -margin && left < w + margin && back > -margin && front < h + margin
}

/** Turns lines into overlapping quads with octagons at the bends. The later union merges them. */
function ribbons(lines: Road[], widthOf: (r: Road) => number, size: [number, number]): Ring[] {
  const rings: Ring[] = []
  for (const road of lines) {
    const r = widthOf(road) / 2
    if (!r || !touches(road.line, size, r)) continue
    road.line.forEach(([x, y], i) => {
      rings.push(Array.from({ length: 8 }, (_, k) => {
        const angle = ((k + 0.5) * Math.PI) / 4
        return [x + r * Math.cos(angle), y + r * Math.sin(angle)]
      }))
      const next = road.line[i + 1]
      if (!next) return
      const length = Math.hypot(next[0] - x, next[1] - y)
      if (length < 1e-6) return
      const nx = (-(next[1] - y) / length) * r
      const ny = ((next[0] - x) / length) * r
      rings.push([[x - nx, y - ny], [next[0] - nx, next[1] - ny], [next[0] + nx, next[1] + ny], [x + nx, y + ny]])
    })
  }
  return rings
}
