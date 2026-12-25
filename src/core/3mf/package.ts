import { Zip, ZipDeflate } from 'fflate'
import type { Mesh, ModelInfo } from '../types'

export type Entry = { path: string; chunks: Iterable<string> }

export const CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'
export const IDENTITY = '1 0 0 0 1 0 0 0 1 0 0 0'

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="config" ContentType="text/xml"/>
</Types>`

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`

export function xml(text: string): string {
  // XML has no way to write most control characters, and slicers reject a file that contains one.
  return text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

export function infoMetadata(info: ModelInfo): string {
  const source = info.mapUrl ? ` Map: ${info.mapUrl}` : ''
  return ` <metadata name="Title">${xml(info.title)}</metadata>
 <metadata name="Description">${xml(`Made with mapslab. Data: ${info.attribution.join('; ')}.${source}`)}</metadata>
 <metadata name="Copyright">${xml(info.attribution.join('; '))}</metadata>
`
}

const BATCH = 8192
const mm = (v: number) => String(Math.round(v * 1e4) / 1e4)

export function* vertexXml({ positions }: Mesh): Generator<string> {
  for (let start = 0; start < positions.length; start += BATCH * 3) {
    let out = ''
    const end = Math.min(start + BATCH * 3, positions.length)
    for (let i = start; i < end; i += 3) {
      out += `<vertex x="${mm(positions[i])}" y="${mm(positions[i + 1])}" z="${mm(positions[i + 2])}"/>\n`
    }
    yield out
  }
}

/** The triangles in a stretch of the indices, all with the same `extra` attributes. */
export function* triangleXml({ indices }: Mesh, from: number, to: number, extra = ''): Generator<string> {
  for (let start = from; start < to; start += BATCH * 3) {
    let out = ''
    const end = Math.min(start + BATCH * 3, to)
    for (let i = start; i < end; i += 3) {
      out += `<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"${extra}/>\n`
    }
    yield out
  }
}

/** Zips entries piece by piece, so the uncompressed XML never sits in memory as a whole. */
export function pack(entries: Entry[]): Uint8Array<ArrayBuffer> {
  const pieces: Uint8Array[] = []
  const zip = new Zip((error, piece) => {
    if (error) throw error
    pieces.push(piece)
  })
  const encoder = new TextEncoder()
  const fixed: Entry[] = [
    { path: '[Content_Types].xml', chunks: [CONTENT_TYPES] },
    { path: '_rels/.rels', chunks: [RELS] },
  ]
  for (const { path, chunks } of [...fixed, ...entries]) {
    const file = new ZipDeflate(path, { level: 6 })
    zip.add(file)
    for (const chunk of chunks) file.push(encoder.encode(chunk))
    file.push(new Uint8Array(0), true)
  }
  zip.end()

  const bytes = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const piece of pieces) {
    bytes.set(piece, at)
    at += piece.length
  }
  return bytes
}
