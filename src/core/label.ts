import type { Font } from 'opentype.js'
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Ring } from '../sources/source'
import type { Arena } from './layers'

/** Thickness of the letter color behind the wall or the engraved floor, in mm. */
const BACKING = 0.8

const TITLE = 4.6
const DETAIL = 2.9
const SIDE = 5
const GAP = 8
/** Size of the heights and the space before them, relative to the title. */
const HEIGHTS = 0.7
const SPACE = 0.7
const FOOT = 1.6
const HEAD = 1.5
/** Least plain wall above and below the lettering, for stacked accents and deep descenders. */
const EDGE = 0.2

export type Unit = 'm' | 'ft'
export type LabelText = { title: string; detail: string; /** Set smaller, right behind the title. */ heights?: string }
export type LabelLayout = {
  rings: Ring[]
  /** Wall height the lettering needs, in mm. */
  band: number
  /** Characters no bundled font has. */
  missing: string
}

/** Sets the text as outlines on the front wall: x runs along the wall, y is height above the bed. */
export function layoutLabel(fonts: Font[], { title, detail, heights = '' }: LabelText, width: number): LabelLayout {
  const room = width - 2 * SIDE
  const missing = new Set<string>()
  const heightsAt = title && heights ? measure(title) + SPACE : 0
  const natural = { title: heights ? heightsAt + measure(heights) * HEIGHTS : measure(title), detail: measure(detail) }
  const heading = (cap: number, baseline: number) =>
    [...set(title, cap, SIDE, baseline), ...set(heights, cap * HEIGHTS, SIDE + heightsAt * cap, baseline)]

  if (!natural.title) {
    const cap = Math.min(DETAIL, room / natural.detail)
    return fit(set(detail, cap, SIDE, FOOT), FOOT + cap + HEAD)
  }
  if (natural.title * TITLE + natural.detail * DETAIL + GAP <= room) {
    const right = width - SIDE - natural.detail * DETAIL
    const rings = [...heading(TITLE, FOOT), ...set(detail, DETAIL, right, FOOT)]
    return fit(rings, FOOT + TITLE + HEAD)
  }
  const titleCap = Math.min(TITLE, room / natural.title)
  const detailCap = Math.min(DETAIL, room / natural.detail)
  const upper = FOOT + detailCap + 0.5 * titleCap
  const rings = [...set(detail, detailCap, SIDE, FOOT), ...heading(titleCap, upper)]
  return fit(rings, upper + titleCap + HEAD)

  /** Lifts the lettering off the bed and grows the wall where a letter needs it. */
  function fit(rings: Ring[], band: number): LabelLayout {
    let [low, high] = [Infinity, -Infinity]
    for (const [, y] of rings.flat()) {
      low = Math.min(low, y)
      high = Math.max(high, y)
    }
    const lift = Math.max(0, EDGE - low)
    return {
      rings: lift ? rings.map((ring) => ring.map(([x, y]): [number, number] => [x, y + lift])) : rings,
      band: Math.max(band, high + EDGE) + lift,
      missing: [...missing].join(''),
    }
  }

  function* glyphs(text: string) {
    let x = 0
    for (const char of text.normalize('NFC')) {
      const font = fonts.find((f) => f.charToGlyphIndex(char) > 0)
      if (!font) {
        missing.add(char)
        continue
      }
      const glyph = font.charToGlyph(char)
      const cap = font.tables.os2.sCapHeight
      yield { glyph, x, unit: 1 / cap, em: font.unitsPerEm }
      x += (glyph.advanceWidth ?? 0) / cap
    }
  }

  /** Width relative to the cap height. */
  function measure(text: string): number {
    let end = 0
    for (const { glyph, x, unit } of glyphs(text)) end = x + (glyph.advanceWidth ?? 0) * unit
    return end
  }

  function set(text: string, cap: number, left: number, baseline: number): Ring[] {
    return [...glyphs(text)].flatMap(({ glyph, x, unit, em }) =>
      outlines(glyph.getPath(0, 0, em).commands).map((ring) =>
        ring.map(([px, py]): [number, number] => [left + (x + px * unit) * cap, baseline - py * unit * cap]),
      ),
    )
  }
}

type Commands = ReturnType<ReturnType<Font['charToGlyph']>['getPath']>['commands']

function outlines(commands: Commands): Ring[] {
  const STEPS = 6
  const rings: Ring[] = []
  let ring: Ring = []
  for (const c of commands) {
    if (c.type === 'Z') continue
    if (c.type === 'M') rings.push((ring = []))
    const [x0, y0] = ring.at(-1) ?? [c.x, c.y]
    if (c.type === 'M' || c.type === 'L') ring.push([c.x, c.y])
    else {
      for (let i = 1; i <= STEPS; i++) {
        const t = i / STEPS
        const u = 1 - t
        ring.push(c.type === 'Q'
          ? [u * u * x0 + 2 * u * t * c.x1 + t * t * c.x, u * u * y0 + 2 * u * t * c.y1 + t * t * c.y]
          : [
              u ** 3 * x0 + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t ** 3 * c.x,
              u ** 3 * y0 + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t ** 3 * c.y,
            ])
      }
    }
  }
  return rings.filter((r) => r.length > 2)
}

export type Lettering = {
  solid: Manifold
  /** What to remove from the wall: the letters themselves and, when engraved, the space in front of them. */
  cut: Manifold
}

/** How far the letter color reaches into the wall, in mm. */
export const labelDepth = (raise: number) => Math.max(0, -raise) + BACKING

/**
 * Stands the outlines up in the front wall (y = 0), facing the viewer.
 * `raise` is how far the letters stand out in mm; negative values engrave them.
 */
export function labelSolid(wasm: ManifoldToplevel, arena: Arena, rings: Ring[], raise: number): Lettering {
  const flat: CrossSection = arena.keep(wasm.CrossSection.nonZero(rings))
  const slab = (front: number, back: number) => {
    const standing = arena.keep(arena.keep(flat.extrude(back - front)).rotate(90, 0, 0))
    return arena.keep(standing.translate(0, back, 0))
  }
  const back = labelDepth(raise)
  // The cut starts in front of the wall, so no film of zero thickness is left on it.
  return { solid: slab(-raise, back), cut: slab(-2, back) }
}

/** Lowest and highest point above sea level, for example: 521-965 m */
export function describeHeights(meters: Float32Array, unit: Unit): string {
  let [low, high] = [Infinity, -Infinity]
  for (const m of meters) {
    low = Math.min(low, m)
    high = Math.max(high, m)
  }
  const perMeter = unit === 'ft' ? 1 / 0.3048 : 1
  // Adding 0 turns -0 into 0.
  const [from, to] = [Math.round(low * perMeter) + 0, Math.round(high * perMeter) + 0]
  if (from === to) return `${from} ${unit}`
  return from < 0 ? `${from} to ${to} ${unit}` : `${from}-${to} ${unit}`
}

/** For example: 47.2682° N  11.3933° E   1:9,615 */
export function describePlace([lon, lat]: [number, number], scale: number): string {
  const degrees = (v: number, plus: string, minus: string) => `${Math.abs(v).toFixed(4)}° ${v < 0 ? minus : plus}`
  return `${degrees(lat, 'N', 'S')}  ${degrees(lon, 'E', 'W')}   1:${scale.toLocaleString('en')}`
}
