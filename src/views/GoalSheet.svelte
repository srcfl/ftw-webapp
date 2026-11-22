<!--
  The goal: how full, by when, on which days. One Save, one command: the
  car's own goal on a box that keeps cars, the charger's schedule on one
  without. The iPhone's GoalEditor. Nothing is sent before Save, and the
  sheet closes on the box's yes alone; a refusal stays under the values.
-->
<script lang="ts">
  import { goalLine, goalClock, SUGGESTED_GOAL, type Schedule } from '$lib/format/car'
  import { inputMinutes } from '$lib/format/ev'
  import { percent } from '$lib/state/status-line'
  import { portal } from '$lib/ui/portal'
  import type { GoalSave } from '$lib/state/car.svelte'

  interface Props {
    schedule: Schedule | null
    zone?: string | undefined
    save: GoalSave | null
    onsave: (socPct: number, clock: number, recurring: boolean, days: number) => Promise<void>
    onremove: () => Promise<void>
    onclose: () => void
  }

  let { schedule, zone, save, onsave, onremove, onclose }: Props = $props()

  type Days = { kind: 'weekdays' | 'everyDay' | 'weekends' | 'once' } | { kind: 'custom'; mask: number }

  function daysOf(recurring: boolean, mask: number): Days {
    if (!recurring) return { kind: 'once' }
    switch (mask & 0x7f) {
      case 0: case 0x7f: return { kind: 'everyDay' }
      case 0b0011111: return { kind: 'weekdays' }
      case 0b1100000: return { kind: 'weekends' }
      default: return { kind: 'custom', mask: mask & 0x7f }
    }
  }

  function maskOf(d: Days): number {
    switch (d.kind) {
      case 'weekdays': return 0b0011111
      case 'weekends': return 0b1100000
      case 'custom': return d.mask
      default: return 0x7f
    }
  }

  const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  function label(d: Days): string {
    switch (d.kind) {
      case 'weekdays': return 'Weekdays'
      case 'everyDay': return 'Every day'
      case 'weekends': return 'Weekends'
      case 'once': return 'Once'
      case 'custom': return DAY_NAMES.filter((_, i) => d.mask & (1 << i)).join(', ')
    }
  }

  const pad = (n: number) => String(n).padStart(2, '0')
  // Seeded once from the goal as the sheet opens; the sheet's own after that.
  const start = (() => {
    const clock = schedule ? goalClock(schedule, Date.now(), zone) : SUGGESTED_GOAL.clock
    return {
      socPct: schedule ? (schedule.finishAtVehicleLimit ? 100 : (schedule.socPct ?? 80)) : SUGGESTED_GOAL.socPct,
      time: `${pad(Math.floor(clock / 60))}:${pad(clock % 60)}`,
      days: schedule ? daysOf(schedule.recurring, schedule.days) : ({ kind: 'weekdays' } as Days),
    }
  })()
  let socPct = $state(start.socPct)
  let time = $state(start.time)
  let days = $state<Days>(start.days)
  let busy = $state(false)

  const choices = $derived<Days[]>([
    ...(days.kind === 'custom' ? [days] : []),
    { kind: 'weekdays' },
    { kind: 'everyDay' },
    { kind: 'weekends' },
    { kind: 'once' },
  ])
  const clock = $derived(inputMinutes(time))
  const preview = $derived(
    clock === null
      ? ''
      : goalLine({ socPct, timeOfDayMin: clock, timeOfDayMinUtc: 0, recurring: days.kind !== 'once', days: days.kind === 'everyDay' ? 0 : maskOf(days) })
  )
  const failure = $derived(!busy && save?.kind === 'failed' ? save.help : null)

  async function onSave() {
    if (busy || clock === null) return
    busy = true
    await onsave(socPct, clock, days.kind !== 'once', maskOf(days))
    busy = false
    if (save?.kind === 'saved') onclose()
  }

  async function onRemove() {
    if (busy) return
    busy = true
    await onremove()
    busy = false
    if (save?.kind === 'removed') onclose()
  }

  let sheet = $state<HTMLElement | null>(null)
  $effect(() => {
    const previous = document.activeElement
    sheet?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  })

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onclose()
  }
</script>

<svelte:window {onkeydown} />

<div class="layer" use:portal>
  <div class="backdrop" onclick={onclose} aria-hidden="true"></div>
  <div class="sheet" bind:this={sheet} role="dialog" aria-modal="true" aria-label="Goal" tabindex="-1">
    <header>
      <button type="button" class="bar-button" onclick={onclose}>Cancel</button>
      <h2>Goal</h2>
      <button type="button" class="bar-button strong" disabled={busy || clock === null} onclick={() => void onSave()}>
        {busy && save?.kind === 'saving' ? 'Saving…' : 'Save'}
      </button>
    </header>

    <section>
      <h3>Charge to</h3>
      <div class="field stepper">
        <span class="figure">{percent(socPct)}</span>
        <span class="steps">
          <button type="button" aria-label="Five percent less" disabled={socPct <= 10} onclick={() => (socPct = Math.max(10, socPct - 5))}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" /></svg>
          </button>
          <button type="button" aria-label="Five percent more" disabled={socPct >= 100} onclick={() => (socPct = Math.min(100, socPct + 5))}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M8 3v10" /></svg>
          </button>
        </span>
      </div>
    </section>

    <section>
      <h3>Ready by</h3>
      <label class="field time">
        <span class="sr-only">Ready by</span>
        <input type="time" bind:value={time} />
      </label>
    </section>

    <section>
      <h3>Repeat</h3>
      <div class="field list" role="radiogroup" aria-label="Repeat">
        {#each choices as d (label(d))}
          <button
            type="button"
            role="radio"
            aria-checked={label(d) === label(days)}
            onclick={() => (days = d)}
          >
            <span>{label(d)}</span>
            {#if label(d) === label(days)}
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5" /></svg>
            {/if}
          </button>
        {/each}
      </div>
    </section>

    <section class="field said">
      <p class="preview">{preview}</p>
      {#if failure}<p class="failure" role="alert">{failure}</p>{/if}
    </section>

    {#if schedule}
      <button type="button" class="field remove" disabled={busy} onclick={() => void onRemove()}>Remove goal</button>
    {/if}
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
    max-width: 34rem;
    margin-inline: auto;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: var(--z-sheet);
    max-height: 92dvh;
    overflow-y: auto;
    overscroll-behavior: contain;
    background: var(--surface);
    border-top: 1px solid var(--line);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    padding: var(--space-3) var(--space-4) calc(var(--space-5) + env(safe-area-inset-bottom, 0px));
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    outline: none;
  }

  header {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    min-height: 44px;
  }

  h2 {
    font-size: 17px;
    font-weight: 600;
  }

  .bar-button {
    justify-self: start;
    min-height: 44px;
    font-size: 16px;
    color: var(--fg-dim);
  }

  .bar-button.strong {
    justify-self: end;
    font-weight: 600;
    color: var(--fg);
  }

  .bar-button:disabled {
    opacity: 0.45;
  }

  h3 {
    padding: 0 var(--space-4) 6px;
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--fg-muted);
  }

  .field {
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
  }

  .stepper {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 56px;
    padding: 6px 12px 6px 16px;
  }

  .figure {
    font-family: var(--sans);
    font-size: 22px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .steps {
    display: flex;
    border-radius: var(--radius-pill);
    background: var(--surface-elevated);
  }

  .steps button {
    display: grid;
    place-items: center;
    width: 48px;
    height: 34px;
    color: var(--fg);
  }

  .steps button:disabled {
    color: var(--fg-muted);
  }

  .steps svg,
  .list svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .time {
    display: block;
    padding: 6px 16px;
  }

  .time input {
    width: 100%;
    min-height: 44px;
    border: 0;
    background: none;
    color: var(--fg);
    font-family: var(--sans);
    font-size: 22px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color-scheme: inherit;
  }

  .list {
    display: grid;
    overflow: hidden;
  }

  .list button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 48px;
    padding: 0 16px;
    font-size: 16px;
    color: var(--fg);
    text-align: left;
  }

  .list button + button {
    border-top: 1px solid var(--line-soft);
  }

  .said {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px 16px;
    font-size: 15px;
  }

  .preview {
    color: var(--fg-dim);
  }

  .failure {
    color: var(--alarm);
  }

  .remove {
    min-height: 48px;
    font-size: 16px;
    color: var(--alarm);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
