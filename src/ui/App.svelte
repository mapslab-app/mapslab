<script lang="ts">
  import { placeOnBed } from '../core/bed'
  import type { Result } from '../core/pipeline'
  import { onMap } from '../core/project'
  import type { Dialect } from '../core/types'
  import LabelPanel from './LabelPanel.svelte'
  import LayerPanel from './LayerPanel.svelte'
  import MapPicker from './MapPicker.svelte'
  import Preview from './Preview.svelte'
  import SizePanel from './SizePanel.svelte'
  import { createNominatim } from './nominatim'
  import { fileInfo } from './saved'
  import { app, currentSettings, openLink, plan, saveToUrl } from './state.svelte'
  import { build, export3mf } from './worker'

  const geocoder = createNominatim({ base: import.meta.env.VITE_NOMINATIM_URL })

  let picker: MapPicker
  let searchField: HTMLInputElement
  let query = $state('')
  let searching = $state(false)
  let message = $state('')
  let view = $state<'map' | 'model'>('map')
  let busy = $state<'' | 'build' | Dialect>('')
  let model = $state.raw<{ result: Result; settings: string; size: [number, number] }>()

  // PrusaSlicer reads part colors from a different place than Bambu Studio and Orca, so one file cannot serve both.
  const SLICERS: [Dialect, string][] = [['bambu', 'Bambu or Orca'], ['prusa', 'PrusaSlicer']]

  let started = false
  $effect(() => {
    JSON.stringify(app)
    // A plain address stays plain until something changes.
    if (!started) {
      started = true
      return
    }
    const timer = setTimeout(saveToUrl, 300)
    return () => clearTimeout(timer)
  })

  // Whoever moves, turns or resizes the frame wants to see it.
  $effect(() => {
    if (plan.frame) view = 'map'
  })

  const stale = $derived(model !== undefined && model.settings !== JSON.stringify(currentSettings()))

  /** Even slider steps feel right when each one changes the width by the same percentage. */
  const [NEAREST, WIDEST] = [300, 100_000]
  const toSlider = (ground: number) => Math.log(ground / NEAREST) / Math.log(WIDEST / NEAREST)
  function fromSlider(t: number) {
    const ground = NEAREST * (WIDEST / NEAREST) ** t
    const step = ground < 2000 ? 10 : ground < 10_000 ? 100 : 500
    return Math.round(ground / step) * step
  }

  const groundText = $derived(`${(app.ground / 1000).toFixed(app.ground % 100 ? 2 : 1)} km`)

  async function search(event: SubmitEvent) {
    event.preventDefault()
    if (!query.trim() || searching) return
    message = ''
    searching = true
    // Closes the keyboard on phones, which would cover the result.
    searchField.blur()
    try {
      const hit = await geocoder.search(query)
      if (!hit) {
        message = `Nothing found for "${query}".`
        return
      }
      view = 'map'
      const at = onMap(hit.at)
      app.place = { name: hit.name || query, at }
      picker.show(at)
    } catch (error) {
      message = `Search failed: ${(error as Error).message}`
    } finally {
      searching = false
    }
  }

  /** Names the spot under the frame, for the label. The model is still useful without it. */
  async function nameThePlace() {
    const at: [number, number] = [...app.center]
    const level = plan.nameLevel
    try {
      const name = await geocoder.reverse(at, level)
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
    const size = plan.size
    try {
      const result = await build(settings)
      model = { result, settings: JSON.stringify(settings), size }
      // Whoever changed something in the meantime stays where they are.
      if (!stale) view = 'model'
      if (result.detailFailed) message = 'The detailed buildings could not be loaded, so plain blocks stand in.'
      if (result.coverFailed) message = 'The satellite land cover could not be loaded, so unmapped land stays plain.'
    } catch (error) {
      message = `Could not build the model: ${(error as Error).message}`
    } finally {
      busy = ''
    }
  }

  async function download(dialect: Dialect) {
    if (!model) return
    busy = dialect
    message = ''
    try {
      const info = fileInfo(app, plan.placeName)
      const file = await export3mf({ ...info, attribution: model.result.attribution }, dialect, placeOnBed(dialect, model.size))
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([file], { type: 'model/3mf' }))
      link.download = `${info.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'mapslab'}-${model.size.join('x')}mm.3mf`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    } catch (error) {
      // The builder may have lost the model, so offer to build it again.
      model = undefined
      view = 'map'
      message = `Export failed: ${(error as Error).message}`
    } finally {
      busy = ''
    }
  }

  const DETAIL_CREDITS: Record<string, { text: string; url: string }> = {
    swissBUILDINGS3D: { text: '©swisstopo', url: 'https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0-beta' },
    '3DBAG': { text: '© 3DBAG by tudelft3d and 3DGI (CC BY 4.0)', url: 'https://docs.3dbag.nl/en/copyright/' },
    Overture: { text: 'Overture Maps Foundation', url: 'https://docs.overturemaps.org/attribution/' },
  }
</script>

<svelte:window onhashchange={() => {
  openLink()
  picker.show(app.center)
}} />

<aside>
  <header>
    <h1>mapslab</h1>
    <p>Pick a piece of the world. Print it. <a href="./start/">What is mapslab?</a></p>
  </header>
  <form onsubmit={search}>
    <input type="search" enterkeyhint="search" placeholder="Find a place" aria-label="Find a place" bind:value={query} bind:this={searchField} />
    <button disabled={searching}>{searching ? '…' : 'Go'}</button>
  </form>

  <section>
    <h2>Area</h2>
    <label class="slider">
      <span>Ground width <small>{groundText}</small></span>
      <input type="range" min="0" max="1" step="0.005" aria-valuetext={groundText} value={toSlider(app.ground)}
        oninput={(e) => (app.ground = fromSlider(e.currentTarget.valueAsNumber))} />
    </label>
    <label class="slider">
      <span>Rotation <small>{app.rotation}°</small></span>
      <input type="range" min="-45" max="45" bind:value={app.rotation} />
    </label>
    <p class="note">Scale 1:{plan.scale.toLocaleString('en')}. Drag the frame on the map to move it.</p>
    {#if !plan.hasBuildings}<p class="note">The map has no buildings at this range, only landscape and main roads.</p>{/if}
    <button class="quiet" onclick={() => { view = 'map'; picker.centerHere() }}>Bring frame to map center</button>
  </section>

  <SizePanel />
  <LayerPanel />
  <LabelPanel />

  <section class="small-print">
    <p>
      Map data: <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>,
      <a href="https://openmaptiles.org">© OpenMapTiles</a>, <a href="https://openfreemap.org">OpenFreeMap</a>.
      Terrain: <a href="https://mapterhorn.com/attribution">© Mapterhorn and its sources</a>.
      Building shapes, simplified: <a href="https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0-beta">©swisstopo</a>,
      <a href="https://docs.3dbag.nl/en/copyright/">© 3DBAG by tudelft3d and 3DGI</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>),
      <a href="https://docs.overturemaps.org/attribution/">© OpenStreetMap contributors, Overture Maps Foundation and its sources</a> (ODbL).
      Land cover in the Alps: <a href="./landcover/LICENSE.txt">© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium</a>
      (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>).
      <a href="./THIRD_PARTY_NOTICES.txt">Software licenses</a>.
    </p>
    <p>
      Privacy: models are built on your device. OpenFreeMap, Mapterhorn, OpenStreetMap's place search and, for
      detailed buildings, swisstopo, 3DBAG and/or Overture Maps (Amazon) see your IP
      address and the area you look at. In the Alps, wide maps also load land cover from this site, which shows its host
      the region. The page address and, with the label on, the 3MF contain the location.
      Recent place searches are kept in your browser.
    </p>
  </section>

  <footer>
    {#if message}<p class="warn" role="alert">{message}</p>{/if}
    {#if model && !stale}
      {const tools = $derived(model.result.tools)}
      <details open={innerWidth > 760}>
        <summary>{model.result.height.toFixed(1)} mm tall, {tools.length} filament{tools.length > 1 ? 's' : ''}{#if model.result.swaps}, up to {model.result.swaps} changes{/if}</summary>
        <ol class="slots" aria-label="Filament slots">
          {#each tools as tool (tool.id)}
            <li><i style:background={tool.color}></i>{tool.id}. {model.result.parts.filter((p) => p.toolId === tool.id).map((p) => p.name).join(', ')}</li>
          {/each}
        </ol>
        {#if tools.length > 4}<p class="note">Too many filaments? Layers with the same color share one.</p>{/if}
      </details>
      {#if model.result.detail}<p class="note">Building shapes: {model.result.detail}</p>{/if}
      {#if model.result.missing}<p class="warn">The label font lacks: {model.result.missing}. Type the name in Latin letters.</p>{/if}
      <div class="downloads">
        <span>Download 3MF for</span>
        {#each SLICERS as [dialect, name] (dialect)}
          <button class="main" aria-label="Download for {name}" disabled={!!busy} onclick={() => download(dialect)}>{busy === dialect ? 'Writing…' : name}</button>
        {/each}
      </div>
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
      <Preview parts={model.result.parts} tools={model.result.tools} size={model.size} />
      <p class="credits">
        <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> ·
        <a href="https://openmaptiles.org">© OpenMapTiles</a> ·
        <a href="https://openfreemap.org">OpenFreeMap</a> ·
        <a href="https://mapterhorn.com/attribution">© Mapterhorn</a>{#if model.result.detail} ·
          <a href={DETAIL_CREDITS[model.result.detail].url}>{DETAIL_CREDITS[model.result.detail].text}</a>{/if}{#if model.result.attribution.some((a) => a.includes('ESA WorldCover'))} ·
        <a href="./landcover/LICENSE.txt">© ESA WorldCover (CC BY 4.0)</a>{/if}
      </p>
    </div>
  {/if}
  <nav aria-label="View">
    <button aria-pressed={view === 'map'} class={{ active: view === 'map' }} onclick={() => (view = 'map')}>Map</button>
    <button aria-pressed={view === 'model'} class={{ active: view === 'model' }} disabled={!model} onclick={() => (view = 'model')}>Model</button>
  </nav>
</main>
