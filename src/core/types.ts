/** Thin colored skins on the terrain. Where two overlap on the map, the earlier one wins. */
export const SKINS = ['road', 'water', 'ice', 'forest', 'rock', 'grass'] as const
export type Skin = (typeof SKINS)[number]
export type Role = 'terrain' | Skin | 'building'
export const ROLES: Role[] = ['terrain', 'water', 'ice', 'rock', 'forest', 'grass', 'road', 'building']

/** One filament slot. Slots that share a printhead share its nozzle size. */
export type Tool = { id: number; nozzle: number; lineWidth: number; color: string }

export type Mesh = { positions: Float32Array; indices: Uint32Array }

/** A closed solid printed with a single tool. Coordinates are print millimetres, origin at the front left. */
export type Part = { role: Role | 'label'; name: string; toolId: number; mesh: Mesh }

export type ModelInfo = { title: string; attribution: string[]; mapUrl?: string }
export type Dialect = 'bambu' | 'prusa'
