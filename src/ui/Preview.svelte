<script lang="ts">
  import { onMount } from 'svelte'
  import * as THREE from 'three'
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
  import type { Part, Tool } from '../core/types'

  type Props = { parts: Part[]; tools: Tool[]; size: [number, number] }
  let { parts, tools, size }: Props = $props()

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
  let draw = () => {}
  let look = (_width: number, _depth: number) => {}

  function empty(group: THREE.Group) {
    group.traverse((node) => {
      if (node instanceof THREE.Mesh || node instanceof THREE.LineLoop) {
        node.geometry.dispose()
        node.material.dispose()
      }
    })
    group.clear()
  }

  $effect(() => {
    empty(model)
    for (const { mesh, toolId } of parts) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3))
      geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
      const color = tools.find((t) => t.id === toolId)?.color ?? '#cccccc'
      model.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true })))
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
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    container.append(renderer.domElement)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.maxPolarAngle = Math.PI / 2
    let queued = 0
    draw = () => {
      queued ||= requestAnimationFrame(() => {
        queued = 0
        renderer.render(scene, camera)
      })
    }
    controls.addEventListener('change', draw)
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

<div class="view" bind:this={container}></div>

<style>
  .view { position: absolute; inset: 0; }
</style>
