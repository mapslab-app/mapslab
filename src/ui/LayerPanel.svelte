<script lang="ts">
  import { NAMES } from '../core/pipeline'
  import { ROLES } from '../core/types'
  import { app, plan, NOZZLES } from './state.svelte'

  const mixed = $derived(plan.printer.nozzles > 1 && app.colors === 'multi')
  function setAll(nozzle: number) {
    for (const role of ROLES) app.layers[role].nozzle = nozzle
  }
  $effect(() => {
    if (!mixed && plan.nozzleSizes.length > 1) setAll(app.layers.terrain.nozzle)
  })
</script>

<section>
  <h2>Layers</h2>
  <ul>
    {#each ROLES as role (role)}
      {const layer = $derived(app.layers[role])}
      <li>
        <label class="name">
          <input type="checkbox" bind:checked={layer.on} disabled={role === 'terrain'} />
          {NAMES[role]}
        </label>
        {#if mixed}
          <select aria-label="{NAMES[role]} nozzle" bind:value={layer.nozzle}>
            {#each NOZZLES as n}<option value={n}>{n} mm</option>{/each}
          </select>
        {/if}
        {#if app.colors === 'multi' || role === 'terrain'}
          <input type="color" aria-label="{NAMES[role]} color" bind:value={layer.color} />
        {/if}
      </li>
    {/each}
  </ul>
  {#if !mixed}
    <label class="field">Nozzle
      <select value={app.layers.terrain.nozzle} onchange={(e) => setAll(Number(e.currentTarget.value))}>
        {#each NOZZLES as n}<option value={n}>{n} mm</option>{/each}
      </select>
    </label>
  {/if}
  {#if plan.nozzleSizes.length > plan.printer.nozzles}
    <p class="warn">This printer holds {plan.printer.nozzles} nozzles, but {plan.nozzleSizes.length} sizes are selected.</p>
  {:else if plan.nozzleSizes.length > 1}
    <p class="note">Mixed nozzles are experimental. Set the matching nozzle for each filament in your slicer.</p>
  {/if}
  <label class="slider">
    <span>Terrain height <output>{app.exaggeration}×</output></span>
    <input type="range" min="0.5" max="5" step="0.5" bind:value={app.exaggeration} />
  </label>
  <label class="slider">
    <span>Building height <output>{app.buildingScale}×</output></span>
    <input type="range" min="0.5" max="3" step="0.25" bind:value={app.buildingScale} />
  </label>
</section>
