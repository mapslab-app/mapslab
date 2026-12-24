import type { ManifoldToplevel } from 'manifold-3d'
import type { FeatureSource, HeightSource } from '../sources/source'
import { Arena, layoutAreas } from './layers'
import { minFeature, swapEstimate } from './printability'
import { mmPerMeter, type Frame } from './project'
import { buildSolids, toMesh, type Inlay } from './solids'
import { surface } from './terrain'
import { ROLES, type Part, type Role, type Tool } from './types'

export type Settings = {
  frame: Frame
  tools: Tool[]
  /** Tool id per role, or null when the layer is off. Terrain is always on. */
  assign: Record<Role, number | null>
  inlays: Record<'water' | 'green' | 'road', Inlay>
  layerHeight: number
  base: number
  exaggeration: number
  buildingScale: number
  smoothing: number
}

export type Result = {
  parts: Part[]
  /** Highest point in mm. */
  height: number
  swaps: number
  attribution: string[]
  timings: Record<string, number>
}

export const NAMES: Record<Role, string> = {
  terrain: 'Terrain', water: 'Water', green: 'Green', road: 'Streets', building: 'Buildings',
}

export async function buildModel(
  wasm: ManifoldToplevel,
  sources: { features: FeatureSource; heights: HeightSource },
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
  const [features, grid] = await Promise.all([
    sources.features.load(frame, signal),
    sources.heights.load(frame, cols, rows, signal),
  ])
  lap('download')

  const arena = new Arena()
  try {
    const k = mmPerMeter(frame)
    const perRole = <T>(f: (role: Role) => T) => Object.fromEntries(ROLES.map((r) => [r, f(r)])) as Record<Role, T>
    const areas = layoutAreas(wasm, arena, features, {
      size: frame.size,
      mmPerMeter: k,
      minFeature: perRole((r) => minFeature(tool(r))),
      enabled: perRole((r) => s.assign[r] !== null),
      heightStep: s.layerHeight,
      buildingScale: s.buildingScale,
    })
    lap('layout')
    const ground = surface(grid, frame.size, {
      mmPerMeter: k, exaggeration: s.exaggeration, base: s.base, smoothing: s.smoothing,
    })
    const solids = buildSolids(wasm, arena, ground, areas, { inlays: s.inlays, embed: 0.6, layerHeight: s.layerHeight })
    const parts = ROLES.flatMap((role): Part[] => {
      const solid = solids[role]
      if (!solid || solid.isEmpty()) return []
      return [{ role, name: NAMES[role], toolId: tool(role).id, mesh: toMesh(solid) }]
    })
    lap('solids')
    const height = parts.reduce((top, { mesh }) => {
      for (let i = 2; i < mesh.positions.length; i += 3) top = Math.max(top, mesh.positions[i])
      return top
    }, 0)
    return {
      parts, height, timings,
      swaps: swapEstimate(parts, s.layerHeight),
      attribution: [...sources.features.attribution, ...sources.heights.attribution],
    }
  } finally {
    arena.free()
  }
}
