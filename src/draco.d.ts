/** The package ships no types. Only what we call is listed. */
declare module 'draco3dgltf' {
  export type DecoderModule = {
    Decoder: new () => {
      DecodeArrayToMesh(data: Int8Array, length: number, mesh: Mesh): { ok(): boolean; error_msg(): string }
      GetAttributeByUniqueId(mesh: Mesh, id: number): object
      GetAttributeDataArrayForAllPoints(mesh: Mesh, attribute: object, type: number, bytes: number, at: number): boolean
      GetTrianglesUInt32Array(mesh: Mesh, bytes: number, at: number): boolean
    }
    Mesh: new () => Mesh
    DT_FLOAT32: number
    HEAPF32: Float32Array
    _malloc(bytes: number): number
    _free(at: number): void
    destroy(item: object): void
  }
  type Mesh = { num_points(): number; num_faces(): number }
  const draco: { createDecoderModule(options: object): Promise<DecoderModule> }
  export default draco
}
declare module 'draco3dgltf/draco_decoder_gltf_nodejs.js' {
  import type { DecoderModule } from 'draco3dgltf'
  const load: (options: { locateFile(): string }) => Promise<DecoderModule>
  export default load
}
