<!--
  The line symbols Settings draws beside its rows, after the iPhone's SF
  Symbols of the same names. Ink only: they take the row's colour.
-->
<script lang="ts" module>
  export type GlyphName =
    | 'box'
    | 'restart'
    | 'person-key'
    | 'bell'
    | 'bell-badge'
    | 'key'
    | 'half-circle'
    | 'info'
    | 'hand'
    | 'question'
    | 'archive'
    | 'xmark-circle'
    | 'plus'
    | 'car'
    | 'sparkles'
    | 'bubbles'
</script>

<script lang="ts">
  let { name }: { name: GlyphName } = $props()
</script>

<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
  {#if name === 'box'}
    <path d="M12 2.8 20 7v10l-8 4.2L4 17V7Z M4 7l8 4.2L20 7 M12 11.2v10" />
  {:else if name === 'restart'}
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3 M19.5 3.8v4.2h-4.2" />
  {:else if name === 'person-key'}
    <path d="M10 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z M3.5 20c0-3.6 2.9-6 6.5-6 1.1 0 2.1.2 3 .6 M17.5 13a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z M17.5 17v4 M17.5 19.3h1.6" />
  {:else if name === 'bell'}
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15Z M10 20.5a2 2 0 0 0 4 0" />
  {:else if name === 'bell-badge'}
    <path d="M14.5 5.6A6 6 0 0 0 6 11v5.5l-1.5 2h15l-1.5-2V12 M10 20.5a2 2 0 0 0 4 0" />
    <circle class="fill" cx="18" cy="6" r="2.6" />
  {:else if name === 'key'}
    <path d="M8 11.5a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z M10.7 12.6 19 4.3 M16.2 7.1l2.2 2.2 M13.9 9.4l1.6 1.6" />
  {:else if name === 'half-circle'}
    <circle cx="12" cy="12" r="8.5" />
    <path class="fill" d="M12 3.5a8.5 8.5 0 0 0 0 17Z" />
  {:else if name === 'info'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5" />
    <circle class="fill" cx="12" cy="7.9" r="1.1" />
  {:else if name === 'hand'}
    <path d="M8.2 12.5V6.6a1.3 1.3 0 0 1 2.6 0v4.9 M10.8 11.5V5.1a1.3 1.3 0 0 1 2.6 0v6.4 M13.4 11.5V6.3a1.3 1.3 0 0 1 2.6 0v6.2 M16 12.5V8.8a1.3 1.3 0 0 1 2.6 0v5.6c0 4-2.6 6.8-6.3 6.8-2.5 0-3.9-1.1-5.3-3.1L4.6 14.6a1.3 1.3 0 0 1 2.1-1.5l1.5 1.7" />
  {:else if name === 'question'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.7 9.6a2.4 2.4 0 1 1 3.4 2.1c-.7.4-1.1.9-1.1 1.7v.3" />
    <circle class="fill" cx="12" cy="16.7" r="1.1" />
  {:else if name === 'archive'}
    <path d="M3.5 4.8h17v3.7h-17Z M5 8.5v10.7h14V8.5 M10 12h4" />
  {:else if name === 'xmark-circle'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="m9 9 6 6 M15 9l-6 6" />
  {:else if name === 'plus'}
    <path d="M12 5v14 M5 12h14" />
  {:else if name === 'car'}
    <path d="M3.5 16.5v-3.2c0-.9.5-1.7 1.3-2.1l1.8-.9 1.9-2.9c.5-.7 1.3-1.2 2.2-1.2h4.4c.9 0 1.7.4 2.2 1.1l2.3 3 .9.3c.8.3 1.5 1.1 1.5 2v3.9h-1.6 M7.8 16.5h8.4 M3.5 16.5h.9 M6.6 10.3h12.6" />
    <circle cx="6.1" cy="16.6" r="1.8" />
    <circle cx="17.9" cy="16.6" r="1.8" />
  {:else if name === 'sparkles'}
    <path d="M10 5.5c.6 3.6 1.9 4.9 5.5 5.5-3.6.6-4.9 1.9-5.5 5.5-.6-3.6-1.9-4.9-5.5-5.5 3.6-.6 4.9-1.9 5.5-5.5Z M17.5 2.5c.3 1.6.9 2.2 2.5 2.5-1.6.3-2.2.9-2.5 2.5-.3-1.6-.9-2.2-2.5-2.5 1.6-.3 2.2-.9 2.5-2.5Z M17.5 16c.25 1.3.7 1.75 2 2-1.3.25-1.75.7-2 2-.25-1.3-.7-1.75-2-2 1.3-.25 1.75-.7 2-2Z" />
  {:else if name === 'bubbles'}
    <path d="M9 9V5.5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-.5V15l-3-2.5H15 M5 9h8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H8.5l-3 2.5V18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2Z" />
  {/if}
</svg>

<style>
  .glyph {
    width: 24px;
    height: 24px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .fill {
    fill: currentColor;
    stroke: none;
  }
</style>
