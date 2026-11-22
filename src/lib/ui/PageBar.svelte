<!--
  The top of a page opened from Settings: the way back on the left and the
  page's name in the middle, as the iPhone's navigation bar.
-->
<script lang="ts">
  interface Props {
    title: string
    back: () => void
  }

  let { title, back }: Props = $props()
</script>

<header class="bar">
  <button type="button" class="back" aria-label="Back" onclick={back}>
    <svg viewBox="0 0 10 18" aria-hidden="true"><path d="M8.5 1.5 1.5 9l7 7.5" /></svg>
  </button>
  <h1>{title}</h1>
</header>

<style>
  .bar {
    display: grid;
    grid-template-columns: 44px 1fr 44px;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 48px;
  }

  .back {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--surface-raised);
    color: var(--fg);
  }

  .back svg {
    width: 10px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  h1 {
    grid-column: 2;
    text-align: center;
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.01em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
