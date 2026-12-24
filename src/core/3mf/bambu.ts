import type { ModelInfo, Part } from '../types'
import { CORE_NS, IDENTITY, infoMetadata, triangleXml, vertexXml, xml, type Entry } from './package'

/**
 * Bambu Studio and OrcaSlicer: each part is its own mesh object, one parent object
 * groups them, and model_settings.config maps every part to a filament slot.
 *
 * Both slicers check the Application field and load bare geometry when the name is foreign,
 * so the field names the format we follow. The Description says who made the file.
 */
export function bambuEntries(parts: Part[], info: ModelInfo, center: [number, number]): Entry[] {
  const parentId = parts.length + 1

  function* model() {
    yield `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">
 <metadata name="Application">BambuStudio-02.00.02.01</metadata>
 <metadata name="BambuStudio:3mfVersion">1</metadata>
${infoMetadata(info)} <resources>
`
    for (const [i, part] of parts.entries()) {
      yield `<object id="${i + 1}" type="model"><mesh><vertices>\n`
      yield* vertexXml(part.mesh)
      yield '</vertices><triangles>\n'
      yield* triangleXml(part.mesh)
      yield '</triangles></mesh></object>\n'
    }
    const components = parts.map((_, i) => `<component objectid="${i + 1}" transform="${IDENTITY}"/>`)
    yield `<object id="${parentId}" type="model"><components>${components.join('')}</components></object>
 </resources>
 <build><item objectid="${parentId}" transform="1 0 0 0 1 0 0 0 1 ${center[0]} ${center[1]} 0" printable="1"/></build>
</model>`
  }

  const partXml = parts.map(
    (part, i) => `  <part id="${i + 1}" subtype="normal_part">
   <metadata key="name" value="${xml(part.name)}"/>
   <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
   <metadata key="extruder" value="${part.toolId}"/>
  </part>`,
  )
  const settings = `<?xml version="1.0" encoding="UTF-8"?>
<config>
 <object id="${parentId}">
  <metadata key="name" value="${xml(info.title)}"/>
  <metadata key="extruder" value="${parts[0].toolId}"/>
${partXml.join('\n')}
 </object>
 <plate>
  <metadata key="plater_id" value="1"/>
  <metadata key="plater_name" value=""/>
  <metadata key="locked" value="false"/>
  <model_instance>
   <metadata key="object_id" value="${parentId}"/>
   <metadata key="instance_id" value="0"/>
  </model_instance>
 </plate>
</config>`

  return [
    { path: '3D/3dmodel.model', chunks: model() },
    { path: 'Metadata/model_settings.config', chunks: [settings] },
  ]
}
