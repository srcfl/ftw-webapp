<!--
  How the home is run: the plan, with its planning style and whether the
  battery may sell, or one of the manual modes. The iPhone's ModeSheet.

  Each choice goes to the box at once; there is no Save. The row asked for
  waits with a turning mark while the box's mode keeps its tick, and the
  receipt sits in a bar of fixed height at the foot, so no row moves under
  the finger. A mode the box applied closes the sheet. The style is a scale
  with five stops, sent on release; the sheet stays, and says what the new
  plan moved.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { portal } from './portal'
  import StyleScale from './StyleScale.svelte'
  import { PLANNER_FALLBACK_MODE } from '$lib/format/plan-prefs'
  import { RECEIPT_WORDS, isPlan, modeHelp, modeName, type Mark } from '$lib/format/mode-words'
  import type { PlanStore } from '$lib/state/plan.svelte'

  interface Props {
    plan: PlanStore
    /** "New plan 16:53: …", after a change, until the next plan. */
    moved?: string | null
    onclose: () => void
  }

  let { plan, moved = null, onclose }: Props = $props()

  /** The change the sheet opened on is not its own to close for. */
  const openedOn = untrack(() => plan.change)
  let sheetEl = $state<HTMLElement | null>(null)
  onMount(() => sheetEl?.focus({ preventScroll: true }))

  /** A mode the box applied: the tick has moved, and a moment later the
   *  sheet goes. A style or a sale stays, since the reader may change the
   *  other too. */
  $effect(() => {
    const c = plan.change
    if (!c || c === openedOn || c.result !== 'applied' || c.ask.kind !== 'mode') return
    const t = setTimeout(onclose, 900)
    return () => clearTimeout(t)
  })

  /** The mode asked for while it is on its way. */
  const pending = $derived(plan.change?.ask.kind === 'mode' && plan.change.result === null ? plan.change.ask.mode : null)
  /** The box's mode keeps its tick until the box answers. */
  const ticked = $derived(pending === null ? plan.shownMode : plan.actualMode)
  /** Whether the plan runs, as the box has it until it answers. */
  const onPlan = $derived(isPlan(ticked))
  /** A change can go: the stream is up and nothing else is on its way. */
  const canSet = $derived(plan.canControl && plan.heardFromBox && plan.connected && !plan.sending)
  const planInfo = $derived(plan.modes.find((m) => m.key === (plan.prefs?.mappedMode ?? PLANNER_FALLBACK_MODE)) ?? null)

  function choose(selected: boolean, run: () => Promise<void>) {
    if (selected || !canSet) return
    void run()
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onclose()
  }

  const MARK_WORDS: [keyof typeof RECEIPT_WORDS, 'sent' | 'received' | 'done'][] = [
    ['sent', 'sent'],
    ['received', 'received'],
    ['done', 'done'],
  ]
</script>

<svelte:window {onkeydown} />

{#snippet choice(title: string, help: string, selected: boolean, waiting: boolean, id: string, run: () => Promise<void>)}
  <button
    type="button"
    class="choice"
    aria-pressed={selected}
    disabled={!selected && !waiting && !canSet}
    data-testid="mode-choice-{id}"
    onclick={() => choose(selected, run)}
  >
    <span class="words">
      <span class="title">{title}</span>
      {#if help}<span class="help">{help}</span>{/if}
    </span>
    <svg class="tick" class:waiting class:selected viewBox="0 0 22 22" aria-hidden="true">
      {#if waiting}
        <circle cx="11" cy="11" r="9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="2.2 3" />
      {:else if selected}
        <circle cx="11" cy="11" r="10" fill="currentColor" />
        <path d="M6.5 11.3 9.6 14.3 15.5 8" fill="none" stroke="var(--surface-raised)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      {:else}
        <circle cx="11" cy="11" r="9.2" fill="none" stroke="currentColor" stroke-width="1.5" />
      {/if}
    </svg>
    {#if waiting}<span class="sr">Sending to your box…</span>{/if}
  </button>
{/snippet}

{#snippet mark(state: Mark)}
  <svg class="mark" data-state={state} viewBox="0 0 16 16" aria-hidden="true">
    {#if state === 'done'}
      <circle cx="8" cy="8" r="7.5" fill="currentColor" />
      <path d="M4.6 8.2 7 10.5l4.4-4.8" fill="none" stroke="var(--surface)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
    {:else if state === 'failed'}
      <circle cx="8" cy="8" r="7.5" fill="currentColor" />
      <path d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2" stroke="var(--surface)" stroke-width="1.7" stroke-linecap="round" />
    {:else if state === 'active'}
      <circle cx="8" cy="8" r="6.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="1.8 2.4" />
      <circle cx="8" cy="8" r="3" fill="currentColor" />
    {:else}
      <circle cx="8" cy="8" r="6.8" fill="none" stroke="currentColor" stroke-width="1.4" />
    {/if}
  </svg>
{/snippet}

<div class="layer" use:portal>
  <div class="backdrop" onclick={onclose} aria-hidden="true"></div>
  <div class="sheet" bind:this={sheetEl} role="dialog" aria-modal="true" aria-label="Mode" tabindex="-1" data-testid="mode-sheet">
    <header>
      <span></span>
      <h2>Mode</h2>
      <button type="button" class="close" aria-label="Close" data-testid="mode-close" onclick={onclose}>
        <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2 2 12" /></svg>
      </button>
    </header>

    <div class="body">
      <section>
        <h3>How your home is run</h3>
        <div class="group">
          {@render choice('Plan', modeHelp(planInfo), onPlan, pending !== null && isPlan(pending), 'plan', () => plan.usePlan())}
          <!-- The plan's own settings stay in place whatever runs, so the
               list never changes length under the finger. -->
          <div class="item">
            <StyleScale {plan} {moved} testid="mode-style-scale" />
          </div>
          <label class="item switch" class:off={!canSet || plan.prefs === null || !onPlan}>
            <span>Let the battery sell to the grid when it pays</span>
            <input
              type="checkbox"
              role="switch"
              checked={plan.shownExport}
              disabled={!canSet || plan.prefs === null || !onPlan}
              data-testid="mode-sells"
              onchange={(e) => void plan.setExport(e.currentTarget.checked)}
            />
          </label>
        </div>
      </section>

      {#if plan.manualModes.length > 0}
        <section>
          <h3>Manual</h3>
          <div class="group">
            {#each plan.manualModes as m (m.key)}
              {@render choice(modeName(m.key, m.label), modeHelp(m), ticked === m.key, pending === m.key, m.key, () => plan.setMode(m.key))}
            {/each}
          </div>
          <p class="footer">A manual mode runs until you choose another.</p>
        </section>
      {/if}
    </div>

    <!-- Held at the height of the longest receipt, so nothing above moves
         when one arrives. -->
    <div class="receipt" aria-live="polite" data-testid="mode-receipt">
      {#if plan.outcome}
        {@const o = plan.outcome}
        <div class="marks">
          {#each MARK_WORDS as [word, k] (k)}
            <span class="step" data-state={o[k]}>{@render mark(o[k])}{RECEIPT_WORDS[word]}</span>
          {/each}
        </div>
        <p class="said" data-tone={o.tone}>{o.text}</p>
      {:else if !plan.connected}
        <p class="said">{RECEIPT_WORDS.waitingForBox}</p>
      {/if}
    </div>
  </div>
</div>

<style>
  .layer {
    position: relative;
    z-index: var(--z-overlay);
  }

  .backdrop {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    z-index: var(--z-overlay);
  }

  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: var(--z-sheet);
    max-width: 34rem;
    max-height: 92dvh;
    margin-inline: auto;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border-top: 1px solid var(--line);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    outline: none;
  }

  header {
    display: grid;
    grid-template-columns: 44px 1fr 44px;
    align-items: center;
    padding: var(--space-3) var(--space-3) var(--space-2);
  }

  h2 {
    text-align: center;
    font-size: 17px;
    font-weight: 600;
    color: var(--fg);
  }

  .close {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    min-height: 0;
    justify-self: end;
    border-radius: 50%;
    background: var(--surface-elevated);
  }

  .close svg {
    width: 12px;
    height: 12px;
    stroke: var(--fg);
    stroke-width: 1.8;
    stroke-linecap: round;
  }

  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding: var(--space-2) var(--space-4) var(--space-4);
  }

  h3 {
    padding: 0 var(--space-4) var(--space-2);
    font-size: 15px;
    font-weight: 600;
    color: var(--fg-dim);
  }

  .group {
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
    overflow: hidden;
  }

  .group > :global(* + *) {
    border-top: 1px solid var(--line-soft);
  }

  .choice {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    width: 100%;
    min-height: 56px;
    padding: var(--space-3) var(--space-4);
    text-align: left;
    color: var(--fg);
  }

  .choice:disabled {
    cursor: default;
    opacity: 0.45;
  }

  .words {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .title {
    font-size: 16px;
    font-weight: 600;
  }

  .help {
    font-size: 13px;
    line-height: 1.35;
    color: var(--fg-dim);
  }

  .tick {
    flex: none;
    width: 22px;
    height: 22px;
    margin-top: 1px;
    color: var(--fg-muted);
  }

  .tick.selected,
  .tick.waiting {
    color: var(--fg);
  }

  .tick.waiting {
    animation: turn 1.6s linear infinite;
  }

  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tick.waiting {
      animation: none;
    }
  }

  .item {
    padding: var(--space-3) var(--space-4);
  }

  .switch {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: 56px;
    font-size: 16px;
    line-height: 1.3;
    color: var(--fg);
    cursor: pointer;
  }

  .switch span {
    flex: 1;
  }

  .switch.off {
    cursor: default;
  }

  .switch.off span {
    opacity: 0.45;
  }

  /* On is a state: the live green, where ink under a light knob reads as off. */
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
    background: var(--fg);
    transition: transform var(--motion-base) var(--ease);
  }

  input[role='switch']:checked {
    background: var(--live);
  }

  input[role='switch']:checked::after {
    transform: translateX(20px);
    background: var(--surface-raised);
  }

  input[role='switch']:disabled {
    opacity: 0.45;
  }

  .footer {
    padding: var(--space-2) var(--space-4) 0;
    font-size: 13px;
    color: var(--fg-dim);
  }

  .receipt {
    flex: none;
    min-height: 64px;
    padding: var(--space-3) calc(var(--space-4) + var(--space-3)) calc(var(--space-3) + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--line-soft);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .marks {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
  }

  .step {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg);
  }

  .step[data-state='waiting'] {
    color: var(--fg-muted);
  }

  .mark {
    width: 14px;
    height: 14px;
  }

  .step[data-state='done'] .mark {
    color: var(--live);
  }

  .step[data-state='failed'] .mark {
    color: var(--alarm);
  }

  .step[data-state='waiting'] .mark {
    color: var(--fg-muted);
  }

  .said {
    font-size: 13px;
    font-weight: 500;
    color: var(--fg-dim);
  }

  .said[data-tone='done'] {
    color: var(--live);
  }

  .said[data-tone='warning'],
  .said[data-tone='failed'] {
    color: var(--alarm);
  }

  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
