import type { Unit } from '../core/label'
import { ROLES, type Role } from '../core/types'

/** Limits for each side of the model, in mm. */
export const SIZE = { min: 50, max: 1000 }

export type Layer = { on: boolean; color: string }
export type Saved = {
  center: [number, number]; ground: number; rotation: number
  /** Width and depth of the model in mm. The depth only counts when `square` is off. */
  size: [number, number]; square: boolean
  colors: 'multi' | 'single'
  /** An empty title means: use the name of the place. */
  label: { on: boolean; title: string; heights: boolean; unit: Unit; color: string; raise: number }
  place: {
    name: string; at: [number, number]
    /** Set for looked-up names: 10 is a town, 5 a state. Searched names have none and stay. */
    level?: number
  } | null
  layers: Record<Role, Layer>; exaggeration: number; buildingScale: number
  /** For full color and resin printers. */
  fine: boolean
  fillBlanks: boolean
  detail: boolean
  roofs: boolean
}

const layer = (color: string): Layer => ({ on: true, color })
/** Links leave out whatever has its default, so a change here also changes the models behind links already shared. */
export const defaults: Saved = {
  center: [11.3933, 47.2682], ground: 2000, rotation: 0, size: [208, 208], square: true,
  colors: 'multi',
  layers: {
    terrain: layer('#d9cdb4'), water: layer('#3c82c8'), ice: layer('#f2f2f2'), rock: layer('#8f8c88'),
    forest: layer('#3f6b3a'), grass: layer('#8db56b'),
    town: layer('#c4886a'), road: layer('#4a4a4a'), building: layer('#f2f2f2'), roof: layer('#b5553c'), flat: layer('#b4b1ab'),
  },
  label: { on: true, title: '', heights: true, unit: 'm', color: '#4a4a4a', raise: 0.6 }, place: null,
  exaggeration: 1, buildingScale: 1, fine: false, fillBlanks: true, detail: true, roofs: true,
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const fields = (v: unknown) => (isObject(v) ? v : {})
const inRange = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && v >= min && v <= max
const number = (v: unknown, min: number, max: number, otherwise: number) => (inRange(v, min, max) ? v : otherwise)
const flag = (v: unknown, otherwise: boolean) => (typeof v === 'boolean' ? v : otherwise)
const color = (v: unknown, otherwise: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : otherwise)
const oneOf = <T>(v: unknown, allowed: readonly T[], otherwise: T) => (allowed.includes(v as T) ? (v as T) : otherwise)
const text = (v: unknown, longest: number) => (typeof v === 'string' ? v.slice(0, longest) : '')
const pair = (v: unknown, x: [number, number], y: [number, number]): [number, number] | null =>
  Array.isArray(v) && v.length === 2 && inRange(v[0], ...x) && inRange(v[1], ...y) ? [v[0], v[1]] : null
/** The map projection ends near 85 degrees. */
const place = (v: unknown) => pair(v, [-180, 180], [-85, 85])

/** Links come from anyone, so every field is checked and falls back to its default. */
export function readSaved(input: unknown): Saved {
  const s = fields(input)
  const d = defaults
  const layers = fields(s.layers)
  const label = fields(s.label)
  const named = fields(s.place)
  const at = place(named.at)
  // Early links held only a width, next to a printer.
  const width = number(s.mm, SIZE.min, SIZE.max, d.size[0])
  const name = text(named.name, 100)
  return {
    center: place(s.center) ?? [...d.center],
    ground: number(s.ground, 300, 100_000, d.ground),
    rotation: number(s.rotation, -45, 45, d.rotation),
    size: pair(s.size, [SIZE.min, SIZE.max], [SIZE.min, SIZE.max]) ?? [width, width],
    square: flag(s.square, d.square),
    colors: oneOf(s.colors, ['multi', 'single'], d.colors),
    label: {
      on: flag(label.on, d.label.on),
      title: text(label.title, 60),
      heights: flag(label.heights, d.label.heights),
      unit: oneOf(label.unit, ['m', 'ft'], d.label.unit),
      color: color(label.color, d.label.color),
      raise: number(label.raise, -1, 1, d.label.raise),
    },
    place: at && name ? { name, at, ...(inRange(named.level, 5, 10) && { level: named.level }) } : null,
    layers: Object.fromEntries(ROLES.map((role) => {
      const l = fields(layers[role])
      const base = d.layers[role]
      return [role, { on: role === 'terrain' || flag(l.on, base.on), color: color(l.color, base.color) }]
    })) as Record<Role, Layer>,
    exaggeration: number(s.exaggeration, 0.5, 5, d.exaggeration),
    buildingScale: number(s.buildingScale, 0.5, 3, d.buildingScale),
    fine: flag(s.fine, d.fine),
    fillBlanks: flag(s.fillBlanks, d.fillBlanks),
    detail: flag(s.detail, d.detail),
    roofs: flag(s.roofs, d.roofs),
  }
}

/** Short settings in links and where they belong. The layers go by their role. */
const SHORT = {
  r: 'rotation', x: 'exaggeration', b: 'buildingScale',
  fine: 'fine', blanks: 'fillBlanks', detail: 'detail', pitched: 'roofs',
} as const
const LABEL = { label: 'on', t: 'title', heights: 'heights', u: 'unit', lc: 'color', lr: 'raise' } as const

const brief = (value: unknown) => (typeof value === 'boolean' ? String(Number(value)) : String(value).replace(/^#/, ''))

/** The part of a link after the #: position and ground width, then all that differs from the defaults. */
export function writeLink(s: Saved, placeName = ''): string {
  const fixed = (v: number) => String(Number(v.toFixed(5)))
  const rest = new URLSearchParams()
  if (!s.square) rest.set('s', s.size.join('x'))
  else if (s.size[0] !== defaults.size[0]) rest.set('s', String(s.size[0]))
  if (s.colors !== defaults.colors) rest.set('c', s.colors)
  // Names that were looked up can be looked up again.
  if (placeName && s.place && !s.place.level) rest.set('n', placeName)
  for (const [key, field] of Object.entries(SHORT) as [string, (typeof SHORT)[keyof typeof SHORT]][]) {
    if (s[field] !== defaults[field]) rest.set(key, brief(s[field]))
  }
  for (const [key, field] of Object.entries(LABEL) as [string, (typeof LABEL)[keyof typeof LABEL]][]) {
    if (s.label[field] !== defaults.label[field]) rest.set(key, brief(s.label[field]))
  }
  // A layer is 1 or 0 for on or off, then its color.
  for (const role of ROLES) {
    const [now, base] = [s.layers[role], defaults.layers[role]]
    const color = now.color === base.color ? '' : now.color.slice(1)
    if (color || now.on !== base.on) rest.set(role, `${Number(now.on)}${color}`)
  }
  const more = rest.toString()
  return `${fixed(s.center[1])},${fixed(s.center[0])},${s.ground}${more && `&${more}`}`
}

/** Reads short links and the long ones from before. */
export function readLink(hash: string): Saved {
  try {
    const text = decodeURIComponent(hash)
    if (text.startsWith('{')) return readSaved(JSON.parse(text))
  } catch {
    // A short link may hold a lone percent sign, and a broken one gives the defaults.
  }
  const [spot, ...more] = hash.split('&')
  const [lat, lon, ground] = spot.replace(/%2C/gi, ',').split(',').map((v) => (v ? Number(v) : NaN))
  const rest = new URLSearchParams(more.join('&'))
  const value = (key: string, like: unknown) => {
    const v = rest.get(key)
    if (v === null) return
    return typeof like === 'boolean' ? v === '1' : typeof like === 'number' ? Number(v || NaN) : v
  }
  const size = rest.get('s')?.split('x').map(Number)
  const center = [lon, lat]
  const name = rest.get('n')
  return readSaved({
    center, ground, size: size && [size[0], size[1] ?? size[0]], square: size?.length !== 2, colors: rest.get('c'),
    ...Object.fromEntries(Object.entries(SHORT).map(([key, field]) => [field, value(key, defaults[field])])),
    label: Object.fromEntries(Object.entries(LABEL).map(([key, field]) => [field, field === 'color' ? `#${rest.get(key)}` : value(key, defaults.label[field])])),
    layers: Object.fromEntries(ROLES.map((role) => {
      const v = rest.get(role)
      return [role, v ? { on: v[0] === '1', color: `#${v.slice(1)}` } : {}]
    })),
    ...(name && { place: { name, at: center } }),
  })
}

/** What the exported file says about the place. Without a label it says nothing. */
export function fileInfo({ label, center }: Pick<Saved, 'label' | 'center'>, placeName: string): { title: string; mapUrl?: string } {
  if (!label.on) return { title: 'mapslab' }
  const [lon, lat] = center
  return {
    title: label.title.trim() || placeName || `Map ${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    mapUrl: `https://www.openstreetmap.org/#map=15/${lat.toFixed(5)}/${lon.toFixed(5)}`,
  }
}
