/** Thin colored skins on the terrain. Where two overlap on the map, the earlier one wins. */
export const SKINS = ['road', 'water', 'ice', 'forest', 'rock', 'grass', 'town'] as const
export type Skin = (typeof SKINS)[number]
export type Role = 'terrain' | Skin | 'building' | 'roof' | 'flat'
export const ROLES: Role[] = ['terrain', 'water', 'ice', 'rock', 'forest', 'grass', 'town', 'road', 'building', 'roof', 'flat']

export type Mesh = { positions: Float32Array; indices: Uint32Array }

/** Buildings with the triangles of the walls first. `roofs` tells where those of sloping and of flat roofs start in `indices`. */
export type PaintedMesh = Mesh & { roofs: { sloping: number; flat: number } }

/** Triangles with a color of their own, from `from` up to `to` in `indices`. */
export type Paint = { role: Role; name: string; color: string; from: number; to: number }
/** A closed solid in one color, given as #rrggbb. Coordinates are print millimetres, origin at the front left. */
export type Part = { role: Role | 'label'; name: string; color: string; mesh: Mesh; paints?: Paint[] }

/** Every colored surface of a model, with the stretches of `indices` that belong to it. */
export function surfaces(parts: Part[]) {
  return parts.flatMap(({ role, name, color, mesh, paints = [] }) => {
    const bare: [number, number][] = []
    let at = 0
    for (const { from, to } of paints) {
      if (from > at) bare.push([at, from])
      at = to
    }
    if (at < mesh.indices.length) bare.push([at, mesh.indices.length])
    return [
      { role, name, color, mesh, ranges: bare },
      ...paints.map((paint) => ({ role: paint.role, name: paint.name, color: paint.color, mesh, ranges: [[paint.from, paint.to]] as [number, number][] })),
    ]
  })
}

export type ModelInfo = { title: string; attribution: string[]; mapUrl?: string }
