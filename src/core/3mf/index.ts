import type { Dialect, ModelInfo, Part } from '../types'
import { bambuEntries } from './bambu'
import { pack } from './package'
import { prusaEntries } from './prusa'

/** `origin` is where the model's front left corner lands on the bed, in mm. */
export function write3mf(parts: Part[], info: ModelInfo, dialect: Dialect, origin: [number, number]) {
  const entries = dialect === 'bambu' ? bambuEntries : prusaEntries
  return pack(entries(parts, info, origin))
}
