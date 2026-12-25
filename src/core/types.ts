/** Thin colored skins on the terrain. Where two overlap on the map, the earlier one wins. */
export const SKINS = ['road', 'water', 'ice', 'forest', 'rock', 'grass', 'town'] as const
export type Skin = (typeof SKINS)[number]
export type Role = 'terrain' | Skin | 'building' | 'roof' | 'flat'
export const ROLES: Role[] = ['terrain', 'water', 'ice', 'rock', 'forest', 'grass', 'town', 'road', 'building', 'roof', 'flat']

export type Mesh = { positions: Float32Array; indices: Uint32Array }

/** A closed solid in one color, given as #rrggbb. Coordinates are print millimetres, origin at the front left. */
export type Part = { role: Role | 'label'; name: string; color: string; mesh: Mesh }

export type ModelInfo = { title: string; attribution: string[]; mapUrl?: string }
