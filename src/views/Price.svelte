<!--
  The electricity price, pushed over the tab it was opened from: Now's strip,
  History's price row or the Plan tab. The iPhone's PriceView.

  What power costs now as the hero, "Now · SE3" under it, the choice of
  price as a menu over the chart, then the next 24 hours as a bar per slot
  in the colour of what the plan does then, and a line per run of the plan
  under it. One page, no cards.

  A finger that rests reads a slot: the hero takes its price and time, and
  the two lines over the chart say what the plan does then. Two fingers read
  the average between them. A finger that moves first moves the chart
  through time, two days back and a day ahead; "Today" brings it back.
  Opened from History, it opens on today midnight to midnight.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { PlanStore } from '$lib/state/plan.svelte'
  import { watchCharging } from '$lib/state/charging-watch'
  import { priceShown } from '$lib/state/price-shown.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'
  import type { PriceSlot, Prices } from '$lib/protocol/messages'
  import type { WireLoadpoint } from '$lib/format/ev'
  import { carPlans, livePlanEntry, mpcActions } from '$lib/format/plan-entry'
  import { callBox } from '$lib/state/box-api'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import { PRICE_LABEL, PRICE_SHOWN_WORDS, applyChoice, includedWords, priceKind } from '$lib/format/price-shown'
  import { PRICE_WORDS, buildPriceChart, isEmpty, meanOf, priceFigure, spanWhen } from '$lib/format/price-chart'
  import { fill } from '$lib/format/plan-glance'
  import {
    drawnWindow, following, moved, startOfDay, todayWindow, windowLabel, type TimelineWindow,
  } from '$lib/format/timeline-window'
  import { ZoneClock } from '$lib/format/zone-clock'
  import PriceBars, { HUE } from '$lib/ui/PriceBars.svelte'

  interface Props {
    site: SiteStore
    /** Open on today, midnight to midnight, as History's row asks; else
     *  from the slot now is in. */
    today?: boolean
    active?: boolean
  }

  let { site, today = false, active = true }: Props = $props()

  const CAP_PRICE_SPOT = 'price.spot'
  const HOUR_MS = 3_600_000
  const DAY_MS = 24 * HOUR_MS
  const PRICE_PUBLISH_HOUR = 14
  /** Still trying, and not yet failed: the freshness band's "reaching". */
  const REACHING = new Set(['idle', 'handshaking', 'subscribing', 'failed', 'booting'])

  const clock = new ZoneClock()

  // The page marks the minute, not the second.
  let nowMs = $state(Date.now())
  onMount(() => {
    const t = setInterval(() => (nowMs = Date.now()), 30_000)
    return () => clearInterval(t)
  })
  const minuteMs = $derived(Math.floor(nowMs / 60_000) * 60_000)
  const midnight = $derived(startOfDay(minuteMs, clock))
  const visible = $derived(active && site.documentVisible)
  const hasPrices = $derived(site.session.caps.has(CAP_PRICE_SPOT))

  // ---- The window ---------------------------------------------------------------

  /** The window a finger left; null leaves the chart where it opened. */
  let window = $state<TimelineWindow | null>(null)
  /** The window one move started from, so every step of it moves that one. */
  let panBase: TimelineWindow | null = null
  const opened = $derived(today ? todayWindow(minuteMs, clock) : null)
  /** The window drawn, carried along with now while now is in it. */
  const shown = $derived.by(() => {
    const w = window ?? opened
    return w ? following(w, minuteMs, clock) : null
  })

  // ---- Prices -------------------------------------------------------------------

  /** Today and tomorrow, as Now asks for them; the days behind once a finger
   *  takes the chart there. */
  let ahead = $state.raw<(Prices & { fromMs: number }) | null>(null)
  let behind = $state.raw<(Prices & { fromMs: number }) | null>(null)

  const epoch = $derived(`${midnight}/${clock.wall(minuteMs).hour >= PRICE_PUBLISH_HOUR ? 'published' : 'pending'}`)
  askWhenLive(
    untrack(() => site),
    () => (visible && hasPrices ? `price ahead ${epoch}` : null),
    async () => {
      const fromMs = midnight
      const wire = await site.prices({ fromMs, toMs: fromMs + 2 * DAY_MS })
      priceShown.heard(wire)
      ahead = { ...wire, fromMs }
    },
  )
  askWhenLive(
    untrack(() => site),
    () => (visible && hasPrices && shown !== null && shown.fromMs < midnight ? `price behind ${midnight}` : null),
    async () => {
      const fromMs = midnight - 2 * DAY_MS
      const wire = await site.prices({ fromMs, toMs: midnight })
      behind = { ...wire, fromMs }
    },
  )

  const choice = $derived(priceShown.choice)
  const kind = $derived(priceKind(choice, ahead?.vatPermille))

  /** Every slot held around the window, in the price this device shows. */
  const slots = $derived.by(() => {
    if (!ahead) return []
    const from = (shown?.fromMs ?? minuteMs) - HOUR_MS
    const to = (shown?.toMs ?? minuteMs + DAY_MS) + HOUR_MS
    const byStart = new Map<number, PriceSlot>()
    for (const answer of [behind, ahead]) {
      if (!answer) continue
      for (const s of applyChoice(answer.slots, choice, answer.vatPermille)) {
        if (s.startMs + s.durationMs > from && s.startMs < to) byStart.set(s.startMs, s)
      }
    }
    return [...byStart.values()].sort((a, b) => a.startMs - b.startMs)
  })

  // ---- The plan, for the bars' colours ---------------------------------------------

  const plan = new PlanStore(untrack(() => site))
  onDestroy(() => plan.destroy())
  const quarter = $derived(Math.floor(minuteMs / (15 * 60_000)))
  askWhenLive(untrack(() => site), () => (visible ? `plan ${plan.want} ${quarter}` : null), () => plan.load())

  type Charger = WireLoadpoint & { target_time?: unknown }
  let chargers = $state.raw<Charger[]>([])
  let chargersKey = ''
  $effect(() => {
    if (!visible) return
    return watchCharging(untrack(() => site), (snap) => {
      if (!snap.wire) return
      const key = JSON.stringify(snap.wire.map((w: Charger) => [w.id, w.plan_windows, w.plan_pending, w.plan_outdated, w.target_soc, w.target_soc_pct, w.schedule]))
      if (key === chargersKey) return
      chargersKey = key
      chargers = snap.wire
    })
  })

  // A box older than charge windows on its chargers has them in the
  // planner's own document, as Now's strip reads it.
  let actions = $state.raw<unknown[]>([])
  const docWanted = $derived.by(() => {
    const p = plan.plan
    if (!visible || !p || !site.session.caps.has(CAP_API_PASSTHROUGH)) return null
    const windows = chargers.every((lp) => Array.isArray(lp.plan_windows) || lp.plan_pending === true || lp.plan_outdated === true)
    return windows ? null : `doc ${p.rev} ${quarter}`
  })
  askWhenLive(untrack(() => site), () => docWanted, async () => {
    try {
      actions = mpcActions(await callBox<unknown>(site, { method: 'GET', path: '/api/mpc/plan' }))
    } catch {
      actions = []
    }
  })

  // A plan from a box out of reach may have changed since: the bars go back
  // to ink rather than show what may no longer happen.
  const away = $derived(
    !(site.carrier === 'relay' || site.carrier === 'webrtc' || site.carrier === 'tunnel') && !REACHING.has(site.session.phase),
  )
  const sessionPlan = $derived(plan.plan)
  const entry = $derived(
    sessionPlan && !sessionPlan.stale && !away
      ? livePlanEntry({ plan: sessionPlan, cars: carPlans(chargers, actions), currency: ahead?.currency ?? null })
      : null,
  )

  // ---- The chart ------------------------------------------------------------------

  const span = $derived(shown ? shown.toMs - shown.fromMs : DAY_MS)
  const chart = $derived(buildPriceChart(slots, {
    currency: ahead?.currency || 'SEK',
    nowMs: minuteMs,
    fromMs: shown?.fromMs ?? null,
    spanMs: span,
    everyHours: span <= 30 * HOUR_MS ? 3 : span <= 60 * HOUR_MS ? 6 : 12,
    plan: entry,
    clock,
  }))
  const empty = $derived(isEmpty(chart))
  /** The window as the chart draws it, so a finger takes it from exactly there. */
  const drawn = $derived(shown ?? drawnWindow(chart.grid.firstMs, chart.grid.toMs, minuteMs))

  function pan(anchor: number, destination: number, began: boolean) {
    if (began || !panBase) panBase = drawn
    window = moved(panBase, anchor, destination, minuteMs)
  }

  function backToToday() {
    window = todayWindow(minuteMs, clock)
  }

  // ---- What a finger reads ----------------------------------------------------------

  let index = $state<number | null>(null)
  let held = $state<[number, number] | null>(null)

  const spanMean = $derived(held ? meanOf(chart, held[0], held[1]) : null)
  const at = $derived(index ?? (held === null ? chart.nowIndex : null))
  /** A window with no now in it gives its own average at rest, and says so. */
  const dayMean = $derived(at === null && held === null && chart.meanMinor !== null ? chart.meanText : null)
  const priced = $derived(spanMean !== null || dayMean !== null || (at !== null && chart.minor[at] !== null))
  const figure = $derived(
    spanMean !== null ? priceFigure(spanMean, chart.currency) : at !== null ? chart.figure[at]! : dayMean ?? '—',
  )
  const zone = $derived(ahead?.zone ?? '')
  const resting = $derived(
    dayMean !== null
      ? fill(PRICE_WORDS.dayAverage, windowLabel(drawn, minuteMs, clock))
      : zone ? fill(PRICE_WORDS.nowIn, zone) : PRICE_WORDS.nowAlone,
  )
  const word = $derived(held ? spanWhen(chart, held[0], held[1]) : index !== null ? chart.when[index]! : resting)

  const included = $derived(includedWords(kind, slots))
  const readout = $derived.by(() => {
    if (held) {
      if (spanMean === null) return included
      const average = fill(PRICE_WORDS.averageOf, `${priceFigure(spanMean, chart.currency)} ${chart.unit}`)
      return spanMean < 0 ? `${PRICE_WORDS.paid} · ${average}` : average
    }
    if (index === null) return null
    const doing = chart.doing[index]
    if (doing) return doing
    return entry ? PRICE_WORDS.nothingPlanned : included
  })

  // ---- The choice of price, over the chart ----------------------------------------------

  let menuOpen = $state(false)
  let menuEl = $state<HTMLDivElement | null>(null)
  $effect(() => {
    if (!menuOpen) return
    const outside = (e: PointerEvent) => {
      if (menuEl && !menuEl.contains(e.target as Node)) menuOpen = false
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') menuOpen = false
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', esc)
    }
  })
  $effect(() => {
    if (index !== null || held !== null) menuOpen = false
  })

  function toggle(which: 'fees' | 'vat') {
    if (which === 'fees') priceShown.setFees(!priceShown.fees)
    else priceShown.setVat(!priceShown.vat)
    menuOpen = false
  }

  const unitWord = $derived(` ${chart.unitLabel.toUpperCase()}`)
</script>

<section class="price-page">
  {#if !ahead}
    <p class="reading">{PRICE_WORDS.reading}</p>
  {:else}
    <div class="hero">
      <p class="figure-row">
        <span class="figure" class:quiet={!priced}>{figure}</span>
        <span class="unit">{chart.unit}</span>
      </p>
      <p class="word">{word}</p>
      {#if shown && !shown.isToday}
        <button type="button" class="today" onclick={backToToday}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3 2.5 6.5 6 10M3 6.5h6.5a4 4 0 0 1 0 8H8" /></svg>
          {PRICE_WORDS.today}
        </button>
      {/if}
    </div>

    {#if !empty}
      <div class="readout">
        <span class="read" aria-live="polite">{readout ?? ' '}</span>
        {#if readout === null}
          <div class="choice" bind:this={menuEl}>
            <button
              type="button"
              class="choice-button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="{PRICE_SHOWN_WORDS.title}: {PRICE_LABEL[kind]}"
              onclick={() => (menuOpen = !menuOpen)}
            >
              <span>{PRICE_LABEL[kind]}</span>
              <svg viewBox="0 0 10 14" aria-hidden="true"><path d="m2 5 3-3 3 3M2 9l3 3 3-3" /></svg>
            </button>
            {#if menuOpen}
              <div class="menu" role="menu">
                <button type="button" role="menuitemcheckbox" aria-checked={priceShown.fees} onclick={() => toggle('fees')}>
                  <span class="check">{priceShown.fees ? '✓' : ''}</span>{PRICE_SHOWN_WORDS.fees}
                </button>
                <button type="button" role="menuitemcheckbox" aria-checked={priceShown.vat} onclick={() => toggle('vat')}>
                  <span class="check">{priceShown.vat ? '✓' : ''}</span>{PRICE_SHOWN_WORDS.vat}
                </button>
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    <!-- The chart stays whether the window is priced or not: it is what a
         finger moves through time, so an empty window can be dragged out of. -->
    <div class="chart">
      <PriceBars {chart} bind:index bind:span={held} onpan={pan} onpanend={() => (panBase = null)} />
      {#if empty}
        <p class="empty">{drawn.toMs <= minuteMs ? PRICE_WORDS.noPricesThen : PRICE_WORDS.noPricesAhead}</p>
      {/if}
    </div>

    {#if !empty && chart.planParts.length > 0}
      <div class="runs" aria-label={chart.planLine}>
        {#each chart.planParts as part (part.text)}
          <p style:color={HUE[part.kind]} aria-hidden="true">{part.text}{unitWord}</p>
        {/each}
      </div>
    {/if}
  {/if}
</section>

<style>
  .price-page {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 640px;
    margin: 0 auto;
    padding: var(--space-3) var(--space-4) var(--space-4);
  }

  .reading {
    font-size: 15px;
    color: var(--fg-dim);
  }

  .hero {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .figure-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    white-space: nowrap;
  }

  .figure {
    font-size: clamp(44px, 15vw, 60px);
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

  .word {
    font-size: 17px;
    font-weight: 600;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    color: var(--fg-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Back to today, where a moved chart can find it: the top right, over
     nothing that moves. */
  .today {
    position: absolute;
    top: 0;
    right: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 0 14px;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
    color: var(--fg);
    font-size: 15px;
    font-weight: 500;
  }

  .today svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* Two lines held open, so a longer readout pushes nothing. */
  .readout {
    position: relative;
    margin-top: var(--space-2);
    min-height: calc(2 * 1.35 * 15px);
    font-size: 15px;
    line-height: 1.35;
    color: var(--fg-dim);
  }

  .read {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .choice {
    position: absolute;
    top: 0;
    left: 0;
  }

  .choice-button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 0;
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.05em;
    color: var(--fg);
    background: none;
  }

  .choice-button svg {
    width: 9px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .menu {
    position: absolute;
    z-index: var(--z-overlay);
    top: calc(100% + 4px);
    left: 0;
    display: flex;
    flex-direction: column;
    min-width: 240px;
    padding: 4px 0;
    border-radius: var(--radius-md);
    background: var(--surface-elevated);
    box-shadow: 0 8px 28px var(--scrim);
  }

  .menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 16px 0 10px;
    font-size: 16px;
    color: var(--fg);
    text-align: left;
    background: none;
  }

  .menu button + button {
    border-top: 1px solid var(--line-soft);
  }

  .check {
    width: 18px;
    text-align: center;
    font-weight: 600;
  }

  .chart {
    position: relative;
    height: clamp(240px, 55vh, 600px);
    height: clamp(240px, 55dvh, 600px);
    margin-top: var(--space-4);
  }

  .empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 0 28px;
    font-size: 15px;
    text-align: center;
    color: var(--fg-dim);
    pointer-events: none;
  }

  .runs {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: var(--space-4);
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 500;
    letter-spacing: 0.05em;
    white-space: nowrap;
  }

  .runs p {
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
