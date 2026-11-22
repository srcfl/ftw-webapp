<!--
  The receipt log under a car command, `SENT ▸ ACCEPTED ▸ MEASURED ▸
  CONFIRMED`, in the terminal's mono with every slot always there, and one
  sentence under it: what the box did or, in the alarm colour, why not. A lit
  slot is ink, a waiting one faint; CONFIRMED is the live colour and REFUSED
  takes its place in alarm. The iPhone's ReceiptRow and ReceiptSlot.

  Its room is reserved: one line of slots and two of words. A quiet hint
  stands in it while no command does, so nothing under it moves when a
  receipt comes or goes.
-->
<script lang="ts">
  import { ARROW, marks, receiptLine, type ReceiptLog } from '$lib/format/receipt-log'
  import type { Tone } from '$lib/format/car-command'

  interface Props {
    receipt: ReceiptLog | null
    text?: string
    tone?: Tone
    /** The line while no command stands. */
    hint?: string
  }

  let { receipt, text = '', tone = 'working', hint = '' }: Props = $props()

  const shown = $derived(receipt !== null)
</script>

<div class="slot">
  <p class="hint" aria-hidden={shown} style:opacity={shown ? 0 : 1}>{hint}</p>
  <div class="receipt" aria-hidden={!shown} style:opacity={shown ? 1 : 0} role="status" data-testid="receipt">
    {#if receipt}
      <p class="log" aria-label={receiptLine(receipt)}>
        {#each marks(receipt) as m, i (m.slot)}{#if i > 0}<span class="arrow">{ARROW}</span>{/if}<span class="mark" data-state={m.state} data-slot={m.slot}>{m.text}</span>{/each}
      </p>
      <p class="said" data-tone={tone}>{text}</p>
    {/if}
  </div>
</div>

<style>
  /* Both layers share one cell: the taller of a hint and a full receipt. */
  .slot {
    display: grid;
    min-height: calc(14px + 4px + 2 * 1.35 * 13px);
  }

  .hint,
  .receipt {
    grid-area: 1 / 1;
    transition: opacity var(--motion-base) var(--ease);
  }

  .hint {
    font-size: 13px;
    line-height: 1.35;
    color: var(--fg-dim);
  }

  .receipt {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .log {
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 600;
    line-height: 14px;
    letter-spacing: 0.02em;
    white-space: pre;
    overflow: hidden;
    text-overflow: clip;
  }

  .arrow,
  .mark[data-state='waiting'] {
    color: var(--fg-muted);
  }

  .mark[data-state='lit'] {
    color: var(--fg);
  }

  .mark[data-state='lit'][data-slot='confirmed'] {
    color: var(--live);
  }

  .mark[data-state='refused'] {
    color: var(--alarm);
  }

  .said {
    font-size: 13px;
    font-weight: 500;
    line-height: 1.35;
    color: var(--fg-dim);
  }

  .said[data-tone='done'] {
    color: var(--live);
  }

  .said[data-tone='warning'],
  .said[data-tone='failed'] {
    color: var(--alarm);
  }
</style>
