import {
  DirectionalLight, HemisphereLight, MathUtils, Mesh, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene,
  ShadowMaterial, Spherical, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { loadSlab } from './slab'

/** How far each layer rises when the slab is fully apart, in mm. Roofs are paint on the buildings, so they rise with them. */
const LIFT: Record<string, number> = { Water: 24, Grass: 42, Forest: 42, Streets: 62, Buildings: 86, Tiled_roofs: 86, Flat_roofs: 86 }
const START = { turn: MathUtils.degToRad(28), tilt: MathUtils.degToRad(50) }
const UP = new Vector3(0, 0, 1)

export type Viewer = {
  /** 0 is one closed slab, 1 is every layer apart. */
  lift(amount: number): void
  turning: boolean
  onStop: () => void
  render(): void
  canvas: HTMLCanvasElement
}

export async function mountViewer(stage: HTMLElement, url: string): Promise<Viewer> {
  // First, because it is what fails without WebGL: no point in downloading the model then.
  const renderer = new WebGLRenderer({ antialias: true, alpha: true })
  const canvas = renderer.domElement
  const { object, layers } = await loadSlab(url).catch((error) => {
    renderer.dispose()
    throw error
  })

  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  const scene = new Scene()
  scene.add(object)
  const sky = new HemisphereLight('#ffffff', '#b9b2a4', 1.25)
  sky.position.copy(UP)
  const sun = new DirectionalLight('#ffffff', 2.15)
  sun.position.set(-260, -190, 330)
  sun.castShadow = true
  // Phones redraw the shadow while the layers lift, so it has to be cheaper there.
  const shadow = matchMedia('(pointer: coarse)').matches ? 2048 : 4096
  sun.shadow.mapSize.set(shadow, shadow)
  sun.shadow.normalBias = 0.15
  sun.shadow.bias = -0.0005
  Object.assign(sun.shadow.camera, { left: -170, right: 170, top: 170, bottom: -170, near: 50, far: 900 })
  const table = new Mesh(new PlaneGeometry(1200, 1200), new ShadowMaterial({ opacity: 0.32 }))
  table.position.z = -0.1
  table.receiveShadow = true
  scene.add(sky, sun, table)

  const camera = new PerspectiveCamera(24, 1, 50, 4000)
  camera.up.copy(UP)
  const controls = new OrbitControls(camera, canvas)
  controls.enableZoom = false
  controls.enablePan = false
  controls.minPolarAngle = MathUtils.degToRad(12)
  controls.maxPolarAngle = MathUtils.degToRad(80)
  controls.autoRotateSpeed = 0.7
  controls.target.set(0, 0, 10)
  // Sideways drags turn the slab. Vertical swipes stay with the page.
  canvas.style.touchAction = 'pan-y'

  const orbit = new Spherical()
  const offset = new Vector3()
  function place(turn: number, tilt: number, distance = orbit.radius) {
    // three measures spherical angles from +y; this scene has z up.
    orbit.set(distance, MathUtils.clamp(tilt, controls.minPolarAngle, controls.maxPolarAngle), turn)
    offset.setFromSpherical(orbit)
    camera.position.set(offset.x, -offset.z, offset.y).add(controls.target)
    controls.update()
  }

  function render() {
    renderer.render(scene, camera)
  }

  let frame = 0
  let visible = false
  let last = 0
  const draw = () => {
    if (visible) frame ||= requestAnimationFrame(tick)
  }
  function tick(now: number) {
    frame = 0
    if (controls.autoRotate) {
      controls.update(last ? Math.min((now - last) / 1000, 0.1) : 0)
      last = now
    }
    render()
    if (controls.autoRotate) draw()
    else last = 0
  }

  let placed = false
  function resize() {
    const { clientWidth, clientHeight } = stage
    if (!clientWidth || !clientHeight) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(clientWidth, clientHeight)
    camera.aspect = clientWidth / clientHeight
    camera.updateProjectionMatrix()
    // The diagonal of the slab stays inside the frame at every turn.
    const half = Math.tan(MathUtils.degToRad(camera.fov / 2))
    const distance = 60 + Math.max(148 / (half * camera.aspect), 112 / half)
    place(placed ? controls.getAzimuthalAngle() : START.turn, placed ? controls.getPolarAngle() : START.tilt, distance)
    placed = true
    render()
  }

  renderer.shadowMap.needsUpdate = true
  resize()

  const viewer: Viewer = {
    canvas,
    render,
    onStop() {},
    get turning() {
      return controls.autoRotate
    },
    set turning(on) {
      controls.autoRotate = on
      last = 0
      draw()
    },
    lift(amount) {
      for (const [name, height] of Object.entries(LIFT)) {
        const layer = layers.get(name)
        if (layer) layer.position.z = height * amount
      }
      controls.target.z = 10 + 32 * amount
      place(controls.getAzimuthalAngle(), controls.getPolarAngle())
      renderer.shadowMap.needsUpdate = true
      draw()
    },
  }

  const stop = () => {
    if (!controls.autoRotate) return
    viewer.turning = false
    viewer.onStop()
  }
  controls.addEventListener('change', draw)
  controls.addEventListener('start', stop)
  canvas.addEventListener('keydown', (event) => {
    const step = MathUtils.degToRad(8)
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0] }
    const move = moves[event.key]
    if (!move || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    stop()
    place(controls.getAzimuthalAngle() + move[0], controls.getPolarAngle() + move[1])
    draw()
  })
  // The still picture stands in while the graphics context is gone.
  canvas.addEventListener('webglcontextlost', () => stage.classList.remove('is-live'))
  canvas.addEventListener('webglcontextrestored', () => {
    stage.classList.add('is-live')
    renderer.shadowMap.needsUpdate = true
    draw()
  })
  new ResizeObserver(resize).observe(stage)
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    last = 0
    draw()
  }).observe(stage)
  return viewer
}
