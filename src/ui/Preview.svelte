<script lang="ts">
  import { onMount } from 'svelte'
  import * as THREE from 'three'
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
  import type { Fit, Printer, Rect } from '../core/bed'
  import type { Part, Tool } from '../core/types'

  type Props = { parts: Part[]; tools: Tool[]; printer: Printer; fit: Fit; origin: [number, number] }
  let { parts, tools, printer, fit, origin }: Props = $props()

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

  $effect(() => {
    model.position.set(origin[0], origin[1], 0)
    empty(bed)
    const [w, h] = printer.bed
    const flat = ([l, f, r, b]: Rect, color: string, z: number) => {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(r - l, b - f), new THREE.MeshBasicMaterial({ color }))
      plane.position.set((l + r) / 2, (f + b) / 2, z)
      bed.add(plane)
    }
    flat([0, 0, w, h], '#3a4048', -0.6)
    for (const [l, f, r, b] of printer.keepOut ?? []) flat([l, f, Math.min(r, w), Math.min(b, h)], '#b3372a', -0.4)
    if (fit.tower) flat(fit.tower, '#c9a227', -0.4)
    draw()
  })

  onMount(() => {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    container.append(renderer.domElement)
    const controls = new OrbitControls(camera, renderer.domElement)
    const [w, h] = printer.bed
    controls.maxPolarAngle = Math.PI / 2
    controls.target.set(w / 2, h / 2, 5)
    camera.position.set(w / 2 + w * 0.35, -h * 1.05, w * 1.15)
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
    controls.update()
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
