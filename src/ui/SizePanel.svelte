<script lang="ts">
  import { SIZE } from './saved'
  import { app, plan } from './state.svelte'

  /** Keeps the last size when the field is empty or out of range. */
  function setSide(side: 0 | 1, field: HTMLInputElement) {
    const mm = Math.round(field.valueAsNumber)
    if (mm >= SIZE.min && mm <= SIZE.max) app.size[side] = mm
    field.value = String(app.size[side])
  }
  function setSquare(on: boolean) {
    // Unticking starts from the square on screen.
    app.size[1] = app.size[0]
    app.square = on
  }
</script>

<section>
  <h2>Size</h2>
  <div class="size">
    <input type="number" aria-label="Width in mm" {...SIZE} value={plan.size[0]} onchange={(e) => setSide(0, e.currentTarget)} />
    ×
    <input type="number" aria-label="Depth in mm" {...SIZE} value={plan.size[1]} disabled={app.square} onchange={(e) => setSide(1, e.currentTarget)} />
    mm
    <label><input type="checkbox" bind:checked={() => app.square, setSquare} /> Square</label>
  </div>
</section>
