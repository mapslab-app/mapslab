import { Box3, Group, Mesh, MeshLambertMaterial, Vector3, type Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

export type Slab = {
  /** Print millimetres, z up, centred on the origin, standing on z = 0. */
  object: Group
  layers: Map<string, Object3D>
  size: Vector3
}

export async function loadSlab(url: string): Promise<Slab> {
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url)
  const layers = new Map<string, Object3D>()
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return
    const original = node.material as MeshLambertMaterial
    const { color } = original
    node.material = new MeshLambertMaterial({ color, flatShading: true })
    original.dispose()
    node.castShadow = node.receiveShadow = true
    layers.set(node.name, node)
  })
  const size = new Box3().setFromObject(scene).getSize(new Vector3())
  const object = new Group()
  object.add(scene)
  scene.position.set(-size.x / 2, -size.y / 2, 0)
  return { object, layers, size }
}
