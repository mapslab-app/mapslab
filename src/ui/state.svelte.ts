import type { Settings } from '../core/pipeline'
import { lineWidthFor, minFeature } from '../core/printability'
import { roofRange } from '../core/roofs'
import { describePlace } from '../core/label'
import { hasBuildings, scaleOf, toMercator, EARTH, type Frame } from '../core/project'
import { ROLES, type Role, type Tool } from '../core/types'
import { DETAIL_RANGE } from '../core/range'
import { readSaved, type Saved } from './saved'

function restore(): Saved {
  let saved: unknown
  try {
    saved = JSON.parse(decodeURIComponent(location.hash.slice(1)))
  } catch {
    // No link, or a broken one.
  }
  return readSaved(saved)
}

export const app = $state(restore())

/** Takes over a link that was pasted into the open page. */
export const openLink = () => Object.assign(app, restore())

export const saveToUrl = () => history.replaceState(null, '', `#${encodeURIComponent(JSON.stringify(app))}`)

/** Layers with the same color and nozzle share a filament slot. */
const slots = $derived.by(() => {
  const { terrain } = app.layers
  const mixed = app.mixedNozzles && app.colors === 'multi'
  const tools: Tool[] = []
  const assign = {} as Record<Role, number | null>
  for (const role of ROLES) {
    const chosen = app.layers[role]
    if (!chosen.on && role !== 'terrain') {
      assign[role] = null
      continue
    }
    assign[role] = slotFor(app.colors === 'single' ? terrain.color : chosen.color, mixed ? chosen.nozzle : terrain.nozzle)
  }
  const label = app.label.on ? slotFor(app.colors === 'single' ? terrain.color : app.label.color, terrain.nozzle) : null
  return { tools, assign, label }

  function slotFor(color: string, nozzle: number): number {
    const same = tools.find((t) => t.color === color && t.nozzle === nozzle)
    if (same) return same.id
    return tools.push({ id: tools.length + 1, color, nozzle, lineWidth: lineWidthFor(nozzle) })
  }
})

const size = $derived<[number, number]>([app.size[0], app.square ? app.size[0] : app.size[1]])
const frame = $derived<Frame>({ center: app.center, rotation: app.rotation, size, groundWidth: app.ground })

/** The widest area where pitched roofs can be printed, or 0 without buildings. */
const roofLimit = $derived.by(() => {
  const tool = slots.tools.find((t) => t.id === slots.assign.building)
  return tool ? roofRange(size[0], app.buildingScale, app.layerHeight, minFeature(tool)) : 0
})

/** Wide areas are named after their region. */
const nameLevel = $derived(app.ground <= 40_000 ? 10 : 5)

/** The known place name, unless the frame has moved on to somewhere else. */
const placeName = $derived.by(() => {
  if (!app.place || (app.place.level && app.place.level !== nameLevel)) return ''
  const [a, b] = [toMercator(app.place.at), toMercator(app.center)]
  const meters = Math.hypot(a[0] - b[0], a[1] - b[1]) * EARTH * Math.cos((app.center[1] * Math.PI) / 180)
  return meters < app.ground / 2 ? app.place.name : ''
})

export const plan = {
  get detailRange() { return DETAIL_RANGE / Math.max(1, size[1] / size[0]) },
  /** Flush letters in the color of the wall cannot be seen. */
  get labelHidden() { return app.label.on && app.label.raise === 0 && slots.label === slots.assign.terrain },
  get nameLevel() { return nameLevel },
  get hasBuildings() { return hasBuildings(frame) },
  get roofLimit() { return roofLimit },
  get placeName() { return placeName },
  get tools() { return slots.tools },
  get size() { return size },
  get frame() { return frame },
  get scale() { return scaleOf(frame) },
}

export function currentSettings(): Settings {
  const single = app.colors === 'single'
  return $state.snapshot({
    frame,
    tools: slots.tools,
    assign: slots.assign,
    // Water lies below the ground, streets and railways above it. With one filament the relief has to do all the work.
    inlays: {
      water: { depth: single ? 1 : 0.8, raise: single ? -0.8 : -0.4 },
      ice: { depth: 0.6, raise: 0 }, rock: { depth: 0.6, raise: 0 },
      forest: { depth: 0.6, raise: 0 }, grass: { depth: 0.6, raise: 0 },
      road: { depth: 0.6, raise: single ? 0.4 : 0.2 },
    },
    label: slots.label !== null ? {
      title: app.label.title.trim() || placeName,
      detail: describePlace(app.center, scaleOf(frame)),
      heights: app.label.heights ? app.label.unit : null,
      toolId: slots.label,
      raise: app.label.raise,
    } : null,
    fillBlanks: app.fillBlanks,
    detail: app.detail,
    layerHeight: app.layerHeight,
    base: 2,
    exaggeration: app.exaggeration,
    buildingScale: app.buildingScale,
    roofs: app.roofs,
    smoothing: 1,
  }) as Settings
}
