<!--
  What each colour on the plan means, in short words: the figures under the
  strip say the rest. The iPhone's plan legend. Magenta, the grid's colour,
  is what the battery gives that the home sells, named while the plan sells;
  the sun only where its forecast is drawn.
-->
<script lang="ts">
  interface Props {
    sells?: boolean
    car?: boolean
    sun?: boolean
    level?: boolean
  }

  let { sells = false, car = true, sun = false, level = false }: Props = $props()
</script>

<ul class="legend" aria-label="What the colours mean">
  <li><span class="swatch" style:--hue="var(--energy-gives)"></span>discharging</li>
  {#if sells}<li><span class="swatch" style:--hue="var(--energy-export)"></span>selling</li>{/if}
  <li><span class="swatch" style:--hue="var(--energy-storage)"></span>charging</li>
  {#if car}<li><span class="swatch" style:--hue="var(--energy-mobility)"></span>Car</li>{/if}
  {#if sun}<li><span class="swatch sun"></span>sun forecast</li>{/if}
  {#if level}<li><span class="line"></span>battery level</li>{/if}
</ul>

<style>
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    padding: 0;
    list-style: none;
    font-size: 11px;
    line-height: 1.3;
    color: var(--fg-dim);
  }

  li {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }

  /* A plan is a ghost: its colour, never the full strength that says live. */
  .swatch {
    width: 10px;
    height: 6px;
    border-radius: 2px;
    background: var(--hue);
    opacity: 0.75;
  }

  .swatch.sun {
    width: 14px;
    background: color-mix(in oklab, var(--energy-generation) 18%, transparent);
    border-top: 1.5px dashed var(--energy-generation);
    border-radius: 2px;
    opacity: 0.9;
  }

  .line {
    width: 12px;
    height: 1.75px;
    border-radius: 1px;
    background: var(--fg-dim);
  }
</style>
