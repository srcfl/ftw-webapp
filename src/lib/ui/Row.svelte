<!--
  One row of a Settings list, as the iPhone draws one: a symbol, the words,
  a value on the right, and a chevron when it opens a page.

  What it is decides the element. A link opens a page (or another site), a
  button acts, a switch is a label around its checkbox so the whole row
  flips it, and anything else is a fact. Rows that follow one another in a
  group draw the hairline between them.
-->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import Glyph, { type GlyphName } from './Glyph.svelte'

  interface Props {
    label?: string
    /** A second, smaller line under the label. */
    sub?: string | null
    /** The value on the right. */
    value?: string | null
    /** The value in figures that line up, as versions and ids are. */
    mono?: boolean
    icon?: GlyphName
    /** Opens a page in the app, or another site when it starts with http. */
    href?: string
    onclick?: () => void
    /** A switch: the row is its label. */
    toggle?: { checked: boolean; onchange: () => void }
    disabled?: boolean
    /** alarm for a way out, strong for the one action on a page. */
    tone?: 'alarm' | 'strong'
    testid?: string
    /** Takes the label's place: a sentence, or anything that is not a label. */
    children?: Snippet
    /** Beside the value, before the chevron: buttons that belong to the row. */
    trailing?: Snippet
  }

  let {
    label,
    sub = null,
    value = null,
    mono = false,
    icon,
    href,
    onclick,
    toggle,
    disabled = false,
    tone,
    testid,
    children,
    trailing,
  }: Props = $props()

  const external = $derived(href?.startsWith('http') ?? false)
</script>

{#snippet body()}
  {#if icon}<Glyph name={icon} />{/if}
  <span class="words">
    {#if children}{@render children()}{:else}<span class="text">{label}</span>{/if}
    {#if sub}<span class="sub">{sub}</span>{/if}
  </span>
  {#if value !== null}<span class="value" class:num={mono}>{value}</span>{/if}
  {#if trailing}{@render trailing()}{/if}
{/snippet}

{#if href !== undefined}
  <a
    class="row ftw-row"
    class:icon={!!icon}
    data-tone={tone}
    data-testid={testid}
    {href}
    target={external ? '_blank' : undefined}
    rel={external ? 'noopener noreferrer' : undefined}
  >
    {@render body()}
    {#if external}
      <svg class="out" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5h5.5V8 M9.5 2.5 2.5 9.5" /></svg>
    {:else}
      <svg class="chevron" viewBox="0 0 8 14" aria-hidden="true"><path d="m1.5 1.5 5 5.5-5 5.5" /></svg>
    {/if}
  </a>
{:else if onclick}
  <button
    type="button"
    class="row ftw-row"
    class:icon={!!icon}
    data-tone={tone}
    data-testid={testid}
    {disabled}
    {onclick}
  >
    {@render body()}
  </button>
{:else if toggle}
  <label class="row ftw-row" class:icon={!!icon} class:off={disabled} data-testid={testid}>
    {@render body()}
    <input
      type="checkbox"
      role="switch"
      checked={toggle.checked}
      {disabled}
      onchange={toggle.onchange}
    />
  </label>
{:else}
  <div class="row ftw-row" class:icon={!!icon} data-tone={tone} data-testid={testid}>
    {@render body()}
  </div>
{/if}

<style>
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    min-height: 50px;
    padding: 10px 16px;
    font: inherit;
    font-size: 16px;
    line-height: 1.3;
    text-align: left;
    color: var(--fg);
    text-decoration: none;
    background: none;
    border: 0;
    border-radius: 0;
    --inset: 16px;
  }

  .row.icon {
    --inset: 54px;
  }

  /* The hairline under a row that another follows, from where its words
     start. Global because the rows are instances of this component, which
     the compiler cannot see side by side. */
  :global(.ftw-row:not(:last-child))::after {
    content: '';
    position: absolute;
    bottom: 0;
    left: var(--inset);
    right: 0;
    height: 1px;
    background: var(--line-soft);
  }

  a.row,
  button.row,
  label.row {
    cursor: pointer;
  }

  a.row:active,
  button.row:active:not(:disabled),
  label.row:active {
    background: var(--surface-elevated);
    opacity: 1;
  }

  button.row:disabled,
  .row.off {
    cursor: default;
  }

  button.row:disabled .words,
  .row.off .words {
    opacity: 0.45;
  }

  .row[data-tone='alarm'] {
    color: var(--alarm);
  }

  .row[data-tone='strong'] .text {
    font-weight: 600;
  }

  .words {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  .sub {
    font-size: 13px;
    color: var(--fg-dim);
  }

  .value {
    flex: none;
    max-width: 55%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--fg-dim);
  }

  .chevron {
    flex: none;
    width: 8px;
    height: 14px;
    fill: none;
    stroke: var(--fg-muted);
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .out {
    flex: none;
    width: 12px;
    height: 12px;
    fill: none;
    stroke: var(--fg-muted);
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* A switch in ink: on is the ink, off is the line. */
  input[role='switch'] {
    appearance: none;
    flex: none;
    position: relative;
    width: 50px;
    height: 30px;
    margin: 0;
    border-radius: var(--radius-pill);
    background: var(--line);
    cursor: inherit;
    transition: background var(--motion-fast) var(--ease);
  }

  input[role='switch']::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--fg-dim);
    transition:
      transform var(--motion-base) var(--ease),
      background var(--motion-fast) var(--ease);
  }

  input[role='switch']:checked {
    background: var(--fg);
  }

  input[role='switch']:checked::after {
    transform: translateX(20px);
    background: var(--surface);
  }

  input[role='switch']:disabled {
    opacity: 0.45;
  }
</style>
