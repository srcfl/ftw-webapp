<!--
  A node's mark, as Now's ring draws it, and the price's tag. History is
  never live, so the battery shows no level.
-->
<script lang="ts">
  import type { RingNode } from '$lib/state/ring'

  let { node }: { node: RingNode | 'price' } = $props()
</script>

<svg class="symbol" viewBox="0 0 16 16" aria-hidden="true">
  {#if node === 'solar'}
    <circle cx="8" cy="8" r="3.2" fill="currentColor" />
    <g stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
      <path d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M3.2 12.8l1.1-1.1M11.7 4.3l1.1-1.1" />
    </g>
  {:else if node === 'home'}
    <path d="M8 1.6 1.3 7.3c-.4.3-.1.9.4.9H3v5.6c0 .4.3.7.7.7h2.8V10.4h3v4.1h2.8c.4 0 .7-.3.7-.7V8.2h1.3c.5 0 .8-.6.4-.9z" fill="currentColor" />
  {:else if node === 'battery'}
    <rect x="1" y="4.5" width="12" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" />
    <rect x="13.6" y="6.6" width="1.4" height="2.8" rx="0.6" fill="currentColor" />
    <rect x="2.6" y="6.1" width="4.4" height="3.8" rx="0.8" fill="currentColor" />
  {:else if node === 'grid'}
    <path d="M9.2 1 3.5 9h4l-1 6 5.9-8.2H8.3z" fill="currentColor" />
  {:else if node === 'car'}
    <path d="M2.6 8.2 4 4.9c.3-.7.9-1.1 1.6-1.1h4.8c.7 0 1.3.4 1.6 1.1l1.4 3.3c.6.3 1 .9 1 1.6v2.1c0 .4-.3.7-.7.7H14v.9c0 .5-.4.9-.9.9h-.6c-.5 0-.9-.4-.9-.9v-.9H4.4v.9c0 .5-.4.9-.9.9h-.6c-.5 0-.9-.4-.9-.9v-.9h-.3c-.4 0-.7-.3-.7-.7V9.8c0-.7.4-1.3 1-1.6zm1.6-.4h7.6l-1-2.4c-.1-.2-.3-.3-.5-.3H5.7c-.2 0-.4.1-.5.3zM4.4 11a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm7.2 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2z" fill="currentColor" />
  {:else}
    <path
      d="M1.5 2.4v4.7c0 .4.2.8.5 1.1l6.3 6.3c.6.6 1.5.6 2.1 0l4.1-4.1c.6-.6.6-1.5 0-2.1L8.2 2c-.3-.3-.7-.5-1.1-.5H2.4c-.5 0-.9.4-.9.9zM4.9 3.7a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z"
      fill="currentColor"
      fill-rule="evenodd"
    />
  {/if}
</svg>

<style>
  .symbol {
    width: 1em;
    height: 1em;
    flex: none;
  }
</style>
