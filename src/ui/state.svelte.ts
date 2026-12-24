import { fitBed, type Printer } from '../core/bed'
import type { Settings } from '../core/pipeline'
import { lineWidthFor } from '../core/printability'
import { describePlace } from '../core/label'
import { hasBuildings, scaleOf, toMercator, EARTH, type Frame } from '../core/project'
import { ROLES, type Role, type Tool } from '../core/types'
import list from '../data/printers.json'

export const printers = list as unknown as Printer[]
export const NOZZLES = [0.2, 0.4, 0.6, 0.8]

const CUSTOM: Printer = { id: 'custom', vendor: 'Other', name: 'Custom bed', bed: [220, 220], height: 250, nozzles: 1 }

type Layer = { on: boolean; color: string; nozzle: number }
type Saved = {
  center: [number, number]; ground: number; rotation: number; printer: string; bed: [number, number]
  colors: 'multi' | 'single'; shape: 'square' | 'bed'; mm: number | null
  /** An empty title means: use the name of the place. */
  label: { on: boolean; title: string; color: string; raise: number }
  place: {
    name: string; at: [number, number]
    /** Set for looked-up names: 10 is a town, 5 a state. Searched names have none and stay. */
    level?: number
  } | null
  layers: Record<Role, Layer>; exaggeration: number; buildingScale: number; layerHeight: number
}

const layer = (color: string): Layer => ({ on: true, color, nozzle: 0.4 })
const defaults: Saved = {
  center: [11.3933, 47.2682], ground: 2000, rotation: 0, printer: 'bbl/bambu-lab-p1s', bed: [220, 220],
  colors: 'multi', shape: 'square', mm: null,
  layers: {
    terrain: layer('#d9cdb4'), water: layer('#3c82c8'), ice: layer('#f2f2f2'), rock: layer('#8f8c88'),
    forest: layer('#3f6b3a'), grass: layer('#8db56b'),
    road: layer('#4a4a4a'), building: layer('#f2f2f2'),
  },
  label: { on: true, title: '', color: '#4a4a4a', raise: 0.6 }, place: null,
  exaggeration: 1, buildingScale: 1, layerHeight: 0.2,
}

/** Early links named a layer here instead of a color. */
function labelFrom(saved?: Partial<Saved['label']>): Saved['label'] {
  const label = { ...defaults.label, ...saved }
  return label.color.startsWith('#') ? label : { ...label, color: defaults.label.color }
}

function restore(): Saved {
  try {
    const saved = JSON.parse(decodeURIComponent(location.hash.slice(1)))
    return { ...defaults, ...saved, layers: { ...defaults.layers, ...saved.layers }, label: labelFrom(saved.label) }
  } catch {
    return defaults
  }
}

export const app = $state(restore())

export const saveToUrl = () => history.replaceState(null, '', `#${encodeURIComponent(JSON.stringify(app))}`)

const printer = $derived<Printer>(
  app.printer === 'custom' ? { ...CUSTOM, bed: app.bed } : (printers.find((p) => p.id === app.printer) ?? CUSTOM),
)

/** Layers with the same color and nozzle share a filament slot. */
const slots = $derived.by(() => {
  const tools: Tool[] = []
  const assign = {} as Record<Role, number | null>
  for (const role of ROLES) {
    const chosen = app.layers[role]
    if (!chosen.on && role !== 'terrain') {
      assign[role] = null
      continue
    }
    const { color, nozzle } = app.colors === 'single' ? app.layers.terrain : chosen
    assign[role] = slotFor(color, nozzle)
  }
  const { color, nozzle } = app.layers.terrain
  const label = app.label.on ? slotFor(app.colors === 'single' ? color : app.label.color, nozzle) : null
  return { tools, assign, label }

  function slotFor(color: string, nozzle: number): number {
    const same = tools.find((t) => t.color === color && t.nozzle === nozzle)
    if (same) return same.id
    return tools.push({ id: tools.length + 1, color, nozzle, lineWidth: lineWidthFor(nozzle) })
  }
})

const nozzleSizes = $derived([...new Set(slots.tools.map((t) => t.nozzle))])
const fit = $derived(fitBed(printer, {
  aspect: app.shape === 'square' ? 1 : printer.bed[0] / printer.bed[1],
  filaments: slots.tools.length,
  nozzlesUsed: printer.nozzles > 1 ? Math.min(printer.nozzles, slots.tools.length) : 1,
}))

const size = $derived.by((): [number, number] => {
  const width = Math.min(app.mm ?? Infinity, fit.size[0])
  return [width, Math.round((width * fit.size[1]) / fit.size[0])]
})
const origin = $derived<[number, number]>([
  fit.origin[0] + (fit.size[0] - size[0]) / 2,
  fit.origin[1] + (fit.size[1] - size[1]) / 2,
])
const frame = $derived<Frame>({ center: app.center, rotation: app.rotation, size, groundWidth: app.ground })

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
  /** Flush letters in the color of the wall cannot be seen. */
  get labelHidden() { return app.label.on && app.label.raise === 0 && slots.label === slots.assign.terrain },
  get nameLevel() { return nameLevel },
  get hasBuildings() { return hasBuildings(frame) },
  get placeName() { return placeName },
  get printer() { return printer },
  get tools() { return slots.tools },
  get nozzleSizes() { return nozzleSizes },
  get fit() { return fit },
  get size() { return size },
  get origin() { return origin },
  get frame() { return frame },
  get scale() { return scaleOf(frame) },
}

export function currentSettings(): Settings {
  const single = app.colors === 'single'
  return $state.snapshot({
    frame,
    tools: slots.tools,
    assign: slots.assign,
    // With one filament, water and streets have to read as relief.
    inlays: {
      water: { depth: single ? 1 : 0.8, raise: single ? -0.8 : -0.4 },
      ice: { depth: 0.6, raise: 0 }, rock: { depth: 0.6, raise: 0 },
      forest: { depth: 0.6, raise: 0 }, grass: { depth: 0.6, raise: 0 },
      road: { depth: 0.6, raise: single ? -0.4 : 0 },
    },
    label: slots.label !== null ? {
      title: app.label.title.trim() || placeName,
      detail: describePlace(app.center, scaleOf(frame)),
      toolId: slots.label,
      raise: app.label.raise,
    } : null,
    layerHeight: app.layerHeight,
    base: 2,
    exaggeration: app.exaggeration,
    buildingScale: app.buildingScale,
    smoothing: 1,
  }) as Settings
}
