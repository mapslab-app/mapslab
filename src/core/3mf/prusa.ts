import type { ModelInfo, Part } from '../types'
import { CORE_NS, infoMetadata, triangleXml, vertexXml, xml, type Entry } from './package'

/** PrusaSlicer: one merged mesh, with each volume given as a range of triangles. */
export function prusaEntries(parts: Part[], info: ModelInfo, center: [number, number]): Entry[] {
  function* model() {
    yield `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">
 <metadata name="slic3rpe:Version3mf">1</metadata>
${infoMetadata(info)} <metadata name="Application">open3Dmap</metadata>
 <resources><object id="1" type="model"><mesh><vertices>
`
    for (const part of parts) yield* vertexXml(part.mesh)
    yield '</vertices><triangles>\n'
    let offset = 0
    for (const part of parts) {
      yield* triangleXml(part.mesh, offset)
      offset += part.mesh.positions.length / 3
    }
    yield `</triangles></mesh></object></resources>
 <build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 ${center[0]} ${center[1]} 0" printable="1"/></build>
</model>`
  }

  let first = 0
  const volumes = parts.map((part) => {
    const last = first + part.mesh.indices.length / 3 - 1
    const volume = `  <volume firstid="${first}" lastid="${last}">
   <metadata type="volume" key="name" value="${xml(part.name)}"/>
   <metadata type="volume" key="volume_type" value="ModelPart"/>
   <metadata type="volume" key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
   <metadata type="volume" key="extruder" value="${part.toolId}"/>
  </volume>`
    first = last + 1
    return volume
  })
  const settings = `<?xml version="1.0" encoding="UTF-8"?>
<config>
 <object id="1" instances_count="1">
  <metadata type="object" key="name" value="${xml(info.title)}"/>
  <metadata type="object" key="extruder" value="${parts[0].toolId}"/>
${volumes.join('\n')}
 </object>
</config>`

  return [
    { path: '3D/3dmodel.model', chunks: model() },
    { path: 'Metadata/Slic3r_PE_model.config', chunks: [settings] },
  ]
}
