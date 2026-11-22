<!--
  The planning style as one control with five stops, very careful at the
  left and very bold at the right. The iPhone's StyleScale.

  A finger or the mouse moves the thumb from stop to stop; the style's name
  and its line under it follow the thumb; one command goes on release, and
  only when the stop changed. The arrow keys step it a style at a time, each
  step one command. Before the box has said a style there is no thumb; it
  rests while a manual mode runs and while a change is on its way. The
  receipt is the sheet's, or the mode row's.
-->
<script lang="ts">
  import { PLAN_STYLES, styleForK } from '$lib/format/plan-prefs'
  import { isPlan, styleFraction, styleStop } from '$lib/format/mode-words'
  import type { PlanStore } from '$lib/state/plan.svelte'

  interface Props {
    plan: PlanStore
    /** "New plan 16:53: …", after a change, until the next plan. */
    moved?: string | null
    testid?: string
  }

  let { plan, moved = null, testid = 'style-scale' }: Props = $props()

  const THUMB = 28
  const INSET = THUMB / 2 + 2

  /** The stop under the finger. */
  let held = $state<number | null>(null)
  /** The stop let go on, until the box has answered. */
  let asked = $state<number | null>(null)

  const boxStop = $derived(plan.prefs ? PLAN_STYLES.indexOf(styleForK(plan.prefs.safetyK).style) : null)
  const stop = $derived(held ?? asked ?? boxStop)

  /** A change can go: the box has spoken, the plan runs, nothing else is on its way. */
  const live = $derived(
    plan.canControl && plan.heardFromBox && plan.connected && !plan.sending && plan.prefs !== null && isPlan(plan.shownMode),
  )

  let track = $state<HTMLDivElement | null>(null)
  let pointer: number | null = null

  function stopAt(clientX: number): number {
    const el = track
    if (!el) return 2
    const r = el.getBoundingClientRect()
    if (r.width <= 2 * INSET) return 2
    return styleStop((clientX - r.left - INSET) / (r.width - 2 * INSET))
  }

  function down(e: PointerEvent) {
    if (!live || e.button !== 0) return
    pointer = e.pointerId
    try { track?.setPointerCapture(e.pointerId) } catch { /* a finger the page lost */ }
    held = stopAt(e.clientX)
  }

  function move(e: PointerEvent) {
    if (pointer !== e.pointerId) return
    held = stopAt(e.clientX)
  }

  /** One command, on release, when the stop changed. */
  function up(e: PointerEvent) {
    if (pointer !== e.pointerId) return
    pointer = null
    const h = held
    held = null
    if (h === null || h === boxStop || e.type === 'pointercancel') return
    send(h)
  }

  function send(i: number) {
    asked = i
    void plan.setStyle(PLAN_STYLES[i]!.k).finally(() => (asked = null))
  }

  function key(e: KeyboardEvent) {
    if (!live || stop === null) return
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const to = stop + step
    if (to >= 0 && to < PLAN_STYLES.length) send(to)
  }

  const current = $derived(stop === null ? null : PLAN_STYLES[stop]!)
</script>

<div class="scale" class:resting={!live && !plan.sending} data-testid={testid}>
  <div class="ends" aria-hidden="true"><span>← CAREFUL</span><span>BOLD →</span></div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="track"
    bind:this={track}
    role="slider"
    tabindex={live ? 0 : -1}
    aria-label="Planning style"
    aria-valuemin={0}
    aria-valuemax={PLAN_STYLES.length - 1}
    aria-valuenow={stop ?? undefined}
    aria-valuetext={current ? `${current.name}. ${current.text}` : undefined}
    aria-disabled={!live}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onkeydown={key}
  >
    <span class="groove"></span>
    {#each PLAN_STYLES as s, i (s.key)}
      <span class="dot" class:on={i === stop} style:left="calc({INSET}px + (100% - {2 * INSET}px) * {styleFraction(i)})"></span>
    {/each}
    {#if stop !== null}
      <span class="thumb" style:left="calc({INSET}px + (100% - {2 * INSET}px) * {styleFraction(stop)})"></span>
    {/if}
  </div>
  <!-- The room the longest of the five takes, so nothing under it moves. -->
  <p class="caption">
    {#each PLAN_STYLES as s (s.key)}
      <span class="line" class:shown={current?.key === s.key} aria-hidden={current?.key !== s.key}>
        <strong>{s.name}</strong> · {s.brief}
      </span>
    {/each}
  </p>
  {#if moved}<p class="moved" data-testid="style-moved">{moved}</p>{/if}
</div>

<style>
  .scale {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .resting .track,
  .resting .ends,
  .resting .caption {
    opacity: 0.55;
  }

  .ends {
    display: flex;
    justify-content: space-between;
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 500;
    letter-spacing: 0.05em;
    color: var(--fg-muted);
  }

  .track {
    position: relative;
    height: 32px;
    /* Up and down scroll the page; sideways moves the thumb. */
    touch-action: pan-y;
    cursor: pointer;
    outline: none;
  }

  .track[aria-disabled='true'] {
    cursor: default;
  }

  .track:focus-visible .thumb {
    box-shadow: 0 0 0 3px var(--line);
  }

  .groove {
    position: absolute;
    left: 16px;
    right: 16px;
    top: 14px;
    height: 4px;
    border-radius: 2px;
    background: color-mix(in oklab, var(--fg-muted) 35%, transparent);
  }

  .dot,
  .thumb {
    position: absolute;
    top: 50%;
    border-radius: 50%;
    transform: translate(-50%, -50%);
  }

  .dot {
    width: 6px;
    height: 6px;
    background: var(--fg-muted);
  }

  .dot.on {
    background: var(--fg);
  }

  .thumb {
    width: 28px;
    height: 28px;
    background: var(--fg);
    box-shadow: 0 1px 3px oklch(0 0 0 / 0.25);
    transition: left var(--motion-slow) var(--ease);
  }

  .caption {
    display: grid;
    font-size: 15px;
    line-height: 1.35;
    color: var(--fg-dim);
  }

  .line {
    grid-area: 1 / 1;
    visibility: hidden;
    opacity: 0;
    transition: opacity var(--motion-fast) var(--ease);
  }

  .line.shown {
    visibility: visible;
    opacity: 1;
    transition-delay: 80ms;
  }

  strong {
    font-weight: 600;
    color: var(--fg);
  }

  .moved {
    font-size: 13px;
    font-weight: 500;
    color: var(--fg);
  }
</style>
