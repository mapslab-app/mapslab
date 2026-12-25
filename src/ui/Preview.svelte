<script lang="ts">
  import { onMount } from 'svelte'
  import * as THREE from 'three'
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
  import { surfaces, type Part } from '../core/types'

  type Props = { parts: Part[]; size: [number, number] }
  let { parts, size }: Props = $props()

  let container: HTMLDivElement
  const scene = new THREE.Scene()
  const model = new THREE.Group()
  const bed = new THREE.Group()
  scene.add(model, bed)
  scene.add(new THREE.HemisphereLight('#ffffff', '#8a8f98', 1.6))
  const sun = new THREE.DirectionalLight('#ffffff', 2.2)
  sun.position.set(-1, -0.7, 1.4)
  scene.add(sun)
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000)
  camera.up.set(0, 0, 1)
  let failed = $state(false)
  let lost = $state(false)
  let draw = () => {}
  let look = (_width: number, _depth: number) => {}

  function empty(group: THREE.Group) {
    group.traverse((node) => {
      if (node instanceof THREE.Mesh || node instanceof THREE.LineLoop) {
        node.geometry.dispose()
        for (const material of [node.material].flat()) material.dispose()
      }
    })
    group.clear()
  }

  $effect(() => {
    empty(model)
    for (const part of parts) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(part.mesh.positions, 3))
      geometry.setIndex(new THREE.BufferAttribute(part.mesh.indices, 1))
      const materials = surfaces([part]).map(({ color, ranges }, i) => {
        for (const [from, to] of ranges) geometry.addGroup(from, to - from, i)
        return new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true })
      })
      model.add(new THREE.Mesh(geometry, materials))
    }
    draw()
  })

  /** A plate under the model, a little larger on every side. */
  $effect(() => {
    empty(bed)
    const [w, d] = size
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(w + 24, d + 24), new THREE.MeshBasicMaterial({ color: '#3a4048' }))
    plate.position.set(w / 2, d / 2, -0.6)
    bed.add(plate)
    look(w, d)
  })

  onMount(() => {
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      failed = true
      return
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    const canvas = renderer.domElement
    canvas.tabIndex = 0
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', '3D preview. Arrow keys turn it, plus and minus zoom.')
    container.append(canvas)
    const controls = new OrbitControls(camera, canvas)
    controls.maxPolarAngle = Math.PI / 2
    let queued = 0
    draw = () => {
      queued ||= requestAnimationFrame(() => {
        queued = 0
        renderer.render(scene, camera)
      })
    }
    controls.addEventListener('change', draw)
    // three sets the context up again but does not redraw.
    canvas.addEventListener('webglcontextlost', () => (lost = true))
    canvas.addEventListener('webglcontextrestored', () => {
      lost = false
      draw()
    })
    canvas.addEventListener('keydown', (event) => {
      // Turn, tilt, zoom.
      const moves: Record<string, [number, number, number]> = {
        ArrowLeft: [-0.12, 0, 1], ArrowRight: [0.12, 0, 1], ArrowUp: [0, -0.08, 1], ArrowDown: [0, 0.08, 1],
        '+': [0, 0, 0.9], '=': [0, 0, 0.9], '-': [0, 0, 1 / 0.9],
      }
      const move = moves[event.key]
      if (!move || event.ctrlKey || event.metaKey || event.altKey) return
      event.preventDefault()
      const offset = camera.position.clone().sub(controls.target)
      const turn = Math.atan2(offset.y, offset.x) + move[0]
      const tilt = Math.min(controls.maxPolarAngle, Math.max(0.05, Math.acos(offset.z / offset.length()) + move[1]))
      const distance = offset.length() * move[2]
      camera.position.set(Math.sin(tilt) * Math.cos(turn), Math.sin(tilt) * Math.sin(turn), Math.cos(tilt))
        .multiplyScalar(distance).add(controls.target)
      controls.update()
    })
    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = container
      if (!clientWidth || !clientHeight) return
      renderer.setSize(clientWidth, clientHeight)
      camera.aspect = clientWidth / clientHeight
      camera.updateProjectionMatrix()
      draw()
    })
    resize.observe(container)
    look = (w, d) => {
      const reach = 1.2 * Math.max(w, d)
      controls.minDistance = reach * 0.1
      controls.maxDistance = reach * 4
      camera.near = reach * 0.01
      camera.far = reach * 8
      camera.updateProjectionMatrix()
      controls.target.set(w / 2, d / 2, 5)
      camera.position.set(w / 2 + reach * 0.35, d / 2 - reach * 1.55, reach * 1.15)
      controls.update()
      draw()
    }
    look(...size)
    return () => {
      cancelAnimationFrame(queued)
      resize.disconnect()
      controls.dispose()
      empty(model)
      empty(bed)
      renderer.dispose()
    }
  })
</script>

<div class="view" bind:this={container}>
  {#if failed}<p>This browser cannot show the 3D preview. The download still works.</p>{/if}
  {#if lost}<p role="status">The 3D preview stopped because the graphics memory was needed elsewhere. The download still works.</p>{/if}
</div>

<style>
  .view { position: absolute; inset: 0; }
  p { position: absolute; inset: 0; margin: 0; padding: 5rem 1.5rem; text-align: center; }
</style>
