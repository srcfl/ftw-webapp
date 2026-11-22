<!--
  The app's one switch, the iPhone's OnSwitch. On is the live green: an
  ink track under a light knob looked the same as off (xorath, 11 Nov
  2026). The knob is light in both states, as iOS draws it.

  A checkbox underneath, so a label around it flips it and a screen reader
  hears a switch. Everything but the look is the caller's.
-->
<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements'

  type Props = Omit<HTMLInputAttributes, 'type' | 'role' | 'checked'> & { checked: boolean }

  let { checked, ...rest }: Props = $props()
</script>

<input type="checkbox" role="switch" {checked} {...rest} />

<style>
  input {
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

  input::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--fg);
    box-shadow: 0 1px 3px oklch(0 0 0 / 0.25);
    transition: transform var(--motion-base) var(--ease);
  }

  /* On paper the ink is dark; the knob stays the light one. */
  :global(html[data-theme='light']) input::after {
    background: var(--surface-raised);
  }

  input:checked {
    background: var(--live);
  }

  input:checked::after {
    transform: translateX(20px);
  }

  input:disabled {
    opacity: 0.45;
  }
</style>
