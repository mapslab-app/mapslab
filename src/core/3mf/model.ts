import type { ModelInfo } from '../types'
import type { Body } from './index'
import { CORE_NS, IDENTITY, infoMetadata, triangleXml, vertexXml, xml, type Entry } from './package'

const MATERIAL_NS = 'http://schemas.microsoft.com/3dmanufacturing/material/2015/02'

const PRUSA_NS = 'http://schemas.slic3r.org/3mf/2017/06'

/** How slicers write that a whole triangle is painted with a filament, counted from 1. */
export const filamentMark = (filament: number) => (filament < 3 ? (filament * 4).toString(16) : `${(filament - 3).toString(16)}C`).toUpperCase()

/**
 * One object made of one mesh per color, with colors as the 3MF materials extension defines them.
 *
 * Slicers read less than the standard allows, which decides the details. OrcaSlicer keeps a single color
 * per group and wants the prefix to be `m`, and it takes the filament of each part from model_settings.config.
 * PrusaSlicer ignores colors and numbers the parts in their order here.
 *
 * Painted triangles name their color three times: `pid` is the standard, `paint_color` is for OrcaSlicer and Bambu
 * Studio, and `slic3rpe:mmu_segmentation` for PrusaSlicer.
 */
export function modelEntries(bodies: Body[], info: ModelInfo): Entry[] {
  const parentId = bodies.length + 1
  // The bodies come first, so that each has the filament of its own place.
  const colors = [...new Set([...bodies.map((b) => b.color), ...bodies.flatMap((b) => b.paints.map((p) => p.color))])]
  const groupId = (color: string) => parentId + 1 + colors.indexOf(color)
  const paint = (color: string) => {
    const filament = filamentMark(colors.indexOf(color) + 1)
    return ` pid="${groupId(color)}" p1="0" paint_color="${filament}" slic3rpe:mmu_segmentation="${filament}"`
  }

  function* model() {
    yield `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}" xmlns:m="${MATERIAL_NS}" xmlns:slic3rpe="${PRUSA_NS}">
 <metadata name="Application">mapslab</metadata>
${infoMetadata(info)} <resources>
`
    for (const color of colors) {
      yield `<m:colorgroup id="${groupId(color)}"><m:color color="${xml(color.toUpperCase())}FF"/></m:colorgroup>\n`
    }
    for (const [i, { name, color, mesh, paints }] of bodies.entries()) {
      yield `<object id="${i + 1}" name="${xml(name)}" type="model" pid="${groupId(color)}" pindex="0"><mesh><vertices>\n`
      yield* vertexXml(mesh)
      yield '</vertices><triangles>\n'
      let at = 0
      for (const { color: own, from, to } of paints) {
        yield* triangleXml(mesh, at, from)
        yield* triangleXml(mesh, from, to, own === color ? '' : paint(own))
        at = to
      }
      yield* triangleXml(mesh, at, mesh.indices.length)
      yield '</triangles></mesh></object>\n'
    }
    const components = bodies.map((_, i) => `<component objectid="${i + 1}" transform="${IDENTITY}"/>`)
    yield `<object id="${parentId}" name="${xml(info.title)}" type="model"><components>${components.join('')}</components></object>
 </resources>
 <build><item objectid="${parentId}"/></build>
</model>`
  }

  const parts = bodies.map(({ name }, i) => `  <part id="${i + 1}" subtype="normal_part">
   <metadata key="name" value="${xml(name)}"/>
   <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
   <metadata key="extruder" value="${i + 1}"/>
  </part>`)
  const settings = `<?xml version="1.0" encoding="UTF-8"?>
<config>
 <object id="${parentId}">
  <metadata key="name" value="${xml(info.title)}"/>
  <metadata key="extruder" value="1"/>
${parts.join('\n')}
 </object>
</config>`

  return [
    { path: '3D/3dmodel.model', chunks: model() },
    { path: 'Metadata/model_settings.config', chunks: [settings] },
  ]
}
