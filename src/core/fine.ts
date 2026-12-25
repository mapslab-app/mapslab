/**
 * How fine the model is, in mm. Slicers leave out what their printer cannot do, so this follows the finest
 * printers in use, resin and full color inkjet, and not any nozzle.
 */

/** Distance between terrain points. Large models get a wider grid, to stay within the memory of a browser. */
export const gridStep = (size: [number, number]) => Math.max(0.2, Math.max(...size) / 1024)
/** How far the ground may stray from its height grid. */
export const FLATNESS = 0.01
/** Rugged ground is simplified further until it has no more triangles than this, or slicers get stuck. */
export const MOST_TRIANGLES = 400_000
/** How many times coarser the underside of the colored skins is, which nobody sees. */
export const HIDDEN = 5
/** Walls and gaps thinner than this are cleaned away. */
export const FEATURE = 0.2
/** Heights of plain buildings are rounded to this, so that equal ones can be built together. */
export const HEIGHT_STEP = 0.05
/** Streets and streams are drawn at least this wide. True to scale, most would be thinner than a hair. */
export const LINE = 0.5
/** What has to stand out, such as a building above the streets, does so by at least this much. */
export const STAND_OUT = 0.2
/** Width of the plain earth border that keeps the cut sides one color. */
export const RIM = 1.25
/** Least sideways thickness of a colored skin, so that no other color shines through. */
export const SKIN = 0.8
/** Thickness of roofs that have their own color. */
export const ROOF = 0.4
/** Roofs flatter than this, in degrees, carry no tiles. */
export const TILED = 10
/** Nothing but the terrain reaches lower than this. */
export const FLOOR = 0.2
/** Where a building starts underground. Common levels keep thousands of hidden steps out of the model. */
export const footing = (z: number) => Math.max(FLOOR, Math.round(z / FLOOR) * FLOOR)
