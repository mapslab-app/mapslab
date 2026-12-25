/** How fine the model is, in mm. Slicers leave out what their printer cannot do. */

/** What depends on how the model will be printed. */
export type Fineness = {
  /** Distance between terrain points. Large models get a wider grid, to stay within the memory of a browser. */
  grid: number
  /** Most terrain points along a side. */
  points: number
  /** How far the ground may stray from its height grid. */
  flatness: number
  /** Rugged ground is simplified further until it has no more triangles than this, or slicers get stuck. */
  triangles: number
  /** Outlines and surveyed buildings lose corners that matter less than this. */
  corners: number
  /** Gaps between houses narrower than this are closed. */
  gaps: number
}
/** Everything a filament printer with a 0.2 mm nozzle can show. */
export const STANDARD: Fineness = { grid: 0.4, points: 512, flatness: 0.02, triangles: 150_000, corners: 0.05, gaps: 0.2 }
/** For the finest printers in use, resin and full color inkjet. */
export const FINE: Fineness = { grid: 0.2, points: 1024, flatness: 0.01, triangles: 400_000, corners: 0.02, gaps: 0.1 }

export const gridStep = (size: [number, number], { grid, points }: Fineness) => Math.max(grid, Math.max(...size) / points)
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
/** Roofs flatter than this, in degrees, carry no tiles. */
export const TILED = 10
/** Anything steeper than this, in degrees, is a wall and no roof. Spires reach about 80. */
export const STEEPEST = 82
/** Nothing but the terrain reaches lower than this. */
export const FLOOR = 0.2
/** Where a building starts underground. Common levels keep thousands of hidden steps out of the model. */
export const footing = (z: number) => Math.max(FLOOR, Math.round(z / FLOOR) * FLOOR)
