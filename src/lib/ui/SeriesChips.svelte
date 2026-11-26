<!--
  Quiet chips for the series a node's timeline can show, as the iPhone's
  SeriesChips. On, a series speaks in its colour with a short stroke, the
  line it draws; off, it is ink with an empty stroke. Never a dot: a filled
  or hollow dot is the status line's word for live and not live. A tap adds
  or takes away a series, and the last one stays.
-->
<script lang="ts">
  import type { DayNode } from '$lib/format/day'

  interface Props {
    available: readonly DayNode[]
    chosen: readonly DayNode[]
    colors: Readonly<Record<DayNode, string>>
    names: Readonly<Record<DayNode, string>>
    ontoggle: (node: DayNode) => void
  }

  let { available, chosen, colors, names, ontoggle }: Props = $props()
</script>

<div class="chips" role="group" aria-label="Series">
  {#each available as node (node)}
    {@const on = chosen.includes(node)}
    <button
      type="button"
      class="chip"
      class:on
      style:--chip={colors[node]}
      aria-pressed={on}
      aria-label={names[node]}
      onclick={() => ontoggle(node)}
    >
      <span class="stroke" aria-hidden="true"></span>
      <span class="name">{names[node].toUpperCase()}</span>
    </button>
  {/each}
</div>

<style>
  .chips {
    display: flex;
    flex-wrap: nowrap;
    gap: 6px;
    overflow: hidden;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 0 8px;
    border-radius: var(--radius-pill);
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 500;
    letter-spacing: 0.05em;
    white-space: nowrap;
    color: var(--fg-muted);
  }

  .chip.on {
    color: var(--chip);
  }

  .stroke {
    width: 10px;
    height: 3px;
    border-radius: 1.5px;
    border: 1px solid var(--fg-muted);
  }

  .chip.on .stroke {
    border-color: transparent;
    background: var(--chip);
  }
</style>
