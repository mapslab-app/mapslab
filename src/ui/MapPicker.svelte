<script lang="ts">
  import type { GeoJSONSource, MapMouseEvent, MapTouchEvent } from 'maplibre-gl'
  import { Map, NavigationControl, setWorkerUrl } from 'maplibre-gl'
  import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
  import 'maplibre-gl/dist/maplibre-gl.css'
  import { onMount } from 'svelte'
  import { corners, fromMercator, onMap, toMercator } from '../core/project'
  import { app, plan } from './state.svelte'

  setWorkerUrl(mapWorkerUrl)

  let container: HTMLDivElement
  let map: Map | undefined
  let ready = $state(false)
  let failed = $state(false)

  const shape = $derived.by((): GeoJSON.Feature => {
    const ring = corners(plan.frame)
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } }
  })

  $effect(() => {
    if (ready) (map!.getSource('frame') as GeoJSONSource).setData(shape)
  })

  export function show(center: [number, number]) {
    app.center = center
    map?.jumpTo({ center, zoom: zoomFor(center[1]) })
  }

  export function centerHere() {
    const { lng, lat } = map!.getCenter()
    app.center = onMap([lng, lat])
  }

  /** Zoom at which the frame fills about two thirds of the view. */
  function zoomFor(lat: number) {
    const pixels = Math.min(container.clientWidth, container.clientHeight) * 0.65
    return Math.log2((40075016 * Math.cos((lat * Math.PI) / 180) * pixels) / (512 * app.ground * Math.max(1, plan.size[1] / plan.size[0])))
  }

  onMount(() => {
    map = new Map({
      container,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: app.center,
      zoom: zoomFor(app.center[1]),
      // Folds up by itself on small screens.
      attributionControl: {},
    })
    map.addControl(new NavigationControl(), 'top-right')
    map.on('error', ({ error }) => {
      console.warn(error)
      if (!ready) failed = true
    })
    map.on('load', () => {
      failed = false
      map!.addSource('frame', { type: 'geojson', data: shape })
      map!.addLayer({ id: 'frame-fill', type: 'fill', source: 'frame', paint: { 'fill-color': '#e4572e', 'fill-opacity': 0.14 } })
      map!.addLayer({ id: 'frame-line', type: 'line', source: 'frame', paint: { 'line-color': '#e4572e', 'line-width': 3 } })
      ready = true
    })
    map.on('mouseenter', 'frame-fill', () => (map!.getCanvas().style.cursor = 'move'))
    map.on('mouseleave', 'frame-fill', () => (map!.getCanvas().style.cursor = ''))
    map.on('mousedown', 'frame-fill', (e) => drag(e, 'mousemove'))
    map.on('touchstart', 'frame-fill', (e) => {
      if (e.points.length === 1) drag(e, 'touchmove')
    })
    return () => map!.remove()
  })

  function drag(start: MapMouseEvent | MapTouchEvent, move: 'mousemove' | 'touchmove') {
    start.preventDefault()
    const from = toMercator([start.lngLat.lng, start.lngLat.lat])
    const origin = toMercator(app.center)
    const onMove = (e: MapMouseEvent | MapTouchEvent) => {
      // A second finger means zooming the map.
      if ('points' in e && e.points.length > 1) return stop()
      const to = toMercator([e.lngLat.lng, e.lngLat.lat])
      app.center = onMap(fromMercator([origin[0] + to[0] - from[0], origin[1] + to[1] - from[1]]))
    }
    map!.on(move, onMove)
    // The pointer may be released outside the map.
    const ended = new AbortController()
    function stop() {
      map!.off(move, onMove)
      ended.abort()
    }
    for (const end of ['mouseup', 'touchend', 'touchcancel', 'blur']) window.addEventListener(end, stop, { signal: ended.signal })
  }
</script>

<div class="map" bind:this={container}></div>
{#if failed}<p role="alert">The map did not load completely. Check your connection and reload the page.</p>{/if}

<style>
  .map { position: absolute; inset: 0; }
  p { position: absolute; inset: 64px 12px auto; margin: 0 auto; max-width: 30em; padding: 10px 14px; background: var(--field); border-radius: 5px; }
</style>
