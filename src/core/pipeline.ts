import type { ManifoldToplevel } from 'manifold-3d'
import type { Font } from 'opentype.js'
import type { DetailSource } from '../sources/details'
import type { CoverSource, FeatureSource, HeightSource, Ring } from '../sources/source'
import { bridgeDecks } from './bridges'
import { detailedBuildings } from './details'
import { FINE, gridStep, RIM, STANDARD } from './fine'
import { describeHeights, labelDepth, labelSolid, layoutLabel, type LabelText, type Unit } from './label'
import { Arena, layoutAreas, type BuildingBand } from './layers'
import { mmPerMeter, type Frame } from './project'
import { inTurn, joinPieces, toMesh, type BlockJob, type BlockPlan, type BuildBlocks } from './blocks'
import { buildSolids, type Inlay, type Solids } from './solids'
import { gridSize, surface, type Surface } from './terrain'
import { ROLES, SKINS, type Mesh, type Paint, type PaintedMesh, type Part, type Role, type Skin } from './types'

export type Settings = {
  frame: Frame
  /** Color per role as #rrggbb, or null when the layer is off. Terrain is always on. Without a color for roofs, they belong to the buildings. */
  colors: Record<Role, string | null> & { terrain: string }
  inlays: Record<Skin, Inlay>
  /** Lettering on the front wall, raised (above 0) or engraved (below 0) by `raise` mm. `heights` adds the height range. */
  label: (Omit<LabelText, 'heights'> & { heights: Unit | null; color: string; raise: number }) | null
  /** For full color and resin printers. Otherwise the model has what a 0.2 mm nozzle can print. */
  fine: boolean
  /** Real building shapes and bridge decks, where they are known. */
  detail: boolean
  /** Color land the map leaves blank from satellite data, where available. */
  fillBlanks: boolean
  base: number
  exaggeration: number
  buildingScale: number
  /** Guess pitched roofs for small houses. */
  roofs: boolean
  smoothing: number
}

/** How far buildings and bridges reach into the ground, in mm. */
const EMBED = 0.6

export type Result = {
  parts: Part[]
  /** Highest point in mm. */
  height: number
  /** Label characters that could not be printed. */
  missing: string
  attribution: string[]
  /** The satellite land cover could not be loaded, so blank land stayed plain. */
  coverFailed: boolean
  /** Where the building shapes come from, or null when they are plain blocks. */
  detail: string | null
  /** The building shapes could not be loaded, so blocks stand in. */
  detailFailed: boolean
  timings: Record<string, number>
}

export const NAMES: Record<Role, string> = {
  terrain: 'Terrain', water: 'Water', ice: 'Ice', rock: 'Rock', forest: 'Forest', grass: 'Grass', town: 'Towns', road: 'Streets', building: 'Buildings', roof: 'Tiled roofs', flat: 'Flat roofs',
}

const partsOf = (meshes: Solids, { colors }: Settings) => ROLES.flatMap((role): Part[] => {
  const mesh = meshes[role]
  if (!mesh?.indices.length) return []
  const part = { role, name: NAMES[role], color: colors[role] ?? colors.terrain, mesh }
  return [role === 'building' ? { ...part, paints: paintsOf(meshes.building!, colors) } : part]
})

/** Roofs without a color of their own look like the building. */
const paintsOf = ({ indices, roofs }: PaintedMesh, colors: Settings['colors']) =>
  ([['roof', roofs.sloping, roofs.flat], ['flat', roofs.flat, indices.length]] as const).flatMap(([role, from, to]): Paint[] => {
    const color = colors[role]
    return color && to > from ? [{ role, name: NAMES[role], color, from, to }] : []
  })

const finenessOf = ({ fine }: Settings) => (fine ? FINE : STANDARD)

const perSkin = <T>(f: (skin: Skin) => T) => Object.fromEntries(SKINS.map((skin) => [skin, f(skin)])) as Record<Skin, T>

const heightOf = (parts: Part[]) => parts.reduce((top, { mesh }) => {
  for (let i = 2; i < mesh.positions.length; i += 3) top = Math.max(top, mesh.positions[i])
  return top
}, 0)

export type Sources = { features: FeatureSource; heights: HeightSource; cover: CoverSource; details?: DetailSource; fonts: () => Promise<Font[]> }

type Outlines = {
  skins: Record<Skin, Ring[]>
  buildings: (Omit<BuildingBand, 'area'> & { area: Ring[] })[]
  bridges: Ring[]
  detailed: Ring[]
}
/** What to build, without anything of WebAssembly in it, so that another worker can build it. */
export type Plan = {
  result: Omit<Result, 'parts' | 'height'>
  ground: Surface
  areas: Outlines
  letters: Ring[]
  /** Shapes of the detailed buildings. */
  buildings: Mesh[]
  /** Some buildings may have parts that nothing holds up. */
  floating: boolean
}
/** City blocks that still have to be built. */
export type Blocks = { plan: BlockPlan; jobs: BlockJob[] }

/**
 * Builds a model in one go. Phones take the three steps one by one: `planModel`, `buildGround` and `addBlocks`, each in
 * a worker of its own, because only the end of a worker gives all of its memory back.
 */
export async function buildModel(wasm: ManifoldToplevel, sources: Sources, settings: Settings, signal?: AbortSignal, blocks?: BuildBlocks): Promise<Result> {
  return solidify(wasm, await planModel(wasm, sources, settings, signal), settings, blocks)
}

export async function buildGround(wasm: ManifoldToplevel, plan: Plan, settings: Settings): Promise<{ result: Result; blocks: Blocks | null }> {
  let blocks: Blocks | null = null
  const result = await solidify(wasm, plan, settings, async (plan, jobs) => {
    blocks = { plan, jobs }
    return { pieces: Promise.resolve([]) }
  })
  return { result, blocks }
}

export async function addBlocks(wasm: ManifoldToplevel, result: Result, { plan, jobs }: Blocks, settings: Settings, build = inTurn(wasm)): Promise<Result> {
  const start = performance.now()
  const pieces = await (await build(plan, jobs)).pieces
  const meshes = Object.fromEntries(result.parts.map(({ role, mesh }) => [role, mesh])) as Solids
  meshes.building = joinPieces(wasm, pieces, meshes.building)
  const parts = [...partsOf(meshes, settings), ...result.parts.filter(({ role }) => role === 'label')]
  return { ...result, parts, height: heightOf(parts), timings: { ...result.timings, blocks: Math.round(performance.now() - start) } }
}

/** Loads the map and divides the ground. */
export async function planModel(wasm: ManifoldToplevel, sources: Sources, s: Settings, signal?: AbortSignal): Promise<Plan> {
  const timings: Record<string, number> = {}
  let mark = performance.now()
  const lap = (name: string) => {
    const now = performance.now()
    timings[name] = Math.round(now - mark)
    mark = now
  }

  const { frame } = s
  const [cols, rows] = gridSize(frame.size, gridStep(frame.size, finenessOf(s)))
  let coverFailed = false
  const loadCover = async () => {
    if (!s.fillBlanks) return null
    // The satellite sees much less detail than the terrain has.
    try {
      return await sources.cover.load(frame, (cols + 1) / 2, (rows + 1) / 2, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      coverFailed = true
      return null
    }
  }
  let detailFailed = false
  const loadDetail = async () => {
    if (!s.detail || s.colors.building === null) return null
    try {
      return (await sources.details?.load(frame, signal)) ?? null
    } catch (error) {
      if (signal?.aborted) throw error
      console.warn('Building shapes:', error)
      detailFailed = true
      return null
    }
  }
  const [features, grid, cover, details, fonts] = await Promise.all([
    sources.features.load(frame, signal),
    sources.heights.load(frame, cols, rows, signal),
    loadCover(),
    loadDetail(),
    s.label ? sources.fonts() : [],
  ])
  signal?.throwIfAborted()
  lap('download')

  const arena = new Arena()
  try {
    const k = mmPerMeter(frame)
    const perRole = <T>(f: (role: Role) => T) => Object.fromEntries(ROLES.map((r) => [r, f(r)])) as Record<Role, T>
    const lettering = s.label && layoutLabel(
      fonts, { ...s.label, heights: s.label.heights ? describeHeights(grid.meters, s.label.heights) : '' }, frame.size[0],
    )
    const base = Math.max(s.base, lettering?.band ?? 0)
    const ground = surface(grid, frame.size, {
      mmPerMeter: k, exaggeration: s.exaggeration, base, smoothing: s.smoothing,
    })
    const raise = Math.max(0, s.inlays.road.raise)
    const detailed = details && detailedBuildings(wasm, details, grid, ground, {
      mmPerMeter: k, buildingScale: s.buildingScale, embed: EMBED, raise, rotation: frame.rotation,
    })
    const areas = layoutAreas(wasm, arena, features, {
      fineness: finenessOf(s),
      size: frame.size,
      // The letters reach into the wall, and nothing else may be there.
      rim: Math.max(RIM, s.label ? labelDepth(s.label.raise) : 0),
      mmPerMeter: k,
      enabled: perRole((r) => s.colors[r] !== null),
      buildingScale: s.buildingScale,
      roofs: s.roofs,
      cover,
      detailed: detailed && { rings: detailed.rings, complete: details!.meshes.length > 0 },
      bridges: s.detail,
    })
    lap('layout')
    return {
      result: {
        timings, coverFailed, detailFailed, detail: details?.name ?? null,
        missing: lettering?.missing ?? '',
        attribution: [...sources.features.attribution, ...sources.heights.attribution, ...(details?.attribution ?? []), ...(cover ? sources.cover.attribution : [])],
      },
      ground,
      areas: {
        skins: perSkin((skin) => areas.skins[skin].toPolygons()),
        buildings: areas.buildings.map((band) => ({ ...band, area: band.area.toPolygons() })),
        bridges: areas.bridges.toPolygons(),
        detailed: areas.detailed.toPolygons(),
      },
      letters: lettering?.rings ?? [],
      buildings: detailed?.shapes ?? [],
      floating: !!details?.parts.length,
    }
  } finally {
    arena.free()
  }
}

async function solidify(wasm: ManifoldToplevel, { result, ground, areas, letters, buildings, floating }: Plan, s: Settings, blocks?: BuildBlocks): Promise<Result> {
  const start = performance.now()
  const arena = new Arena()
  try {
    const area = (rings: Ring[]) => arena.keep(new wasm.CrossSection(rings))
    const bridges = bridgeDecks(wasm, arena, area(areas.bridges), ground, {
      mmPerMeter: mmPerMeter(s.frame) * s.exaggeration, raise: Math.max(0, s.inlays.road.raise), embed: EMBED,
    })
    const label = s.label && letters.length ? labelSolid(wasm, arena, letters, s.label.raise) : null
    const solids = await buildSolids(wasm, arena, ground, {
      skins: perSkin((skin) => area(areas.skins[skin])),
      buildings: areas.buildings.map((band) => ({ ...band, area: area(band.area) })),
      bridges: area(areas.bridges),
      detailed: area(areas.detailed),
    }, label, { buildings, bridges, floating }, {
      fineness: finenessOf(s), inlays: s.inlays, embed: EMBED,
    }, blocks)
    const parts = partsOf(solids, s)
    if (s.label && label && !label.solid.isEmpty()) parts.push({ role: 'label', name: 'Label', color: s.label.color, mesh: toMesh(label.solid) })
    return { ...result, parts, height: heightOf(parts), timings: { ...result.timings, solids: Math.round(performance.now() - start) } }
  } finally {
    arena.free()
  }
}
