import type { Font } from 'opentype.js'
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Ring } from '../sources/source'
import type { Arena } from './layers'

/** How far letters stand out from the wall and how deep they are anchored in it, in mm. */
const RAISE = 0.6
const ANCHOR = 0.4

const TITLE = 4.6
const DETAIL = 2.9
const SIDE = 5
const GAP = 8
const FOOT = 1.6
const HEAD = 1.5

export type LabelText = { title: string; detail: string }
export type LabelLayout = {
  rings: Ring[]
  /** Wall height the lettering needs, in mm. */
  band: number
  /** Characters no bundled font has. */
  missing: string
}

/** Sets the text as outlines on the front wall: x runs along the wall, y is height above the bed. */
export function layoutLabel(fonts: Font[], { title, detail }: LabelText, width: number): LabelLayout {
  const room = width - 2 * SIDE
  const missing = new Set<string>()
  const natural = { title: measure(title), detail: measure(detail) }

  if (natural.title * TITLE + natural.detail * DETAIL + GAP <= room) {
    const right = width - SIDE - natural.detail * DETAIL
    const rings = [...set(title, TITLE, SIDE, FOOT), ...set(detail, DETAIL, title ? right : SIDE, FOOT)]
    return { rings, band: FOOT + TITLE + HEAD, missing: [...missing].join('') }
  }
  const titleCap = Math.min(TITLE, room / natural.title)
  const detailCap = Math.min(DETAIL, room / natural.detail)
  const upper = FOOT + detailCap + 0.5 * titleCap
  const rings = [...set(detail, detailCap, SIDE, FOOT), ...set(title, titleCap, SIDE, upper)]
  return { rings, band: upper + titleCap + HEAD, missing: [...missing].join('') }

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

/** Stands the outlines up against the front wall (y = 0), facing the viewer. */
export function labelSolid(wasm: ManifoldToplevel, arena: Arena, rings: Ring[]): Manifold {
  const flat: CrossSection = arena.keep(wasm.CrossSection.nonZero(rings))
  const lying = arena.keep(flat.extrude(RAISE + ANCHOR))
  const standing = arena.keep(lying.rotate(90, 0, 0))
  return arena.keep(standing.translate(0, ANCHOR, 0))
}

/** For example: 47.2682° N  11.3933° E   1:9,615 */
export function describePlace([lon, lat]: [number, number], scale: number): string {
  const degrees = (v: number, plus: string, minus: string) => `${Math.abs(v).toFixed(4)}° ${v < 0 ? minus : plus}`
  return `${degrees(lat, 'N', 'S')}  ${degrees(lon, 'E', 'W')}   1:${scale.toLocaleString('en')}`
}
