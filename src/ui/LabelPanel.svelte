<script lang="ts">
  import { NAMES } from '../core/pipeline'
  import { ROLES } from '../core/types'
  import { app, plan } from './state.svelte'
</script>

<section>
  <h2>Label</h2>
  <label><input type="checkbox" bind:checked={app.label.on} /> Name and coordinates on the front</label>
  {#if app.label.on}
    <input type="text" aria-label="Name on the label" maxlength="60"
      placeholder={plan.placeName || 'Name of the place'} bind:value={app.label.title} />
    {#if app.colors === 'multi'}
      <label class="field">Color
        <select bind:value={app.label.color}>
          {#each ROLES.filter((r) => app.layers[r].on) as role (role)}
            <option value={role}>{role === 'terrain' ? 'Same as terrain' : `Same as ${NAMES[role].toLowerCase()}`}</option>
          {/each}
        </select>
      </label>
      {#if app.label.color !== 'terrain'}
        <p class="note">A second color adds about one filament change per layer of lettering.</p>
      {/if}
    {/if}
  {/if}
</section>
