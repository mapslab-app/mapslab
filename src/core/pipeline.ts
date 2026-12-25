import type { ManifoldToplevel } from 'manifold-3d'
import type { Font } from 'opentype.js'
import type { DetailSource } from '../sources/details'
import type { CoverSource, FeatureSource, HeightSource } from '../sources/source'
import { bridgeDecks } from './bridges'
import { detailedBuildings } from './details'
import { describeHeights, labelDepth, labelSolid, layoutLabel, type LabelText, type Unit } from './label'
import { Arena, layoutAreas } from './layers'
import { minFeature, swapEstimate } from './printability'
import { mmPerMeter, type Frame } from './project'
import { buildSolids, toMesh, type Inlay } from './solids'
import { surface } from './terrain'
import { ROLES, SKINS, type Part, type Role, type Skin, type Tool } from './types'

export type Settings = {
  frame: Frame
  tools: Tool[]
  /** Tool id per role, or null when the layer is off. Terrain is always on. */
  assign: Record<Role, number | null>
  inlays: Record<Skin, Inlay>
  /** Lettering on the front wall, raised (above 0) or engraved (below 0) by `raise` mm. `heights` adds the height range. */
  label: (Omit<LabelText, 'heights'> & { heights: Unit | null; toolId: number; raise: number }) | null
  /** Real building shapes and bridge decks, where they are known. */
  detail: boolean
  /** Color land the map leaves blank from satellite data, where available. */
  fillBlanks: boolean
  layerHeight: number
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
  /** The filaments this model really uses, numbered from 1 without gaps. */
  tools: Tool[]
  /** Highest point in mm. */
  height: number
  swaps: number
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
  terrain: 'Terrain', water: 'Water', ice: 'Ice', rock: 'Rock', forest: 'Forest', grass: 'Grass', road: 'Streets', building: 'Buildings',
}

export async function buildModel(
  wasm: ManifoldToplevel,
  sources: { features: FeatureSource; heights: HeightSource; cover: CoverSource; details?: DetailSource; fonts: () => Promise<Font[]> },
  s: Settings,
  signal?: AbortSignal,
): Promise<Result> {
  const timings: Record<string, number> = {}
  let mark = performance.now()
  const lap = (name: string) => {
    const now = performance.now()
    timings[name] = Math.round(now - mark)
    mark = now
  }

  const { frame } = s
  const tool = (role: Role) => s.tools.find((t) => t.id === (s.assign[role] ?? s.assign.terrain))!
  const cell = Math.max(tool('terrain').lineWidth, Math.max(...frame.size) / 300)
  const [cols, rows] = frame.size.map((mm) => Math.round(mm / cell) + 1)
  let coverFailed = false
  const loadCover = async () => {
    if (!s.fillBlanks) return null
    try {
      return await sources.cover.load(frame, cols, rows, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      coverFailed = true
      return null
    }
  }
  let detailFailed = false
  const loadDetail = async () => {
    if (!s.detail || s.assign.building === null) return null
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
    const base = Math.ceil(Math.max(s.base, lettering?.band ?? 0) / s.layerHeight - 1e-6) * s.layerHeight
    const ground = surface(grid, frame.size, {
      mmPerMeter: k, exaggeration: s.exaggeration, base, smoothing: s.smoothing,
    })
    const raise = Math.max(0, s.inlays.road.raise)
    const detailed = details && detailedBuildings(wasm, arena, details, grid, ground, {
      mmPerMeter: k, buildingScale: s.buildingScale, minFeature: minFeature(tool('building')), layerHeight: s.layerHeight,
      embed: EMBED, clearance: s.layerHeight + raise, rotation: frame.rotation,
    })
    const areas = layoutAreas(wasm, arena, features, {
      size: frame.size,
      // The letters reach into the wall, and nothing else may be there.
      rim: Math.max(3 * tool('terrain').lineWidth, s.label ? labelDepth(s.label.raise) : 0),
      mmPerMeter: k,
      minFeature: perRole((r) => minFeature(tool(r))),
      enabled: perRole((r) => s.assign[r] !== null),
      heightStep: s.layerHeight,
      buildingScale: s.buildingScale,
      roofs: s.roofs,
      cover,
      detailed: detailed && { rings: detailed.rings, complete: details!.meshes.length > 0 },
      bridges: s.detail,
    })
    lap('layout')
    const bridges = bridgeDecks(wasm, arena, areas.bridges, ground, { mmPerMeter: k * s.exaggeration, layerHeight: s.layerHeight, raise, embed: EMBED })
    const label = s.label && lettering?.rings.length ? labelSolid(wasm, arena, lettering.rings, s.label.raise) : null
    const solids = buildSolids(wasm, arena, ground, areas, label, { buildings: detailed?.solids ?? [], bridges, floating: !!details?.parts.length }, {
      inlays: s.inlays, skin: 2 * Math.max(...SKINS.map((role) => tool(role).lineWidth)), embed: EMBED, layerHeight: s.layerHeight,
    })
    const parts = ROLES.flatMap((role): Part[] => {
      const solid = solids[role]
      if (!solid || solid.isEmpty()) return []
      return [{ role, name: NAMES[role], toolId: tool(role).id, mesh: toMesh(solid) }]
    })
    if (s.label && label && !label.solid.isEmpty()) parts.push({ role: 'label', name: 'Label', toolId: s.label.toolId, mesh: toMesh(label.solid) })
    const tools = s.tools.filter((t) => parts.some((p) => p.toolId === t.id))
    for (const part of parts) part.toolId = tools.findIndex((t) => t.id === part.toolId) + 1
    lap('solids')
    const height = parts.reduce((top, { mesh }) => {
      for (let i = 2; i < mesh.positions.length; i += 3) top = Math.max(top, mesh.positions[i])
      return top
    }, 0)
    return {
      parts, height, timings, coverFailed, detailFailed, detail: details?.name ?? null,
      tools: tools.map((t, i) => ({ ...t, id: i + 1 })),
      missing: lettering?.missing ?? '',
      swaps: swapEstimate(parts, s.layerHeight),
      attribution: [...sources.features.attribution, ...sources.heights.attribution, ...(details?.attribution ?? []), ...(cover ? sources.cover.attribution : [])],
    }
  } finally {
    arena.free()
  }
}
