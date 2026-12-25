import type { Dialect } from './types'

/** Usual beds of the printers each slicer is made for, smallest first, in mm. */
const BEDS: Record<Dialect, [number, number][]> = {
  bambu: [[256, 256], [350, 320]],
  prusa: [[250, 210], [300, 300]],
}
const EDGE = 3
/** Depth to keep free behind the model for a prime tower. */
const TOWER = 42
/** The filament cutter of a Bambu P1 or X1 takes the front left corner up to here. */
const CUTTER = 19

/**
 * Where the front left corner of the model starts out on the bed. We do not know the printer, so this is a
 * good guess: centered on the smallest usual bed, moved forward if a prime tower would not fit behind it.
 */
export function placeOnBed(dialect: Dialect, [width, depth]: [number, number]): [number, number] {
  const beds = BEDS[dialect]
  const [bedWidth, bedDepth] = beds.find(([w, d]) => width <= w - 2 * EDGE && depth <= d - 2 * EDGE) ?? beds.at(-1)!
  let x = (bedWidth - width) / 2
  if (dialect === 'bambu') x = Math.max(x, Math.min(CUTTER, bedWidth - EDGE - width))
  // Too deep for the margin: leave the same little space in front and behind.
  if (depth > bedDepth - 2 * EDGE) return [x, (bedDepth - depth) / 2]
  return [x, Math.max(EDGE, Math.min((bedDepth - depth) / 2, bedDepth - EDGE - TOWER - depth))]
}
