/** Photographs a slab: many exposures, each lit from one point of the sun or sky, averaged. */
import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { loadSlab } from '../../site/src/slab'
import type { Shot } from './shots'

function radicalInverse(i: number, base: number) {
  let value = 0
  for (let f = 1 / base; i > 0; i = Math.floor(i / base), f /= base) value += f * (i % base)
  return value
}

const target = (w: number, h: number, type: THREE.TextureDataType) =>
  new THREE.WebGLRenderTarget(w, h, { type, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })

const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending) =>
  new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms, blending, transparent: true, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 uvw; void main() { uvw = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `varying vec2 uvw; ${fragmentShader}`,
  }))

async function render(url: string, shot: Shot): Promise<string> {
  const [width, height] = shot.pixels
  const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, premultipliedAlpha: true, alpha: true })
  renderer.setPixelRatio(1)
  renderer.setSize(width, height)
  renderer.setClearColor(0, 0)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  document.body.append(renderer.domElement)

  const { object, size, layers } = await loadSlab(url)
  for (const [name, dz] of Object.entries(shot.lift ?? {})) layers.get(name)!.position.z += dz
  const materials = [...layers.values()].map((m) => (m as THREE.Mesh).material as THREE.Material)
  const scene = new THREE.Scene()
  scene.add(object)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshLambertMaterial({ color: '#fff', transparent: true, blending: THREE.NoBlending }))
  floor.position.z = shot.floating ? -400 : -0.05
  floor.receiveShadow = true
  scene.add(floor)

  const camera = new THREE.PerspectiveCamera(shot.fov ?? 24, width / height, 50, 6000)
  camera.up.set(0, 0, 1)
  const [az, el] = shot.view.map(THREE.MathUtils.degToRad)
  const look = new THREE.Vector3(...(shot.look ?? [0, 0, size.z / 3]))
  camera.position.set(Math.sin(az) * Math.cos(el), -Math.cos(az) * Math.cos(el), Math.sin(el)).multiplyScalar(shot.distance).add(look)
  camera.lookAt(look)

  const light = new THREE.DirectionalLight('#fff', 1)
  light.castShadow = true
  light.shadow.mapSize.set(4096, 4096)
  light.shadow.bias = -0.0004
  light.shadow.normalBias = 0.12
  const reach = 175
  Object.assign(light.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 100, far: 1500 })
  scene.add(light)

  const one = target(width, height, THREE.HalfFloatType)
  const model = target(width, height, THREE.FloatType)
  const ground = target(width, height, THREE.FloatType)
  const add = pass('uniform sampler2D map; void main() { gl_FragColor = texture2D(map, uvw); }', { map: { value: one.texture } }, THREE.CustomBlending)
  Object.assign(add.material, { blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor })
  renderer.autoClear = false
  for (const t of [model, ground]) {
    renderer.setRenderTarget(t)
    renderer.clear()
  }

  const SUN = 90
  const SKY = 230
  const [sunAz, sunEl] = (shot.sun ?? [-50, 42]).map(THREE.MathUtils.degToRad)
  const sunward = new THREE.Vector3(Math.sin(sunAz) * Math.cos(sunEl), -Math.cos(sunAz) * Math.cos(sunEl), Math.sin(sunEl))
  let floorLight = 0
  for (let i = 0; i < SUN + SKY; i++) {
    const [u, v] = [radicalInverse(i + 1, 2), radicalInverse(i + 1, 3)]
    const direction = new THREE.Vector3()
    if (i < SUN) {
      // A sun a few degrees wide, for soft shadow edges.
      const r = 0.07 * Math.sqrt(u)
      direction.copy(sunward).add(new THREE.Vector3(r * Math.cos(6.2832 * v), r * Math.sin(6.2832 * v), r * Math.sin(6.2832 * v) * 0.5)).normalize()
      light.intensity = (0.56 * Math.PI) / Math.sin(sunEl) / SUN
    } else {
      const z = 0.03 + 0.97 * u
      const r = Math.sqrt(1 - z * z)
      direction.set(r * Math.cos(6.2832 * v), r * Math.sin(6.2832 * v), z)
      light.intensity = (0.33 * 2 * Math.PI) / SKY
    }
    floorLight += (light.intensity * direction.z) / Math.PI
    light.position.copy(direction).multiplyScalar(600)
    camera.setViewOffset(width, height, radicalInverse(i + 1, 5) - 0.5, radicalInverse(i + 1, 7) - 0.5, width, height)

    for (const part of ['model', 'ground'] as const) {
      floor.visible = part === 'ground'
      for (const m of materials) m.colorWrite = part === 'model'
      renderer.shadowMap.autoUpdate = false
      renderer.shadowMap.needsUpdate = part === 'model'
      renderer.setRenderTarget(one)
      renderer.clear()
      renderer.render(scene, camera)
      renderer.setRenderTarget(part === 'model' ? model : ground)
      add.render(renderer)
    }
    if (i % 20 === 0) await new Promise((done) => setTimeout(done))
  }

  const finish = pass(`
    uniform sampler2D model; uniform sampler2D ground; uniform float n; uniform float lit; uniform float shadow;
    vec3 encode(vec3 c) { return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, 12.92 * c, step(c, vec3(0.0031308))); }
    void main() {
      vec4 m = texture2D(model, uvw);
      vec4 g = texture2D(ground, uvw);
      float a = m.a / n;
      vec3 color = a > 0.0 ? encode(clamp(m.rgb / a, 0.0, 1.0)) : vec3(0.0);
      float open = clamp(g.r / lit / max(1.0 - a, 0.001), 0.0, 1.0);
      float dark = (1.0 - a) * (1.0 - pow(open, 1.0 / 2.2)) * shadow;
      gl_FragColor = vec4(color * a, a + dark);
    }`, {
    model: { value: model.texture }, ground: { value: ground.texture },
    n: { value: SUN + SKY }, lit: { value: floorLight }, shadow: { value: shot.floating ? 0 : 1 },
  }, THREE.NoBlending)
  renderer.setRenderTarget(null)
  renderer.clear()
  finish.render(renderer)
  const png = renderer.domElement.toDataURL('image/png')
  renderer.dispose()
  renderer.forceContextLoss()
  renderer.domElement.remove()
  return png
}

Object.assign(window, { renderSlab: render })
