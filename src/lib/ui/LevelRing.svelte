<!--
  A level as a ring, as the iPhone's LevelRing: a faint track all round and
  the level lit clockwise from twelve. The lit arc takes the node's colour
  only when `lit` (a level the box knows, while live); a level FTW assumes is
  ink. A goal is a short mark across the ring with its figure outside. What
  sits in the middle is the caller's. A new level turns the arc.
-->
<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    pct: number
    goalPct?: number | null
    /** "80 %" beside the goal's mark. */
    goalLabel?: string | null
    /** The colour of the lit arc while `lit`, as a token. */
    tint: string
    lit: boolean
    /** The ring's outer size in px. */
    size?: number
    children?: Snippet
  }

  let { pct, goalPct = null, goalLabel = null, tint, lit, size = 196, children }: Props = $props()

  const thickness = $derived(Math.max(9, size * 0.06))
  const r = $derived(size / 2 - thickness / 2 - 1)
  const c = $derived(size / 2)
  const level = $derived(Math.min(100, Math.max(0, pct)))
  const goal = $derived(goalPct === null ? null : Math.min(100, Math.max(0, goalPct)))
  // The goal's angle, clockwise from twelve, and the mark across the ring.
  const a = $derived(goal === null ? 0 : (goal / 100) * 2 * Math.PI)
  const mark = $derived({
    x1: c + (r - thickness) * Math.sin(a),
    y1: c - (r - thickness) * Math.cos(a),
    x2: c + (r + thickness) * Math.sin(a),
    y2: c - (r + thickness) * Math.cos(a),
  })
  const label = $derived({ x: c + (r + thickness + 14) * Math.sin(a), y: c - (r + thickness + 14) * Math.cos(a) })
</script>

<div class="ring" style:width="{size}px" style:height="{size}px">
  <svg viewBox="0 0 {size} {size}" aria-hidden="true">
    <circle class="track" cx={c} cy={c} {r} stroke-width={thickness} />
    <circle
      class="arc"
      cx={c}
      cy={c}
      {r}
      stroke-width={thickness}
      pathLength="100"
      stroke-dasharray="{level} 100"
      style:stroke={lit ? tint : 'var(--fg-muted)'}
      style:opacity={level > 0.1 ? 1 : 0}
      transform="rotate(-90 {c} {c})"
    />
    {#if goal !== null}
      <line class="goal" x1={mark.x1} y1={mark.y1} x2={mark.x2} y2={mark.y2} />
      {#if goalLabel}
        <text
          class="goal-label"
          x={label.x}
          y={label.y}
          text-anchor={Math.abs(Math.sin(a)) < 0.2 ? 'middle' : Math.sin(a) > 0 ? 'start' : 'end'}
          dominant-baseline="middle">{goalLabel}</text>
      {/if}
    {/if}
  </svg>
  {#if children}<div class="middle">{@render children()}</div>{/if}
</div>

<style>
  .ring {
    position: relative;
    flex: none;
  }

  svg {
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  circle {
    fill: none;
  }

  .track {
    stroke: color-mix(in srgb, var(--fg) 13%, transparent);
  }

  :global(:root[data-theme='light']) .track {
    stroke: color-mix(in srgb, var(--fg) 9%, transparent);
  }

  .arc {
    stroke-linecap: round;
    transition:
      stroke-dasharray var(--motion-slow) var(--ease),
      stroke var(--motion-base) var(--ease);
  }

  .goal {
    stroke: var(--fg);
    stroke-width: 2;
    stroke-linecap: round;
  }

  .goal-label {
    font-family: var(--mono);
    font-size: 13px;
    font-weight: 500;
    fill: var(--fg-dim);
  }

  .middle {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 0 14%;
    text-align: center;
  }
</style>
