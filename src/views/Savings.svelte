<!--
  What the home saved, as the box counted it: the iPhone's SavingsView.

  The money saved against a home with no solar and no battery as the hero,
  a bar per day, Day · Week · Month under it. A finger on a bar gives the
  hero that day, and the two lines over the chart what it cost. Every figure
  is the box's; the app adds nothing up.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import {
    householdZone,
    monthDays,
    savingsGlance,
    SAVINGS_PERIODS,
    type SavingsPeriod,
  } from '$lib/format/savings-glance'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import type { SavingsStore } from '$lib/state/savings.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    savings: SavingsStore
    nowMs: number
    currency: string
    active: boolean
    onback: () => void
  }

  let { site, savings, nowMs, currency, active, onback }: Props = $props()

  // The last choice on this phone: a convenience, so a failure to read or
  // write it costs nothing but the default.
  const KEY = 'ftw.savings.period'
  function remembered(): SavingsPeriod {
    try {
      const v = localStorage.getItem(KEY)
      return v === 'week' || v === 'month' ? v : 'day'
    } catch {
      return 'day'
    }
  }

  let period = $state<SavingsPeriod>(remembered())
  let scrub = $state<number | null>(null)

  function choose(next: SavingsPeriod): void {
    period = next
    scrub = null
    try {
      localStorage.setItem(KEY, next)
    } catch {
      // Private window or blocked storage: the choice holds for this visit.
    }
  }

  // The month so far, asked only while this page is open; the week comes
  // with History's own ask.
  const zone = $derived(householdZone(savings.week?.answer.tz ?? savings.month?.answer.tz ?? null))
  const days = $derived(monthDays(nowMs, zone))
  askWhenLive(
    untrack(() => site),
    () =>
      active && site.session.caps.has(CAP_API_PASSTHROUGH)
        ? `savings ${days} ${Math.floor(nowMs / 900_000)}`
        : null,
    () => savings.load('month', days)
  )

  const glance = $derived(
    savingsGlance(period, period === 'month' ? savings.month : savings.week, savings.problem, nowMs, currency)
  )
  const chart = $derived(glance.chart)
  const reading = $derived((scrub !== null ? chart.readings[scrub] : null) ?? glance.reading)
  const count = $derived(chart.values.length)
  const span = $derived(chart.upper - chart.lower || 1)
  const zeroAt = $derived(chart.upper / span)
  /** A week's bars stand apart; a month's fill more of their day. */
  const share = $derived(count <= 7 ? 0.56 : 0.7)

  // ---- The finger ---------------------------------------------------------

  let plot = $state<HTMLElement | null>(null)
  let plotWidth = $state(0)
  let down = false

  function indexAt(clientX: number): number | null {
    if (!plot || count === 0) return null
    const r = plot.getBoundingClientRect()
    const i = Math.floor(((clientX - r.left) / Math.max(1, r.width)) * count)
    return Math.min(count - 1, Math.max(0, i))
  }

  function onpointerdown(e: PointerEvent): void {
    down = true
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    scrub = indexAt(e.clientX)
  }

  function onpointermove(e: PointerEvent): void {
    if (down) scrub = indexAt(e.clientX)
  }

  function lift(): void {
    down = false
    scrub = null
  }

  function onkeydown(e: KeyboardEvent): void {
    if (count === 0) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      const step = e.key === 'ArrowLeft' ? -1 : 1
      scrub = Math.min(count - 1, Math.max(0, (scrub ?? count) + step))
    } else if (e.key === 'Escape') {
      scrub = null
    }
  }

  /** A bar's ink: the day under the finger, or the Day view's day, in full;
   *  the week behind it dim; a day the box priced only in part fainter. */
  function inkOf(i: number): number {
    const lit = scrub ?? chart.focus
    if (lit !== null) return i === lit ? 1 : 0.2
    return chart.partial.includes(i) ? 0.3 : 0.55
  }

  /** Roughly how wide a mono label is, so neighbours never overlap. */
  const CHAR_W = 6.6

  // TODAY first, then each day that has room.
  const labels = $derived.by(() => {
    if (count === 0 || plotWidth === 0) return []
    const slot = plotWidth / count
    const taken: [number, number][] = []
    const out: { index: number; text: string; first: boolean; x: number }[] = []
    for (const label of [...chart.labels].sort((a, b) => Number(b.first) - Number(a.first))) {
      const w = label.text.length * CHAR_W
      const mid = slot * (label.index + 0.5)
      const left = Math.min(Math.max(0, mid - w / 2), Math.max(0, plotWidth - w))
      const span: [number, number] = [left - 4, left + w + 4]
      if (taken.some(([a, b]) => a < span[1] && span[0] < b)) continue
      taken.push(span)
      out.push({ ...label, x: left })
    }
    return out
  })

  const tag = $derived.by(() => {
    if (scrub === null || count === 0 || plotWidth === 0) return null
    const text = chart.tags[scrub] ?? ''
    const w = text.length * CHAR_W + 8
    const mid = (plotWidth / count) * (scrub + 0.5)
    return { text, x: Math.min(Math.max(0, mid - w / 2), Math.max(0, plotWidth - w)) }
  })
</script>

<section class="savings">
  <header>
    <button type="button" class="back" onclick={onback}>
      <svg viewBox="0 0 8 14" aria-hidden="true">
        <path d="M6.5 1.5 1.5 7l5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      History
    </button>
    <h2>Savings</h2>
  </header>

  <div class="hero" class:held={glance.placeholder} aria-live="polite">
    <p class="figure-line">
      <span class="figure" class:quiet={!reading.known}>{reading.figure}</span>
      <span class="unit">{reading.unit}</span>
    </p>
    <p class="word-line">
      <span class="word">{reading.word}</span>
      {#if reading.kicker}<span class="kicker">{reading.kicker}</span>{/if}
    </p>
    <!-- Two lines held open, so the page never moves under a finger. -->
    <p class="readout">
      {#each reading.lines as line, i (i)}<span class:redacted={glance.placeholder}>{line}</span>{/each}
    </p>
  </div>

  <div
    class="chart"
    role="slider"
    tabindex="0"
    aria-label="Savings by day"
    aria-valuemin={0}
    aria-valuemax={Math.max(0, count - 1)}
    aria-valuenow={scrub ?? Math.max(0, count - 1)}
    aria-valuetext={scrub !== null ? chart.tags[scrub] : reading.word}
    {onpointerdown}
    {onpointermove}
    onpointerup={lift}
    onpointercancel={lift}
    onlostpointercapture={lift}
    {onkeydown}
    onblur={() => (scrub = null)}
  >
    <div class="tag-band">
      {#if tag}<span class="tag" style:left="{tag.x}px">{tag.text}</span>{/if}
    </div>
    <div class="frame">
      <div class="plot" bind:this={plot} bind:clientWidth={plotWidth}>
        {#if count > 0}
          <span class="rule" style:top="0"></span>
          {#if chart.bottom}<span class="rule" style:top="100%"></span>{/if}
          <span class="zero" style:top="{zeroAt * 100}%"></span>
          {#each chart.values as value, i (i)}
            {#if i !== chart.today}
              {@const left = ((i + (1 - share) / 2) / count) * 100}
              {@const width = (share / count) * 100}
              {#if value === null}
                <span class="stub" style:left="{left}%" style:width="{width}%" style:top="{zeroAt * 100}%"></span>
              {:else}
                <span
                  class="bar"
                  class:below={value < 0}
                  style:left="{left}%"
                  style:width="{width}%"
                  style:top="{(value >= 0 ? (chart.upper - value) / span : zeroAt) * 100}%"
                  style:height="{(Math.abs(value) / span) * 100}%"
                  style:opacity={inkOf(i)}
                ></span>
              {/if}
            {/if}
          {/each}
        {/if}
      </div>
      <div class="gutter" aria-hidden="true">
        {#if count > 0}
          <span style:top="0">{chart.top}</span>
          {#if chart.bottom}<span style:top="100%">{chart.bottom}</span>{/if}
        {/if}
      </div>
    </div>
    <div class="labels" aria-hidden="true">
      {#each labels as label (label.index)}
        <span class:first={label.first} style:left="{label.x}px">{label.text}</span>
      {/each}
    </div>
  </div>

  <div class="periods" role="group" aria-label="Period">
    {#each SAVINGS_PERIODS as p (p.key)}
      <button type="button" aria-pressed={period === p.key} onclick={() => choose(p.key)}>{p.label}</button>
    {/each}
  </div>

  <p class="footer">{glance.footer || ' '}</p>
</section>

<style>
  .savings {
    display: flex;
    flex-direction: column;
    padding: 0 var(--space-4) var(--space-5);
  }

  header {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
  }

  .back {
    position: absolute;
    left: -6px;
    top: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 6px;
    font-size: 16px;
    color: var(--fg-dim);
  }

  .back svg {
    width: 8px;
    height: 14px;
  }

  h2 {
    font-size: 16px;
    font-weight: 600;
    color: var(--fg);
  }

  .hero {
    margin-top: var(--space-2);
  }

  .figure-line {
    display: flex;
    align-items: baseline;
    gap: 6px;
  }

  .figure {
    font-size: 60px;
    font-weight: 600;
    line-height: 1.05;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }

  .figure.quiet {
    color: var(--fg-muted);
  }

  .unit {
    font-size: 22px;
    font-weight: 500;
    color: var(--fg-dim);
  }

  .word-line {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
  }

  .word {
    font-size: 17px;
    font-weight: 600;
    color: var(--fg-dim);
  }

  .kicker {
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--fg-dim);
  }

  .readout {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    min-height: calc(2 * 1.4em);
    margin-top: var(--space-2);
    font-size: 15px;
    line-height: 1.4;
    color: var(--fg-dim);
    font-variant-numeric: tabular-nums;
  }

  .held .figure,
  .held .unit,
  .held .word,
  .redacted {
    color: transparent;
    background: var(--surface-elevated);
    border-radius: 4px;
  }

  .chart {
    margin-top: var(--space-4);
    touch-action: none;
    outline-offset: 4px;
  }

  .tag-band {
    position: relative;
    height: 23px;
    margin-right: 46px;
  }

  .tag {
    position: absolute;
    top: 0;
    white-space: nowrap;
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--fg);
    background: var(--surface-elevated);
    border-radius: var(--radius-xs);
    padding: 2px 4px;
  }

  /* Tall enough to read a day off, and the page still one screen. */
  .frame {
    display: flex;
    height: clamp(180px, 34dvh, 320px);
  }

  .plot {
    position: relative;
    flex: 1;
  }

  .plot > span {
    position: absolute;
  }

  .rule {
    left: 0;
    right: 0;
    border-top: 1px dotted var(--fg);
    opacity: 0.25;
  }

  .zero {
    left: 0;
    right: 0;
    height: 1px;
    background: var(--fg);
    opacity: 0.35;
  }

  .bar {
    background: var(--fg);
    border-radius: 3px 3px 0 0;
  }

  .bar.below {
    border-radius: 0 0 3px 3px;
  }

  .stub {
    height: 0;
    margin-top: -2px;
    border-top: 2px dotted var(--fg);
    opacity: 0.5;
  }

  .gutter {
    position: relative;
    flex: none;
    width: 46px;
  }

  .gutter span {
    position: absolute;
    left: 4px;
    transform: translateY(-50%);
    font-family: var(--mono);
    font-size: 10px;
    color: var(--fg-muted);
    white-space: nowrap;
  }

  .labels {
    position: relative;
    height: 22px;
    margin-right: 46px;
    margin-top: 8px;
  }

  .labels span {
    position: absolute;
    top: 0;
    font-family: var(--mono);
    font-size: 10px;
    color: var(--fg-muted);
    white-space: nowrap;
  }

  .labels span.first {
    font-weight: 600;
    color: var(--fg-dim);
  }

  .periods {
    display: flex;
    gap: 2px;
    padding: 2px;
    margin-top: var(--space-3);
    background: var(--surface-sunken);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }

  .periods button {
    flex: 1;
    border-radius: var(--radius-xs);
    font-size: 14px;
    font-weight: 500;
    color: var(--fg-dim);
    transition:
      color var(--motion-fast) var(--ease),
      background var(--motion-fast) var(--ease);
  }

  .periods button[aria-pressed='true'] {
    background: var(--surface-elevated);
    color: var(--fg);
  }

  .footer {
    margin-top: var(--space-4);
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 0.06em;
    color: var(--fg-muted);
  }
</style>
