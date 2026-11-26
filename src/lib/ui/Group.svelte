<!--
  A group of rows on one card, as the iPhone's inset grouped list: a heading
  above, the rows, and a line or two of small print below.
-->
<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    title?: string | null
    children: Snippet
    footer?: Snippet | undefined
  }

  let { title = null, children, footer }: Props = $props()
</script>

<section class="group">
  {#if title}<h2>{title}</h2>{/if}
  <div class="rows">{@render children()}</div>
  {#if footer}<div class="footer">{@render footer()}</div>{/if}
</section>

<style>
  .group {
    display: flex;
    flex-direction: column;
    width: 100%;
  }

  h2 {
    padding: 0 16px 8px;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--fg-dim);
  }

  .rows {
    overflow: hidden;
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
  }

  /* An empty card is no card: a group whose rows all chose to draw nothing
     leaves no box behind. */
  .rows:empty {
    display: none;
  }

  .footer {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 16px 0;
    font-size: 13px;
    line-height: 1.4;
    color: var(--fg-dim);
  }
</style>
