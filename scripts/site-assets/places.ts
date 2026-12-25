/** The slabs on the landing page. Everything not listed here is an app default. */
export type Place = {
  center: [lon: number, lat: number]
  /** Ground width in metres. */
  ground: number
  title: string
  rotation?: number
  single?: string
  /** Sloping roofs look like the rest of the building. */
  untiled?: boolean
}

export const PLACES = {
  amsterdam: { title: 'Amsterdam', center: [4.8925, 52.3722], ground: 2400 },
  innsbruck: { title: 'Innsbruck', center: [11.3933, 47.2712], ground: 2600 },
  manhattan: { title: 'Manhattan', center: [-73.985, 40.7484], ground: 2000, untiled: true },
  aletsch: { title: 'Aletsch Glacier', center: [8.0231, 46.5185], ground: 10_000 },
  zermatt: { title: 'Zermatt', center: [7.735, 46.005], ground: 20_000 },
  venice: { title: 'Venice', center: [12.3345, 45.4365], ground: 2600 },
  hallstatt: { title: 'Hallstatt', center: [13.6478, 47.5612], ground: 900 },
  matterhorn: { title: 'Matterhorn', center: [7.6586, 45.9766], ground: 6000, single: '#e9e6df' },
} satisfies Record<string, Place>

export type PlaceName = keyof typeof PLACES
