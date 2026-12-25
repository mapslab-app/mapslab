import { expect, it } from 'vitest'
import { nameOf, placeAt, type Settlement } from '../src/sources/places'
import { cached } from './helpers'

const place = (name: string, kind: string, rank: number, km: number): Settlement => ({ name, kind, rank, away: km * 1000 })

it('names a spot after the settlement it belongs to', () => {
  // Real distances from Paris' 18th arrondissement and from a meadow above Zermatt.
  expect(nameOf([place('Clichy', 'town', 16, 3.3), place('Paris', 'city', 1, 3.7), place('Montmartre', 'suburb', 18, 0.1)], 2000)).toBe('Paris')
  expect(nameOf([place('Zum See', 'hamlet', 14, 0.3), place('Zermatt', 'town', 11, 2.1), place('Randa', 'village', 12, 11.2)], 2000)).toBe('Zermatt')
  expect(nameOf([], 2000)).toBeNull()
})

it('names a wide map after its most important town', () => {
  const places = [place('Hall in Tirol', 'town', 12, 1), place('Innsbruck', 'city', 7, 9), place('München', 'city', 3, 98), place('Tirol', 'state', 6, 11)]
  expect(nameOf(places, 60_000)).toBe('Innsbruck')
})

it('reads names from the map tiles, in the reader\'s language', async () => {
  const spots: [[number, number], string, string][] = [
    [[7.4505, 46.948], 'en', 'Bern'], [[13.6478, 47.5612], 'en', 'Hallstatt'], [[-73.985, 40.7484], 'en', 'New York'],
    [[139.767, 35.68], 'en', 'Tokyo'], [[13.4183, 52.4995], 'de', 'Berlin'],
  ]
  expect(await placeAt([7.4505, 46.948], 60_000, 'en', cached)).toBe('Bern')
  expect(await Promise.all(spots.map(([at, language]) => placeAt(at, 2000, language, cached)))).toEqual(spots.map((s) => s[2]))
}, 60_000)
