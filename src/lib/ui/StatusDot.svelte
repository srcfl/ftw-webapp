<!--
  The status dot: lit lime while live, a hollow ring otherwise. Only its fill
  changes, never its place: it lights quickly and cools over 0.4 s; it never
  pulses. A small glow in the dark theme only, while live: two stacked
  circles, no blur. The iPhone's StatusDot.
-->
<script lang="ts">
  let { lit }: { lit: boolean } = $props()
</script>

<span class="dot" data-lit={lit} aria-hidden="true">
  <span class="glow wide"></span>
  <span class="glow near"></span>
  <span class="ring"></span>
  <span class="fill"></span>
</span>

<style>
  .dot {
    position: relative;
    display: inline-block;
    flex: none;
    width: 11px;
    height: 11px;
  }

  .dot > span {
    position: absolute;
    inset: 0;
    margin: auto;
    border-radius: 50%;
    opacity: 0;
    transition: opacity 0.4s ease-out;
  }

  .wide {
    width: 11px;
    height: 11px;
    background: color-mix(in srgb, var(--live) 10%, transparent);
  }

  .near {
    width: 8px;
    height: 8px;
    background: color-mix(in srgb, var(--live) 22%, transparent);
  }

  .ring {
    width: 6px;
    height: 6px;
    box-sizing: border-box;
    border: 1px solid var(--fg-muted);
  }

  .fill {
    width: 6px;
    height: 6px;
    background: var(--live);
  }

  .dot[data-lit='false'] .ring,
  .dot[data-lit='true'] .fill {
    opacity: 1;
  }

  .dot[data-lit='true'] > span {
    transition-duration: var(--motion-base);
    transition-timing-function: var(--ease);
  }

  /* The glow belongs to the dark ground. */
  :global(html:not([data-theme='light'])) .dot[data-lit='true'] .glow {
    opacity: 1;
  }

  @media (prefers-contrast: more) {
    .dot .glow {
      display: none;
    }
  }
</style>
