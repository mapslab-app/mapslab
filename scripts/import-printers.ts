/**
 * Reads bed facts (sizes, keep-out zones, nozzle reach) from slicers installed on this Mac.
 * Run: node scripts/import-printers.ts
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Printer, Rect } from '../src/core/bed.ts'

type Profile = Record<string, any>
const app = (name: string) => `/Applications/${name}.app/Contents/Resources/profiles`

function readVendor(root: string, vendor: string): Printer[] {
  const profiles = new Map<string, Profile>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.json')) {
        try {
          const profile = JSON.parse(readFileSync(path, 'utf8'))
          profiles.set(profile.name, profile)
        } catch {
          console.warn(`Skipped unreadable profile ${path}`)
        }
      }
    }
  }
  const dir = join(root, vendor, 'machine')
  if (!existsSync(dir)) return []
  walk(dir)

  const get = (p: Profile | undefined, key: string): any => p && (p[key] ?? get(profiles.get(p.inherits), key))
  const printers = new Map<string, Printer>()
  for (const p of profiles.values()) {
    if (p.type !== 'machine' || p.instantiation !== 'true') continue
    const name: string = get(p, 'printer_model') ?? p.name
    if (printers.has(name) || vendor === 'OrcaArena' || /copy mode|mirror mode/i.test(p.name)) continue
    const outline = points(get(p, 'printable_area'))
    const height = Number(get(p, 'printable_height'))
    if (outline.length < 3 || !height) continue
    const [left, front, right, back] = bounds(outline)
    // Round beds: use the square inside the circle.
    const inset = outline.length > 8 ? (right - left) * (1 - Math.SQRT1_2) / 2 : 0
    const shift = ([l, f, r, b]: Rect): Rect => [l - left - inset, f - front - inset, r - left - inset, b - front - inset]
    const zones = [get(p, 'bed_exclude_area'), get(p, 'wrapping_exclude_area')]
      .map(points).filter((z) => z.length === 4).map((z) => shift(bounds(z)))
    const reach = (get(p, 'extruder_printable_area') ?? [])
      .map((a: string) => shift(bounds(points(a.split(',')))))
    const tools = get(p, 'nozzle_diameter')
    printers.set(name, {
      id: `${vendor}/${name}`.toLowerCase().replace(/[^a-z0-9/]+/g, '-'),
      vendor: vendor === 'BBL' ? 'Bambu Lab' : vendor,
      name,
      bed: [round(right - left - 2 * inset), round(back - front - 2 * inset)],
      height,
      nozzles: Array.isArray(tools) ? tools.length : 1,
      ...(zones.length && { keepOut: zones }),
      ...(reach.length > 1 && { reach }),
    })
  }
  return [...printers.values()]
}

const round = (n: number) => Math.round(n * 10) / 10
function points(value: unknown): [number, number][] {
  if (!Array.isArray(value)) return []
  return value.map((s) => String(s).trim().split('x').map(Number) as [number, number])
    .filter((p) => p.length === 2 && p.every(Number.isFinite))
}
function bounds(p: [number, number][]): Rect {
  const xs = p.map((q) => q[0])
  const ys = p.map((q) => q[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

const orca = app('OrcaSlicer')
const vendors = readdirSync(orca, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !['BBL', 'Custom', 'OrcaFilamentLibrary'].includes(d.name)).map((d) => d.name)
const printers = [...readVendor(app('BambuStudio'), 'BBL'), ...vendors.flatMap((v) => readVendor(orca, v))]
  .sort((a, b) => a.vendor.localeCompare(b.vendor) || a.name.localeCompare(b.name, 'en', { numeric: true }))
writeFileSync('src/data/printers.json', `[\n${printers.map((p) => JSON.stringify(p)).join(',\n')}\n]\n`)
console.log(`${printers.length} printers from ${new Set(printers.map((p) => p.vendor)).size} makers`)
