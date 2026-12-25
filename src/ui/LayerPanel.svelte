<script lang="ts">
  import { NAMES } from '../core/pipeline'
  import { ROLES } from '../core/types'
  import { app, plan } from './state.svelte'

  const roofsFit = $derived(app.ground <= plan.roofLimit)
</script>

<section>
  <h2>Layers</h2>
  <div class="choice" role="radiogroup" aria-label="Number of colors">
    <label><input type="radio" name="colors" value="multi" bind:group={app.colors} /> Several colors</label>
    <label><input type="radio" name="colors" value="single" bind:group={app.colors} /> One color</label>
  </div>
  <ul>
    {#each ROLES.filter((r) => (r === 'town' ? plan.showsTowns : (r !== 'roof' && r !== 'flat') || (app.colors === 'multi' && app.layers.building.on))) as role (role)}
      {const layer = $derived(app.layers[role])}
      <li>
        <label class="name">
          <input type="checkbox" bind:checked={layer.on} disabled={role === 'terrain'} />
          {NAMES[role]}
        </label>
        {#if app.colors === 'multi' || role === 'terrain'}
          <input type="color" aria-label="{NAMES[role]} color" bind:value={layer.color} />
        {/if}
      </li>
    {/each}
  </ul>
  <label>
    <input type="checkbox" bind:checked={app.fillBlanks} />
    Fill unmapped land from satellite data
  </label>
  <p class="note">Works in the Alps (5 to 17° E, 43 to 48° N) on maps wider than about 4 km.</p>
  <label class="slider">
    <span>Terrain height <small>{app.exaggeration}×</small></span>
    <input type="range" aria-valuetext="{app.exaggeration} times" min="0.5" max="5" step="0.5" bind:value={app.exaggeration} />
  </label>
  <label class="slider">
    <span>Building height <small>{app.buildingScale}×</small></span>
    <input type="range" aria-valuetext="{app.buildingScale} times" min="0.5" max="3" step="0.25" bind:value={app.buildingScale} />
  </label>
  <label><input type="checkbox" bind:checked={app.detail} /> Detailed buildings and bridges</label>
  {#if app.detail && plan.detailRange < app.ground}
    <p class="note">Detailed buildings work up to {(plan.detailRange / 1000).toFixed(1)} km ground width. Bridges work at any size.</p>
  {:else if app.detail}
    <p class="note">Surveyed roofs in Switzerland and the Netherlands. Elsewhere, whatever volunteers have mapped.</p>
  {/if}
  {#if app.layers.building.on}
    <label>
      <input type="checkbox" disabled={!roofsFit} bind:checked={() => app.roofs && roofsFit, (on) => (app.roofs = on)} />
      Pitched roofs on small houses
    </label>
    {#if roofsFit}
      <p class="note">The map does not say what roofs look like, so their shape is a guess from the outline.</p>
    {:else}
      <p class="note">Roofs are too small to see at this size. They work up to {(Math.floor(plan.roofLimit / 100) / 10).toFixed(1)} km ground width.</p>
    {/if}
  {/if}
</section>
