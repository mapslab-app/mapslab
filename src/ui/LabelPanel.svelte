<script lang="ts">
  import { app, plan } from './state.svelte'

  const relief = $derived.by(() => {
    const { raise } = app.label
    if (raise === 0) return 'flush'
    return `${Math.abs(raise).toFixed(1)} mm ${raise > 0 ? 'raised' : 'engraved'}`
  })
</script>

<section>
  <h2>Label</h2>
  <label><input type="checkbox" bind:checked={app.label.on} /> Name and coordinates on the front</label>
  {#if app.label.on}
    <input type="text" aria-label="Name on the label" maxlength="60"
      placeholder={plan.placeName || 'Name of the place'} bind:value={app.label.title} />
    <label><input type="checkbox" bind:checked={app.label.heights} /> Lowest and highest point above sea level</label>
    {#if app.label.heights}
      <div class="choice" role="radiogroup" aria-label="Unit of height">
        <label><input type="radio" name="unit" value="m" bind:group={app.label.unit} /> Meters</label>
        <label><input type="radio" name="unit" value="ft" bind:group={app.label.unit} /> Feet</label>
      </div>
    {/if}
    <label class="slider">
      <span>Letter relief <small>{relief}</small></span>
      <input type="range" aria-valuetext={relief} min="-1" max="1" step="0.1" bind:value={app.label.raise} />
    </label>
    {#if plan.labelHidden}
      <p class="warn">Flush letters in the terrain color are invisible. Raise or engrave them, or pick another color.</p>
    {/if}
    {#if app.colors === 'multi'}
      <label class="field">Letter color <input type="color" bind:value={app.label.color} /></label>
    {/if}
  {/if}
</section>
