<!--
  Settings › Appearance: dark, light or the device's own, for this app in
  this browser. Shown at once, no reload. The row is the picker: the
  browser's own select lies over it, so a tap anywhere opens the system's
  list.
-->
<script lang="ts">
  import Row from './Row.svelte'
  import { APPEARANCES, setAppearance, storedAppearance, type Appearance } from './appearance'

  let choice = $state<Appearance>(storedAppearance())
  const shown = $derived(APPEARANCES.find((a) => a.value === choice)?.title ?? '')

  function pick(event: Event) {
    choice = (event.currentTarget as HTMLSelectElement).value as Appearance
    setAppearance(choice)
  }
</script>

<Row icon="half-circle" label="Appearance" value={shown}>
  {#snippet trailing()}
    <svg class="updown" viewBox="0 0 10 16" aria-hidden="true"><path d="m1.5 5.5 3.5-4 3.5 4 M1.5 10.5l3.5 4 3.5-4" /></svg>
    <select aria-label="Appearance" value={choice} onchange={pick}>
      {#each APPEARANCES as a (a.value)}
        <option value={a.value}>{a.title}</option>
      {/each}
    </select>
  {/snippet}
</Row>

<style>
  .updown {
    flex: none;
    width: 10px;
    height: 16px;
    fill: none;
    stroke: var(--fg-dim);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  select {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
    font-size: 16px;
  }
</style>
