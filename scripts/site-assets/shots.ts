import type { PlaceName } from './places'

export type Shot = {
  place: PlaceName
  pixels: [width: number, height: number]
  /** Degrees: turn around the slab (0 is square to the lettering), then height above the table. */
  view: [azimuth: number, elevation: number]
  /** Camera distance in mm. */
  distance: number
  look?: [x: number, y: number, z: number]
  fov?: number
  sun?: [azimuth: number, elevation: number]
  /** Raises layers off the slab, in mm. */
  lift?: Record<string, number>
  /** No table under the slab, so its walls are evenly lit. */
  floating?: boolean
}

export const SHOTS = {
  hero: { place: 'innsbruck', pixels: [3000, 1300], view: [0, 14.5], distance: 640, fov: 9.6, look: [0, -6, 15], sun: [-32, 40], floating: true },
  'hero-phone': { place: 'innsbruck', pixels: [1300, 1300], view: [0, 48], distance: 560, fov: 24, look: [0, -4, 6], sun: [-32, 40], floating: true },
  manhattan: { place: 'manhattan', pixels: [1800, 1350], view: [38, 27], distance: 620, look: [0, 0, 12], sun: [12, 38] },
  aletsch: { place: 'aletsch', pixels: [1800, 1350], view: [-35, 32], distance: 600, look: [0, 0, 14] },
  zermatt: { place: 'zermatt', pixels: [1800, 1350], view: [30, 34], distance: 600 },
  venice: { place: 'venice', pixels: [1800, 1350], view: [-28, 42], distance: 600, look: [0, 0, 0] },
  hallstatt: { place: 'hallstatt', pixels: [1800, 1350], view: [58, 27], distance: 800, look: [0, 0, 48], sun: [20, 40] },
  matterhorn: { place: 'matterhorn', pixels: [1800, 1350], view: [32, 24], distance: 620 },
  label: { place: 'amsterdam', pixels: [2400, 1350], view: [-20, 23], distance: 330, fov: 15, look: [-62, -96, -3], sun: [-60, 40] },
} satisfies Record<string, Shot>
