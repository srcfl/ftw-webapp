<!--
  One row's day, small: a hairline from midnight to midnight with the hours
  marked in quarters, and the node's day on it in its colour. No glow and no
  motion: history is never live. The tick is where the day has got to.
-->
<script lang="ts">
  import { SPARK_HEIGHT, SPARK_WIDTH, type Spark } from './spark'

  interface Props {
    spark: Spark
    /** The node's colour, a token; ink for the price. */
    color: string
    /** How far the day has got, 0 to 1. */
    elapsed: number
    /** Air between bars, in pixels. */
    gap?: number
  }

  let { spark, color, elapsed, gap = 1 }: Props = $props()
</script>

<span class="spark" style:--ink={color} style:height="{SPARK_HEIGHT}px" aria-hidden="true">
  <span class="quarter" style:left="25%"></span>
  <span class="quarter" style:left="50%"></span>
  <span class="quarter" style:left="75%"></span>
  <span class="base" style:top="{spark.base - 0.5}px"></span>
  {#if spark.line}
    <svg viewBox="0 0 {SPARK_WIDTH} {SPARK_HEIGHT}" preserveAspectRatio="none">
      <path class="body" d={spark.body} />
      <path class="line" d={spark.line} />
    </svg>
  {/if}
  {#each spark.bars as bar, i (i)}
    <span
      class="bar"
      style:left="{bar.left * 100}%"
      style:width="max(1px, calc({bar.width * 100}% - {gap}px))"
      style:top="{bar.top}px"
      style:height="{bar.height}px"
      style:opacity={bar.ink}
    ></span>
  {/each}
  {#if elapsed > 0 && elapsed < 1}
    <span class="now" style:left="{elapsed * 100}%" style:top="{spark.base - 3}px"></span>
  {/if}
</span>

<style>
  .spark {
    position: relative;
    display: block;
    width: 100%;
  }

  .spark > * {
    position: absolute;
  }

  .base {
    left: 0;
    right: 0;
    height: 1px;
    background: var(--fg);
    opacity: 0.16;
  }

  .quarter {
    top: 0;
    bottom: 0;
    border-left: 1px dotted var(--fg);
    opacity: 0.12;
  }

  svg {
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  .body {
    fill: var(--ink);
    fill-opacity: 0.22;
  }

  .line {
    fill: none;
    stroke: var(--ink);
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }

  .bar {
    background: var(--ink);
    border-radius: 1px;
  }

  .now {
    width: 1px;
    height: 6px;
    background: var(--fg-muted);
  }

  :global(html[data-theme='light']) .base {
    opacity: 0.12;
  }

  :global(html[data-theme='light']) .quarter {
    opacity: 0.1;
  }

  :global(html[data-theme='light']) .body {
    fill-opacity: 0.14;
  }
</style>
