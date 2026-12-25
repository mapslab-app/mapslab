import type { ManifoldToplevel } from 'manifold-3d'
import type { Font } from 'opentype.js'
import type { DetailSource } from '../sources/details'
import type { CoverSource, FeatureSource, HeightSource } from '../sources/source'
import { bridgeDecks } from './bridges'
import { detailedBuildings } from './details'
import { gridStep, RIM } from './fine'
import { describeHeights, labelDepth, labelSolid, layoutLabel, type LabelText, type Unit } from './label'
import { Arena, layoutAreas } from './layers'
import { mmPerMeter, type Frame } from './project'
import { toMesh, type BuildBlocks } from './blocks'
import { buildSolids, type Inlay } from './solids'
import { gridSize, surface } from './terrain'
import { ROLES, type Part, type Role, type Skin } from './types'

export type Settings = {
  frame: Frame
  /** Color per role as #rrggbb, or null when the layer is off. Terrain is always on. Without a color for roofs, they belong to the buildings. */
  colors: Record<Role, string | null> & { terrain: string }
  inlays: Record<Skin, Inlay>
  /** Lettering on the front wall, raised (above 0) or engraved (below 0) by `raise` mm. `heights` adds the height range. */
  label: (Omit<LabelText, 'heights'> & { heights: Unit | null; color: string; raise: number }) | null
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

export async function buildModel(
  wasm: ManifoldToplevel,
  sources: { features: FeatureSource; heights: HeightSource; cover: CoverSource; details?: DetailSource; fonts: () => Promise<Font[]> },
  s: Settings,
  signal?: AbortSignal,
  blocks?: BuildBlocks,
): Promise<Result> {
  const timings: Record<string, number> = {}
  let mark = performance.now()
  const lap = (name: string) => {
    const now = performance.now()
    timings[name] = Math.round(now - mark)
    mark = now
  }

  const { frame } = s
  const [cols, rows] = gridSize(frame.size, gridStep(frame.size))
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
    const detailed = details && detailedBuildings(wasm, arena, details, grid, ground, {
      mmPerMeter: k, buildingScale: s.buildingScale, embed: EMBED, raise, rotation: frame.rotation,
    })
    const areas = layoutAreas(wasm, arena, features, {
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
    const bridges = bridgeDecks(wasm, arena, areas.bridges, ground, { mmPerMeter: k * s.exaggeration, raise, embed: EMBED })
    const label = s.label && lettering?.rings.length ? labelSolid(wasm, arena, lettering.rings, s.label.raise) : null
    const solids = await buildSolids(wasm, arena, ground, areas, label, { buildings: detailed?.solids ?? [], bridges, floating: !!details?.parts.length }, {
      inlays: s.inlays, embed: EMBED, tiled: s.colors.roof !== null, flat: s.colors.flat !== null,
    }, blocks)
    const parts = ROLES.flatMap((role): Part[] => {
      const mesh = solids[role]
      if (!mesh?.indices.length) return []
      return [{ role, name: NAMES[role], color: s.colors[role] ?? s.colors.terrain, mesh }]
    })
    if (s.label && label && !label.solid.isEmpty()) parts.push({ role: 'label', name: 'Label', color: s.label.color, mesh: toMesh(label.solid) })
    lap('solids')
    const height = parts.reduce((top, { mesh }) => {
      for (let i = 2; i < mesh.positions.length; i += 3) top = Math.max(top, mesh.positions[i])
      return top
    }, 0)
    return {
      parts, height, timings, coverFailed, detailFailed, detail: details?.name ?? null,
      missing: lettering?.missing ?? '',
      attribution: [...sources.features.attribution, ...sources.heights.attribution, ...(details?.attribution ?? []), ...(cover ? sources.cover.attribution : [])],
    }
  } finally {
    arena.free()
  }
}
