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
function preset(slicer: Slicer, kind: string, name: string): Record<string, unknown> {
  const file = join(APPS[slicer], 'Resources/profiles/BBL', kind, `${name}.json`)
  const own = JSON.parse(readFileSync(file, 'utf8'))
  const base = own.inherits ? preset(slicer, kind, own.inherits) : {}
  const includes = (own.include ?? []).map((n: string) => preset(slicer, kind, n))
  return Object.assign({}, base, ...includes, own)
}

export type Sliced = { ok: boolean; log: string; toolsUsed: number[]; gcode: string }

export async function slice(slicer: Slicer, file: string, colors: string[]): Promise<Sliced> {
  const dir = join(OUT, `${slicer}-${file.split('/').pop()!.replace('.3mf', '')}`)
  mkdirSync(dir, { recursive: true })
  // A slicer that crashes must not pass on the output of an earlier run.
  for (const old of ['plate.gcode', 'sliced.3mf']) rmSync(join(dir, old), { force: true })
  const bin = join(APPS[slicer], BINARY[slicer])
  let args: string[]
  if (slicer === 'prusa') {
    const n = colors.length
    const config = join(dir, 'config.ini')
    const per = (v: string | number) => Array(n).fill(v).join(',')
    writeFileSync(config, [
      `nozzle_diameter = ${per(0.4)}`, `filament_diameter = ${per(1.75)}`, `temperature = ${per(210)}`,
      `extruder_colour = ${colors.join(';')}`, 'bed_shape = 0x0,250x0,250x210,0x210', 'layer_height = 0.2',
      'first_layer_height = 0.2', 'gcode_flavor = marlin2', 'use_relative_e_distances = 1',
      'layer_gcode = G92 E0', 'skirts = 0',
    ].join('\n'))
    args = ['--datadir', join(dir, 'data'), '--load', config, '--dont-arrange', '-g', '-o', join(dir, 'plate.gcode'), file]
  } else {
    const write = (name: string, value: object) => {
      const path = join(dir, name)
      writeFileSync(path, JSON.stringify(value))
      return path
    }
    const machineName = 'Bambu Lab P1S 0.4 nozzle'
    const processName = '0.20mm Standard @BBL X1C'
    const machinePreset = { ...preset(slicer, 'machine', machineName), from: 'system' }
    const processPreset = { ...preset(slicer, 'process', processName), from: 'system' }
    const machine = write('machine.json', machinePreset)
    const process = write('process.json', processPreset)
    // The command line crashes on a 3MF without complete project settings.
    const project = {
      ...machinePreset, ...processPreset, from: 'project', name: 'project_settings', version: '02.00.02.01',
      printer_settings_id: machineName, print_settings_id: processName, filament_colour: colors,
      filament_settings_id: colors.map(() => 'Bambu PLA Basic @BBL X1C'),
    }
    const complete = join(dir, 'input.3mf')
    writeFileSync(complete, zipSync({
      ...unzipSync(readFileSync(file)),
      'Metadata/project_settings.config': strToU8(JSON.stringify(project)),
    }))
    const filament = preset(slicer, 'filament', 'Bambu PLA Basic @BBL X1C')
    const filaments = colors.map((c, i) => write(`filament${i}.json`, { ...filament, from: 'system', filament_colour: [c] }))
    args = ['--datadir', join(dir, 'data'), '--load-settings', `${machine};${process}`, '--load-filaments', filaments.join(';'),
      '--arrange', '0', '--slice', '0', '--outputdir', dir, '--export-3mf', 'sliced.3mf', complete]
  }

  let ok = true
  let log = ''
  try {
    const { stdout, stderr } = await run(bin, args, { timeout: 110_000, maxBuffer: 1 << 28 })
    log = stdout + stderr
  } catch (error) {
    ok = false
    log = String(error)
  }

  let gcode = ''
  if (slicer === 'prusa') {
    const path = join(dir, 'plate.gcode')
    if (existsSync(path)) gcode = readFileSync(path, 'utf8')
  } else {
    const sliced = readdirSync(dir).includes('sliced.3mf') && unzipSync(readFileSync(join(dir, 'sliced.3mf')))
    if (sliced && sliced['Metadata/plate_1.gcode']) gcode = strFromU8(sliced['Metadata/plate_1.gcode'])
  }
  const used = slicer === 'prusa' ? /^T(\d)\b/gm : /^M620 S(\d+)A/gm
  const tools = new Set([...gcode.matchAll(used)].map((m) => Number(m[1]) + 1))
  return { ok, log, gcode, toolsUsed: [...tools].sort() }
}
