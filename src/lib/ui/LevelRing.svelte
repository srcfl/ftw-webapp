<!--
  A level as a ring, the node pages' half of Ring / Quiet, as the iPhone's
  LevelRing: a faint track all round and the level lit clockwise from twelve
  o'clock. The lit arc takes its colour only for a reading that is live, or
  a level that is a fact though not live (`glows` false, as the car's); it
  glows only while live, in the dark. A goal is a short mark across the
  ring. What sits in the middle is the caller's.
-->
<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    pct: number
    goalPct?: number | null
    /** A design role. */
    tint: string
    /** The colour is earned: a live reading, or a level the box knows. */
    lit: boolean
    glows?: boolean
    size?: number
    children?: Snippet
  }

  let { pct, goalPct = null, tint, lit, glows = true, size = 84, children }: Props = $props()

  const thickness = $derived(Math.max(5, size * 0.07))
  const radius = $derived(size / 2 - thickness - 1)
  const c = $derived(size / 2)
  const circumference = $derived(2 * Math.PI * radius)
  const fraction = $derived(Math.min(1, Math.max(0, pct / 100)))
  const goal = $derived.by(() => {
    if (goalPct === null) return null
    const a = ((-90 + 360 * Math.min(1, Math.max(0, goalPct / 100))) * Math.PI) / 180
    const near = radius - thickness
    const far = radius + thickness
    return { x1: c + near * Math.cos(a), y1: c + near * Math.sin(a), x2: c + far * Math.cos(a), y2: c + far * Math.sin(a) }
  })
</script>

<div class="ring" style:width="{size}px" style:height="{size}px" style:--tint={tint}>
  <svg viewBox="0 0 {size} {size}" aria-hidden="true">
    <circle class="track" cx={c} cy={c} r={radius} stroke-width={thickness} />
    {#if fraction > 0.001}
      {#if lit && glows}
        <circle class="glow" cx={c} cy={c} r={radius} stroke-width={thickness * 2.4}
          stroke-dasharray="{fraction * circumference} {circumference}" transform="rotate(-90 {c} {c})" />
      {/if}
      <circle class="level" class:lit cx={c} cy={c} r={radius} stroke-width={thickness}
        stroke-dasharray="{fraction * circumference} {circumference}" transform="rotate(-90 {c} {c})" />
    {/if}
    {#if goal}
      <line class="goal" x1={goal.x1} y1={goal.y1} x2={goal.x2} y2={goal.y2} />
    {/if}
  </svg>
  <div class="middle" class:lit><span>{@render children?.()}</span></div>
</div>

<style>
  .ring {
    position: relative;
    flex: none;
  }

  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  circle {
    fill: none;
  }

  .track {
    stroke: color-mix(in oklab, var(--fg) 13%, transparent);
  }

  .level {
    stroke: var(--fg-muted);
    stroke-linecap: round;
    transition: stroke-dasharray var(--motion-base, 300ms) var(--ease, ease);
  }

  .level.lit {
    stroke: var(--tint);
  }

  .glow {
    stroke: var(--tint);
    stroke-linecap: round;
    opacity: 0;
  }

  /* The glow belongs to the dark ground. */
  :global(html:not([data-theme='light'])) .glow {
    opacity: 0.18;
  }

  .goal {
    stroke: var(--fg);
    stroke-width: 2;
    stroke-linecap: round;
  }

  .middle {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-family: var(--num);
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--fg-muted);
    font-variant-numeric: tabular-nums;
  }

  .middle.lit {
    color: var(--fg);
  }

  @media (prefers-reduced-motion: reduce) {
    .level {
      transition: none;
    }
  }
</style>
