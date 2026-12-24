<script lang="ts">
  import { BED } from './saved'
  import { app, plan, printers } from './state.svelte'

  const vendors = Object.entries(Object.groupBy(printers, (p) => p.vendor))
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
  /** Keeps the last size when the field is empty or out of range. */
  function setBed(side: 0 | 1, field: HTMLInputElement) {
    const mm = field.valueAsNumber
    if (mm >= BED.min && mm <= BED.max) app.bed[side] = mm
    field.value = String(app.bed[side])
  }
  function rank(vendor: string) {
    const first = ['Bambu Lab', 'Prusa', 'Snapmaker', 'Creality'].indexOf(vendor)
    return first < 0 ? 99 : first
  }
</script>

<section>
  <h2>Printer</h2>
  <select aria-label="Printer" bind:value={app.printer}>
    <option value="custom">Custom bed size</option>
    {#each vendors as [vendor, models]}
      <optgroup label={vendor}>
        {#each models ?? [] as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
      </optgroup>
    {/each}
  </select>
  {#if app.printer === 'custom'}
    <div class="row">
      <label>Width <input type="number" {...BED} value={app.bed[0]} onchange={(e) => setBed(0, e.currentTarget)} /></label>
      <label>Depth <input type="number" {...BED} value={app.bed[1]} onchange={(e) => setBed(1, e.currentTarget)} /></label>
    </div>
  {/if}
  <div class="choice">
    <label><input type="radio" value="multi" bind:group={app.colors} /> Several colors</label>
    <label><input type="radio" value="single" bind:group={app.colors} /> One color</label>
  </div>
  <div class="choice">
    <label><input type="radio" value="square" bind:group={app.shape} /> Square</label>
    <label><input type="radio" value="bed" bind:group={app.shape} /> Bed shape</label>
  </div>
  <label class="slider">
    <span>Model width <output>{plan.size[0]} mm</output></span>
    <input type="range" min="50" max={plan.fit.size[0]} value={plan.size[0]}
      oninput={(e) => (app.mm = e.currentTarget.valueAsNumber)} />
  </label>
  <p class="note">
    Bed {plan.printer.bed.join(' × ')} mm, usable {plan.fit.size.join(' × ')} mm.
    {#if plan.printer.keepOut}Stays clear of the zones this printer cannot print in.{/if}
    {#if plan.printer.reach && plan.tools.length > 1}Limited to the area both nozzles reach.{/if}
    {#if plan.fit.tower}Leaves room for the prime tower.{/if}
  </p>
</section>
