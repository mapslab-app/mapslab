<script lang="ts">
  import type { Result } from '../core/pipeline'
  import type { Dialect } from '../core/types'
  import LabelPanel from './LabelPanel.svelte'
  import LayerPanel from './LayerPanel.svelte'
  import MapPicker from './MapPicker.svelte'
  import Preview from './Preview.svelte'
  import PrinterPanel from './PrinterPanel.svelte'
  import { fileInfo } from './saved'
  import { app, currentSettings, plan, saveToUrl } from './state.svelte'
  import { build, export3mf } from './worker'

  let picker: MapPicker
  let query = $state('')
  let message = $state('')
  let view = $state<'map' | 'model'>('map')
  let busy = $state<'' | 'build' | 'export'>('')
  let model = $state.raw<{ result: Result; settings: string; origin: [number, number] }>()

  // PrusaSlicer reads part colors from a different place than Bambu Studio and Orca, so one file cannot serve both.
  const usual = $derived<Dialect>(plan.printer.vendor === 'Prusa' ? 'prusa' : 'bambu')
  const SLICERS: Record<Dialect, string> = { bambu: 'Bambu Studio or Orca', prusa: 'PrusaSlicer' }
  const other = $derived<Dialect>(usual === 'prusa' ? 'bambu' : 'prusa')

  $effect(() => {
    JSON.stringify(app)
    const timer = setTimeout(saveToUrl, 300)
    return () => clearTimeout(timer)
  })

  const stale = $derived(model !== undefined && model.settings !== JSON.stringify(currentSettings()))
  const tooTall = $derived(model !== undefined && model.result.height > plan.printer.height)

  /** Even slider steps feel right when each one changes the width by the same percentage. */
  const [NEAREST, WIDEST] = [300, 100_000]
  const toSlider = (ground: number) => Math.log(ground / NEAREST) / Math.log(WIDEST / NEAREST)
  function fromSlider(t: number) {
    const ground = NEAREST * (WIDEST / NEAREST) ** t
    const step = ground < 10_000 ? 100 : 500
    return Math.round(ground / step) * step
  }

  async function search(event: SubmitEvent) {
    event.preventDefault()
    if (!query.trim()) return
    message = ''
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`
      const response = await fetch(url)
      if (!response.ok) throw new Error(`status ${response.status}`)
      const [hit] = await response.json()
      if (!hit) {
        message = `Nothing found for "${query}".`
        return
      }
      view = 'map'
      const at: [number, number] = [Number(hit.lon), Number(hit.lat)]
      app.place = { name: hit.name || query, at }
      picker.show(at)
    } catch (error) {
      message = `Search failed: ${(error as Error).message}`
    }
  }

  /** Names the spot under the frame, for the label. The model is still useful without it. */
  async function nameThePlace() {
    const at: [number, number] = [...app.center]
    const level = plan.nameLevel
    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=${level}&lat=${at[1].toFixed(4)}&lon=${at[0].toFixed(4)}`,
        { signal: AbortSignal.timeout(5000) },
      )
      const { name } = await response.json()
      if (name) app.place = { name, at, level }
    } catch {
      message = 'Could not look up the place name. Type one under Label if you want it on the model.'
    }
  }

  async function run() {
    busy = 'build'
    message = ''
    if (app.label.on && !app.label.title.trim() && !plan.placeName) await nameThePlace()
    const settings = currentSettings()
    const origin = plan.origin
    try {
      const result = await build(settings)
      model = { result, settings: JSON.stringify(settings), origin }
      view = 'model'
      if (result.coverFailed) message = 'The satellite land cover could not be loaded, so unmapped land stays plain.'
    } catch (error) {
      message = `Could not build the model: ${(error as Error).message}`
    } finally {
      busy = ''
    }
  }

  async function download(dialect: Dialect) {
    if (!model) return
    busy = 'export'
    message = ''
    try {
      const info = fileInfo(app, plan.placeName)
      const file = await export3mf({ ...info, attribution: model.result.attribution }, dialect, model.origin)
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([file], { type: 'model/3mf' }))
      link.download = `${info.title.replace(/[^\p{L}\p{N}]+/gu, '-')}-${plan.size[0]}mm.3mf`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    } catch (error) {
      message = `Export failed: ${(error as Error).message}`
    } finally {
      busy = ''
    }
  }
</script>

<aside>
  <header>
    <h1>mapslab</h1>
    <p>Pick a piece of the world. Print it. <a href="./start/">What is mapslab?</a></p>
  </header>
  <form onsubmit={search}>
    <input type="search" placeholder="Find a place" aria-label="Find a place" bind:value={query} />
    <button>Go</button>
  </form>

  <section>
    <h2>Area</h2>
    <label class="slider">
      <span>Ground width <output>{(app.ground / 1000).toFixed(1)} km</output></span>
      <input type="range" min="0" max="1" step="0.005" value={toSlider(app.ground)}
        oninput={(e) => (app.ground = fromSlider(e.currentTarget.valueAsNumber))} />
    </label>
    <label class="slider">
      <span>Rotation <output>{app.rotation}°</output></span>
      <input type="range" min="-45" max="45" bind:value={app.rotation} />
    </label>
    <p class="note">Scale 1:{plan.scale.toLocaleString('en')}. Drag the frame on the map to move it.</p>
    {#if !plan.hasBuildings}<p class="note">The map has no buildings at this range, only landscape and main roads.</p>{/if}
    <button class="quiet" onclick={() => { view = 'map'; picker.centerHere() }}>Bring frame to map center</button>
  </section>

  <PrinterPanel />
  <LayerPanel />
  <LabelPanel />

  <section>
    <h2>Privacy</h2>
    <p class="note">
      Models are built on your device. Place names are looked up at OpenStreetMap's Nominatim, map tiles come from
      OpenFreeMap and terrain from Mapterhorn. These services see your IP address and the area you look at.
    </p>
    <p class="note">The page address and, with the label on, the 3MF contain the location.</p>
  </section>

  <footer>
    {#if message}<p class="warn" role="alert">{message}</p>{/if}
    {#if model && !stale}
      {const tools = $derived(model.result.tools)}
      <p class="note">
        {model.result.height.toFixed(1)} mm tall{#if model.result.swaps}, up to {model.result.swaps} filament changes{/if}.
      </p>
      <ol class="slots" aria-label="Filament slots">
        {#each tools as tool (tool.id)}
          <li><i style:background={tool.color}></i>{tool.id}. {model.result.parts.filter((p) => p.toolId === tool.id).map((p) => p.name).join(', ')}</li>
        {/each}
      </ol>
      {#if tools.length > 4}<p class="note">Too many filaments? Layers with the same color share one.</p>{/if}
      {#if model.result.missing}<p class="warn">The label font lacks: {model.result.missing}. Type the name in Latin letters.</p>{/if}
      {#if tooTall}<p class="warn">Taller than this printer allows ({plan.printer.height} mm).</p>{/if}
      <button class="main" disabled={!!busy} onclick={() => download(usual)}>{busy === 'export' ? 'Writing file…' : 'Download 3MF'}</button>
      <button class="link" disabled={!!busy} onclick={() => download(other)}>Using {SLICERS[other]}? Download this version</button>
    {:else}
      <button class="main" disabled={!!busy} onclick={run}>
        {busy === 'build' ? 'Building model…' : stale ? 'Rebuild model' : 'Build model'}
      </button>
    {/if}
  </footer>
</aside>

<main>
  <div class={['pane', { hidden: view !== 'map' }]}><MapPicker bind:this={picker} /></div>
  {#if model}
    <div class={['pane', { hidden: view !== 'model' }]}>
      <Preview parts={model.result.parts} tools={model.result.tools} printer={plan.printer} fit={plan.fit} origin={model.origin} />
      <p class="credits">
        <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> ·
        <a href="https://openmaptiles.org">© OpenMapTiles</a> ·
        <a href="https://openfreemap.org">OpenFreeMap</a> ·
        Terrain: <a href="https://mapterhorn.com/attribution">Mapterhorn and its sources</a> ·
        {#if model.result.attribution.some((a) => a.includes('WorldCover'))}
          <a href="./landcover/LICENSE.txt">© ESA WorldCover project 2021, contains modified Copernicus Sentinel data</a> ·
        {/if}
        <a href="./THIRD_PARTY_NOTICES.txt">Software licenses</a>
      </p>
    </div>
  {/if}
  <nav>
    <button class={{ active: view === 'map' }} onclick={() => (view = 'map')}>Map</button>
    <button class={{ active: view === 'model' }} disabled={!model} onclick={() => (view = 'model')}>Model</button>
  </nav>
</main>
