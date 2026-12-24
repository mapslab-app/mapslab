export type Rect = [left: number, front: number, right: number, back: number]

/** Facts read from slicer profiles by scripts/import-printers.ts, in mm, with the origin at the front left of the bed. */
export type Printer = {
  id: string
  vendor: string
  name: string
  bed: [number, number]
  height: number
  /** Number of nozzles that can be mounted at once. */
  nozzles: number
  /** Zones nothing may be printed in, such as the filament cutter corner on a Bambu P1. */
  keepOut?: Rect[]
  /** Area each nozzle reaches, when they differ. */
  reach?: Rect[]
}

export type Fit = { origin: [number, number]; size: [number, number]; tower: Rect | null }

type Room = { room: Rect; tower: Rect | null }

const EDGE = 3
const TOWER = 38
const GAP = 4

/**
 * Finds the largest model of the wanted shape that every used nozzle can reach, clear of
 * keep-out zones, with a strip left free for the prime tower when filaments change.
 */
export function fitBed(printer: Printer, o: { aspect: number; filaments: number; nozzlesUsed: number }): Fit {
  let area: Rect = [0, 0, ...printer.bed]
  // Which nozzle prints which filament is the slicer's choice, so stay where all of them reach.
  if (printer.reach && o.nozzlesUsed > 1) area = printer.reach.reduce(overlap, area)
  area = [area[0] + EDGE, area[1] + EDGE, area[2] - EDGE, area[3] - EDGE]

  let free = [area]
  for (const zone of printer.keepOut ?? []) free = free.flatMap((r) => around(r, zone))

  const fits: Room[] = free.flatMap((r): Room[] => (o.filaments > 1 ? withTower(r) : [{ room: r, tower: null }]))
  const best = fits
    .map(({ room, tower }) => {
      const width = Math.floor(Math.max(0, Math.min(room[2] - room[0], (room[3] - room[1]) * o.aspect)))
      return { room, tower, width }
    })
    .reduce((a, b) => (b.width > a.width ? b : a))
  const size: Fit['size'] = [best.width, Math.floor(best.width / o.aspect)]
  const origin: Fit['origin'] = [
    best.room[0] + (best.room[2] - best.room[0] - size[0]) / 2,
    best.room[1] + (best.room[3] - best.room[1] - size[1]) / 2,
  ]
  return { origin, size, tower: best.tower }
}

const overlap = (a: Rect, b: Rect): Rect => [
  Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3]),
]

/** The largest rectangles inside `r` that miss `zone`. */
function around(r: Rect, zone: Rect): Rect[] {
  const [l, f, right, back] = overlap(r, zone)
  if (l >= right || f >= back) return [r]
  const pieces: Rect[] = [
    [r[0], r[1], zone[0] - 1, r[3]], [zone[2] + 1, r[1], r[2], r[3]],
    [r[0], r[1], r[2], zone[1] - 1], [r[0], zone[3] + 1, r[2], r[3]],
  ]
  return pieces.filter((p) => p[2] > p[0] && p[3] > p[1])
}

function withTower(r: Rect): Room[] {
  return [
    { room: [r[0], r[1], r[2], r[3] - TOWER - GAP], tower: [r[2] - TOWER, r[3] - TOWER, r[2], r[3]] },
    { room: [r[0], r[1], r[2] - TOWER - GAP, r[3]], tower: [r[2] - TOWER, r[3] - TOWER, r[2], r[3]] },
  ]
}
