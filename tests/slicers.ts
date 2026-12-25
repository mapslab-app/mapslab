import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const run = promisify(execFile)
export const OUT = resolve('tests/out')

export const APPS = {
  bambu: '/Applications/BambuStudio.app/Contents',
  prusa: '/Applications/PrusaSlicer.app/Contents',
}
const BINARY = { bambu: 'MacOS/BambuStudio', prusa: 'MacOS/PrusaSlicer' }
export type Slicer = keyof typeof APPS
export const installed = (s: Slicer) => existsSync(join(APPS[s], BINARY[s]))

/** The command line wants complete presets, so follow `inherits` and merge. */
function preset(kind: string, name: string): Record<string, unknown> {
  const file = join(APPS.bambu, 'Resources/profiles/BBL', kind, `${name}.json`)
  const own = JSON.parse(readFileSync(file, 'utf8'))
  const base = own.inherits ? preset(kind, own.inherits) : {}
  const includes = (own.include ?? []).map((n: string) => preset(kind, n))
  return Object.assign({}, base, ...includes, own)
}

/** Triangles of each part that PrusaSlicer finds in a file, and whether it calls the part closed. */
export async function prusaParts(file: string): Promise<{ triangles: number; closed: boolean }[]> {
  const { stdout } = await run(join(APPS.prusa, BINARY.prusa), ['--info', file], { timeout: 110_000, maxBuffer: 1 << 28 })
  return [...stdout.matchAll(/number_of_facets = (\d+)\s+manifold = (\w+)/g)].map(([, n, closed]) => ({ triangles: Number(n), closed: closed === 'yes' }))
}

export type Sliced = { ok: boolean; log: string; toolsUsed: number[]; gcode: string }

/** Slices with the command line of Bambu Studio. */
export async function slice(file: string, colors: string[]): Promise<Sliced> {
  const dir = join(OUT, `bambu-${file.split('/').pop()!.replace('.3mf', '')}`)
  mkdirSync(dir, { recursive: true })
  // A slicer that crashes must not pass on the output of an earlier run.
  rmSync(join(dir, 'sliced.3mf'), { force: true })
  const write = (name: string, value: object) => {
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify(value))
    return path
  }
  const machineName = 'Bambu Lab P1S 0.4 nozzle'
  const processName = '0.20mm Standard @BBL X1C'
  const machinePreset = { ...preset('machine', machineName), from: 'system' }
  // The usual place of the prime tower is too close to the edge for the command line.
  const processPreset = { ...preset('process', processName), from: 'system', enable_prime_tower: '0' }
  const machine = write('machine.json', machinePreset)
  const process = write('process.json', processPreset)
  // The command line crashes on a 3MF without complete project settings.
  const project = {
    ...machinePreset, ...processPreset, from: 'project', name: 'project_settings', version: '02.00.02.01',
    printer_settings_id: machineName, print_settings_id: processName, filament_colour: colors,
    filament_settings_id: colors.map(() => 'Bambu PLA Basic @BBL X1C'),
  }
  const complete = join(dir, 'input.3mf')
  const files = unzipSync(readFileSync(file))
  // The app centers the model on the bed, the command line does not.
  const model = strFromU8(files['3D/3dmodel.model']).replace(/<item objectid="\d+"/, '$& transform="1 0 0 0 1 0 0 0 1 80 80 0"')
  writeFileSync(complete, zipSync({
    ...files,
    '3D/3dmodel.model': strToU8(model),
    'Metadata/project_settings.config': strToU8(JSON.stringify(project)),
  }))
  const filament = preset('filament', 'Bambu PLA Basic @BBL X1C')
  const filaments = colors.map((c, i) => write(`filament${i}.json`, { ...filament, from: 'system', filament_colour: [c] }))
  const args = ['--datadir', join(dir, 'data'), '--load-settings', `${machine};${process}`, '--load-filaments', filaments.join(';'),
    '--arrange', '0', '--slice', '0', '--outputdir', dir, '--export-3mf', 'sliced.3mf', complete]

  let ok = true
  let log = ''
  try {
    const { stdout, stderr } = await run(join(APPS.bambu, BINARY.bambu), args, { timeout: 110_000, maxBuffer: 1 << 28 })
    log = stdout + stderr
  } catch (error) {
    ok = false
    log = String(error)
  }

  let gcode = ''
  const sliced = readdirSync(dir).includes('sliced.3mf') && unzipSync(readFileSync(join(dir, 'sliced.3mf')))
  if (sliced && sliced['Metadata/plate_1.gcode']) gcode = strFromU8(sliced['Metadata/plate_1.gcode'])
  const tools = new Set([...gcode.matchAll(/^M620 S(\d+)A/gm)].map((m) => Number(m[1]) + 1))
  return { ok, log, gcode, toolsUsed: [...tools].sort() }
}
