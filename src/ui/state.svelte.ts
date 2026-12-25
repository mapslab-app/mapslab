import type { Settings } from '../core/pipeline'
import { roofRange } from '../core/roofs'
import { describePlace } from '../core/label'
import { hasBuildings, scaleOf, toMercator, EARTH, type Frame } from '../core/project'
import { ROLES, type Role } from '../core/types'
import { WIDE } from '../sources/places'
import { DETAIL_RANGE, TOWN_SCALE } from '../core/range'
import { handheld } from './device'
import { readLink, writeLink } from './saved'

const restore = () => readLink(location.hash.slice(1))

export const app = $state(restore())

/** Takes over a link that was pasted into the open page. */
export const openLink = () => Object.assign(app, restore())

export const saveToUrl = () => history.replaceState(null, '', `#${writeLink(app, placeName)}`)

const single = $derived(app.colors === 'single')
const colorOf = (color: string) => (single ? app.layers.terrain.color : color)

const size = $derived<[number, number]>([app.size[0], app.square ? app.size[0] : app.size[1]])
const frame = $derived<Frame>({ center: app.center, rotation: app.rotation, size, groundWidth: app.ground })

/** The widest area where pitched roofs still show, or 0 without buildings. */
const roofLimit = $derived(app.layers.building.on ? roofRange(size[0], app.buildingScale) : 0)

/** Closer up, the houses show where a town is. */
const showsTowns = $derived(!single && scaleOf(frame) >= TOWN_SCALE)

/** Wide areas take the name of their largest town. */
const nameLevel = $derived(app.ground <= WIDE ? 10 : 5)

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
  get labelHidden() { return app.label.on && app.label.raise === 0 && colorOf(app.label.color) === app.layers.terrain.color },
  get nameLevel() { return nameLevel },
  get hasBuildings() { return hasBuildings(frame) },
  get showsTowns() { return showsTowns },
  get roofLimit() { return roofLimit },
  get placeName() { return placeName },
  get size() { return size },
  get frame() { return frame },
  get scale() { return scaleOf(frame) },
}

export function currentSettings(): Settings {
  return $state.snapshot({
    frame,
    colors: Object.fromEntries(ROLES.map((role) => {
      const { on, color } = app.layers[role]
      const shown = role === 'terrain' || (on && (!single || (role !== 'roof' && role !== 'flat')) && (role !== 'town' || showsTowns))
      return [role, shown ? colorOf(color) : null]
    })) as Record<Role, string | null>,
    // Water lies below the ground, streets and railways above it. In one color the relief has to do all the work.
    inlays: {
      water: { depth: single ? 1 : 0.8, raise: single ? -0.8 : -0.4 },
      ice: { depth: 0.6, raise: 0 }, rock: { depth: 0.6, raise: 0 },
      forest: { depth: 0.6, raise: 0 }, grass: { depth: 0.6, raise: 0 }, town: { depth: 0.6, raise: 0 },
      road: { depth: 0.6, raise: single ? 0.4 : 0.2 },
    },
    label: app.label.on ? {
      title: app.label.title.trim() || placeName,
      detail: describePlace(app.center, scaleOf(frame)),
      heights: app.label.heights ? app.label.unit : null,
      color: colorOf(app.label.color),
      raise: app.label.raise,
    } : null,
    fine: app.fine && !handheld,
    fillBlanks: app.fillBlanks,
    detail: app.detail,
    base: 2,
    exaggeration: app.exaggeration,
    buildingScale: app.buildingScale,
    roofs: app.roofs,
    smoothing: 1,
  }) as Settings
}
