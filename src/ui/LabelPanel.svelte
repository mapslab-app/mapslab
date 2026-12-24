<script lang="ts">
  import { app, plan } from './state.svelte'
</script>

<section>
  <h2>Label</h2>
  <label><input type="checkbox" bind:checked={app.label.on} /> Name and coordinates on the front</label>
  {#if app.label.on}
    <input type="text" aria-label="Name on the label" maxlength="60"
      placeholder={plan.placeName || 'Name of the place'} bind:value={app.label.title} />
    {#if app.colors === 'multi'}
      <label class="field">Letter color <input type="color" bind:value={app.label.color} /></label>
    {/if}
  {/if}
</section>
