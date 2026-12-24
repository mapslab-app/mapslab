import type { Part, Tool } from './types'

/** Two lines side by side: the thinnest wall every slicer prints reliably. */
export const minFeature = (tool: Tool) => 2 * tool.lineWidth

export const lineWidthFor = (nozzle: number) => Math.round(nozzle * 1.05 * 100) / 100

/** Upper bound on filament changes: slicers skip slivers that are counted here. */
export function swapEstimate(parts: Part[], layerHeight: number): number {
  const layers: Set<number>[] = []
  for (const { toolId, mesh } of parts) {
    // A closed solid crosses a layer exactly where some triangle does.
    const delta: number[] = []
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const z = [0, 1, 2].map((k) => mesh.positions[mesh.indices[i + k] * 3 + 2] / layerHeight)
      const first = Math.floor(Math.min(...z) + 0.5)
      const end = Math.floor(Math.max(...z) + 0.5)
      if (end <= first) continue
      delta[first] = (delta[first] ?? 0) + 1
      delta[end] = (delta[end] ?? 0) - 1
    }
    let open = 0
    for (let layer = 0; layer < delta.length; layer++) {
      open += delta[layer] ?? 0
      if (open > 0) (layers[layer] ??= new Set()).add(toolId)
    }
  }
  const used = layers.filter((layer) => layer?.size)
  let loaded: number | undefined
  let swaps = 0
  used.forEach((needed, i) => {
    swaps += needed.size - (loaded === undefined || needed.has(loaded) ? 1 : 0)
    // Slicers finish a layer with a filament the next one can start with.
    const others = needed.size > 1 ? [...needed].filter((id) => id !== loaded) : [...needed]
    loaded = others.find((id) => used[i + 1]?.has(id)) ?? others[0]
  })
  return swaps
}
