<!--
  History: what the home did today, as the box recorded it.

  The iPhone's History (ftw-app, HistoryTab.swift). What it saved first, a
  door into the savings page; then a row per node with the day's energy in
  its own words and the shape of the day so far, every row on the same
  midnight-to-midnight axis; then the day's price. Dated, never live: the
  rows read the five-minute tiles, painted from the cache first, and the
  foot says where they end.

  The web's longer charts have no place on the iPhone's History. They sit
  under the rows, behind one closed disclosure, so an expert keeps them.

  Loaded on demand, so none of this sits on the path to the first frame.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack, type Component } from 'svelte'
  import DaySpark from '$lib/ui/DaySpark.svelte'
  import NodeSymbol from '$lib/ui/NodeSymbol.svelte'
  import LivePanel, { type LiveRole } from './LivePanel.svelte'
  import LongerPeriods from './LongerPeriods.svelte'
  import Savings from './Savings.svelte'
  import { HistoryStore } from '$lib/state/history.svelte'
  import { SavingsStore } from '$lib/state/savings.svelte'
  import { CarEnergyStore } from '$lib/state/car-energy.svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { NODE_TITLE } from '$lib/state/ring'
  import { savingsGlance } from '$lib/format/savings-glance'
  import {
    carWhSince,
    clock,
    dayFoot,
    dayLine,
    dayMissing,
    dayNodes,
    daySamples,
    dayShape,
    midnightOf,
    nextMidnight,
    told,
    twoWay,
    type DayNode,
  } from '$lib/format/day'
  import { priceDay, priceDayShape } from '$lib/format/price-day'
  import { applyChoice } from '$lib/format/price-shown'
  import { priceShown } from '$lib/state/price-shown.svelte'
  import { barSpark, emptySpark, lineSpark, priceSpark, type Spark } from '$lib/ui/spark'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import type { Prices } from '$lib/protocol/messages'
  import { activeCurrency } from '$vendor/ftw/price-units.js'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    /** Kept mounted by the shell, but only the visible panel refreshes. */
    active?: boolean
  }

  let { site, active = true }: Props = $props()

  /** From contract/registry.yaml: the box keeps five-minute history. */
  const CAP_HISTORY_5M = 'history.5m'
  /** From contract/registry.yaml: the box has prices for its zone. */
  const CAP_PRICE_SPOT = 'price.spot'

  // The minute, coarse on purpose: it moves the tick on each strip and the
  // names the asks go under, never a reading.
  let nowMs = $state(Date.now())
  onMount(() => {
    const t = setInterval(() => (nowMs = Date.now()), 30_000)
    return () => clearInterval(t)
  })

  const midnight = $derived(midnightOf(nowMs))
  const dayEnd = $derived(nextMidnight(midnight))
  const elapsed = $derived(Math.min(1, Math.max(0, (nowMs - midnight) / (dayEnd - midnight))))
  const visible = $derived(active && site.documentVisible)

  // ---- The savings page, as #/history?savings ------------------------------

  // A sub-page in the hash, as Box's version page is: the back button and a
  // tap on the History tab both lead back to the rows.
  const SAVINGS_HASH = /^#\/history\?(?:.*&)?savings(?:&|=|$)/
  let savingsOpen = $state(false)
  let pushed = false
  let page = $state<HTMLElement | null>(null)

  onMount(() => {
    const read = () => (savingsOpen = SAVINGS_HASH.test(location.hash))
    read()
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  })

  $effect(() => {
    if (savingsOpen) page?.scrollIntoView?.({ block: 'start' })
  })

  function openSavings(): void {
    pushed = true
    location.hash = '#/history?savings'
  }

  function closeSavings(): void {
    if (pushed) {
      pushed = false
      history.back()
    } else {
      location.replace('#/history')
    }
  }

  // ---- What it saved -------------------------------------------------------

  const savings = new SavingsStore(untrack(() => site))
  const hasPassthrough = $derived(site.session.caps.has(CAP_API_PASSTHROUGH))
  // Until the box has said what it offers, the figure holds its place.
  const showSavings = $derived(!site.heardFromBox || hasPassthrough)

  askWhenLive(
    untrack(() => site),
    () => (visible && hasPassthrough ? `savings 7 ${Math.floor(nowMs / 900_000)}` : null),
    () => savings.load('week', 7)
  )

  // ---- Prices for the day --------------------------------------------------

  let prices = $state.raw<(Prices & { fromMs: number }) | null>(null)
  const hasPrices = $derived(site.session.caps.has(CAP_PRICE_SPOT))
  const currency = $derived(prices?.currency || activeCurrency())

  askWhenLive(
    untrack(() => site),
    () => (visible && !savingsOpen && hasPrices ? `prices ${midnight}` : null),
    async () => {
      const fromMs = midnight
      const wire = await site.prices({ fromMs, toMs: nextMidnight(fromMs) })
      priceShown.heard(wire)
      prices = { ...wire, fromMs }
    }
  )

  const glance = $derived(savingsGlance('day', savings.week, savings.problem, nowMs, currency))

  // ---- Today, node by node -------------------------------------------------

  const today = new HistoryStore(untrack(() => site), (now) => ({ fromMs: midnightOf(now), toMs: now, res: '5m' }))
  onDestroy(() => today.destroy())

  const keepsHistory = $derived(!site.heardFromBox || site.session.caps.has(CAP_HISTORY_5M))

  // Asked when the five minutes turn while the rows are on screen, as the
  // iPhone asks: the tiles already held go along, so each ask is a delta.
  askWhenLive(
    untrack(() => site),
    () => (visible && !savingsOpen && keepsHistory ? `today ${Math.floor(nowMs / 300_000)}` : null),
    () => today.load()
  )

  const COLOR: Record<DayNode, string> = {
    solar: 'var(--energy-generation)',
    home: 'var(--fg)',
    battery: 'var(--energy-storage)',
    grid: 'var(--energy-import)',
    car: 'var(--energy-mobility)',
  }

  // Which nodes the home has, as one string: the stream lands every second,
  // and a name that did not change stops here rather than redrawing the rows.
  const nodeKey = $derived(dayNodes(site.session.fields).join(' '))
  const nodes = $derived((nodeKey ? nodeKey.split(' ') : []) as DayNode[])

  // The car, from the box's energy ledger: the tiles carry none. Asked only
  // for a home with a car, and again when the hour turns, as the iPhone asks.
  const car = new CarEnergyStore(untrack(() => site))
  const hasCar = $derived(nodes.includes('car'))
  askWhenLive(
    untrack(() => site),
    () =>
      visible && !savingsOpen && hasCar && hasPassthrough
        ? `car ${midnight} ${Math.floor(nowMs / 3_600_000)}`
        : null,
    () => car.load(midnight)
  )

  interface Row {
    node: DayNode
    line: string
    note: string | null
    /** The box said; false holds the row's shape until it does. */
    known: boolean
    spark: Spark
  }

  const pending = $derived(today.loading || (!today.loaded && today.error === null))

  function rowOf(node: DayNode): Row {
    const length = nextMidnight(midnight) - midnight
    if (node === 'car') {
      if (!car.loaded) {
        return car.problem
          ? { node, line: car.problem, note: null, known: true, spark: emptySpark(false) }
          : { node, line: dayShape(node), note: null, known: false, spark: emptySpark(false) }
      }
      const hours = car.hours
        .filter((h) => h.startMs + h.lenMs > midnight)
        .map((h) => ({ at: (h.startMs - midnight) / length, width: h.lenMs / length, wh: h.wh }))
      const wh = carWhSince(car.hours, midnight)
      return { node, line: dayLine(node, { inWh: wh, outWh: 0, missingMs: 0 }), note: null, known: true, spark: barSpark(hours) }
    }
    const samples = daySamples(today.frame, node, midnight, pending, today.knownToMs)
    const e = told(samples, midnight, today.loaded && !pending)
    if (!e) {
      return today.error
        ? { node, line: today.error, note: null, known: true, spark: emptySpark(twoWay(node)) }
        : { node, line: dayShape(node), note: null, known: false, spark: emptySpark(twoWay(node)) }
    }
    const points = samples.map((s) =>
      s.watts === null ? null : { at: (s.startMs - midnight) / length, w: s.watts }
    )
    return { node, line: dayLine(node, e), note: dayMissing(e), known: true, spark: lineSpark(points, twoWay(node)) }
  }

  const rows = $derived(nodes.map(rowOf))

  const priceRow = $derived.by(() => {
    if (!prices || prices.fromMs !== midnight) {
      return { line: priceDayShape(currency), note: null as string | null, known: false, spark: priceSpark([]) }
    }
    // In the price this device chose to show, as every price in the app.
    const slots = applyChoice(prices.slots, priceShown.choice, prices.vatPermille)
    const d = priceDay(slots, midnight, dayEnd, currency, (ms) => clock(ms))
    return { line: d.line, note: d.note, known: true, spark: priceSpark(d.bars) }
  })

  // Never later than now: the box's last answer is the freshest now there is.
  const foot = $derived(today.error ?? dayFoot(today.frame, Math.max(nowMs, today.knownToMs), midnight))

  // ---- What a tap opens ----------------------------------------------------

  // Today's device sheet for now; a node's own day comes later.
  const ROLE: Record<Exclude<DayNode, 'car'>, LiveRole> = {
    solar: 'pv',
    home: 'load',
    battery: 'battery',
    grid: 'grid',
  }

  let liveRole = $state<LiveRole | null>(null)
  let carOpen = $state(false)
  let EvPanel = $state<Component<{ site: SiteStore; onclose: () => void }> | null>(null)

  function openNode(node: DayNode): void {
    if (node !== 'car') {
      liveRole = ROLE[node]
      return
    }
    carOpen = true
    if (!EvPanel) void import('./EvPanel.svelte').then((m) => (EvPanel = m.default))
  }

  /** The price, on today midnight to midnight, as the row draws it. */
  function openPrices(): void {
    location.hash = '#/price?today'
  }

  // ---- Longer periods ------------------------------------------------------

  let longerOpen = $state(false)
  let longerSeen = $state(false)
  $effect(() => {
    if (longerOpen) longerSeen = true
  })
</script>

{#snippet chevron()}
  <svg class="chevron" viewBox="0 0 8 14" aria-hidden="true">
    <path d="M1.5 1.5 6.5 7l-5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
{/snippet}

{#snippet dayRow(title: string, line: string, note: string | null, known: boolean)}
  <span class="head">
    <span class="title">{title}</span>
    {@render chevron()}
  </span>
  <span class="line" class:redacted={!known}>{line}</span>
  {#if note}<span class="note">{note}</span>{/if}
{/snippet}

{#snippet priceItem()}
  <li>
    <button
      type="button"
      class="row"
      onclick={openPrices}
      aria-label={priceRow.known ? `Electricity price: ${priceRow.line}` : 'Electricity price, not read yet'}
    >
      <span class="mark price"><NodeSymbol node="price" /></span>
      <span class="body">
        {@render dayRow('Electricity price', priceRow.line, priceRow.note, priceRow.known)}
        <DaySpark spark={priceRow.spark} color="var(--fg)" {elapsed} gap={0.5} />
      </span>
    </button>
  </li>
{/snippet}

<div class="history-page" bind:this={page}>
  {#if savingsOpen}
    <Savings {site} {savings} {nowMs} {currency} active={visible} onback={closeSavings} />
  {/if}

  <section class="history" hidden={savingsOpen}>
    {#if showSavings}
      <button
        type="button"
        class="saved"
        onclick={openSavings}
        aria-label={glance.placeholder ? 'Savings, not read yet' : undefined}
      >
        <span class="saved-text" class:held={glance.placeholder}>
          <span class="saved-figure">
            <span class="figure" class:quiet={!glance.reading.known}>{glance.reading.figure}</span>
            <span class="unit">{glance.reading.unit}</span>
          </span>
          <span class="word">{glance.reading.word}</span>
          <span class="as-of">{glance.footer || ' '}</span>
        </span>
        {@render chevron()}
      </button>
    {/if}

    <h2 class="kicker">Today</h2>

    <ul class="rows">
      {#if keepsHistory}
        {#each rows as row (row.node)}
          <li>
            <button
              type="button"
              class="row"
              onclick={() => openNode(row.node)}
              aria-label={row.known
                ? `${NODE_TITLE[row.node]}: ${[row.line, row.note].filter(Boolean).join(', ')}`
                : `${NODE_TITLE[row.node]}, not read yet`}
            >
              <span class="mark" style:color={COLOR[row.node]}><NodeSymbol node={row.node} /></span>
              <span class="body">
                {@render dayRow(NODE_TITLE[row.node], row.line, row.note, row.known)}
                <DaySpark spark={row.spark} color={COLOR[row.node]} {elapsed} />
              </span>
            </button>
          </li>
        {/each}
      {:else}
        <!-- A box that keeps no history can still serve prices: the market's
             day is not the home's record. -->
        <li class="none">Your box keeps no history.</li>
      {/if}
      {#if hasPrices}
        {@render priceItem()}
      {/if}
    </ul>

    <div class="hours" aria-hidden="true">
      <span>00</span><span>06</span><span>12</span><span>18</span>
    </div>

    {#if keepsHistory}
      <p class="foot">{foot ?? ' '}</p>
    {/if}

    <details class="longer" bind:open={longerOpen}>
      <summary>Longer periods {@render chevron()}</summary>
      {#if longerSeen}
        <div class="longer-body">
          <LongerPeriods {site} active={visible && longerOpen && !savingsOpen} />
        </div>
      {/if}
    </details>
  </section>
</div>

{#if liveRole}
  <LivePanel {site} role={liveRole} onclose={() => (liveRole = null)} />
{/if}

{#if carOpen && EvPanel}
  <EvPanel {site} onclose={() => (carOpen = false)} />
{/if}

<style>
  .history-page {
    max-width: 640px;
    margin: 0 auto;
    scroll-margin-top: 0;
  }

  .history {
    display: flex;
    flex-direction: column;
    padding: var(--space-3) var(--space-4) var(--space-6);
  }

  .history[hidden] {
    display: none;
  }

  /* The figure, as the iPhone's: big, its unit beside it, and the day it
     belongs to under it. */
  .saved {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    margin-bottom: var(--space-5);
    text-align: left;
  }

  .saved-text {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .saved-figure {
    display: flex;
    align-items: baseline;
    gap: 6px;
  }

  .figure {
    font-size: 44px;
    font-weight: 600;
    line-height: 1.1;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }

  .figure.quiet {
    color: var(--fg-muted);
  }

  .unit {
    font-size: 20px;
    font-weight: 500;
    color: var(--fg-dim);
  }

  .word {
    font-size: 17px;
    font-weight: 600;
    color: var(--fg-dim);
  }

  .as-of,
  .foot {
    font-family: var(--mono);
    font-size: 11px;
    letter-spacing: 0.06em;
    color: var(--fg-muted);
  }

  .as-of {
    margin-top: 2px;
  }

  /* The shape of what will come, before the box has said it. */
  .held .figure,
  .held .unit,
  .held .word,
  .redacted {
    color: transparent;
    background: var(--surface-elevated);
    border-radius: 4px;
  }

  .held .saved-figure,
  .held .word {
    align-self: flex-start;
  }

  .kicker {
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--fg-muted);
    margin-bottom: 2px;
  }

  .rows {
    list-style: none;
    padding: 0;
  }

  .rows li {
    position: relative;
  }

  /* A hairline between rows, from where the words start. */
  .rows li + li::before {
    content: '';
    position: absolute;
    left: 40px;
    right: 0;
    top: 0;
    height: 1px;
    background: var(--line);
  }

  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-3) 0;
    text-align: left;
  }

  .mark {
    flex: none;
    width: 28px;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 22px;
  }

  .mark.price {
    color: var(--fg-dim);
  }

  .body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .title {
    font-size: 15px;
    font-weight: 600;
    color: var(--fg);
  }

  .line {
    align-self: flex-start;
    font-size: 15px;
    line-height: 1.35;
    color: var(--fg-dim);
    font-variant-numeric: tabular-nums;
  }

  .note {
    font-size: 13px;
    color: var(--fg-muted);
  }

  .body :global(.spark) {
    margin-top: 4px;
  }

  .none {
    padding: var(--space-3) 0;
    font-size: 15px;
    color: var(--fg-dim);
  }

  .chevron {
    flex: none;
    width: 8px;
    height: 13px;
    color: var(--fg-muted);
  }

  /* The hours under the strips, at the strips' own quarter lines. */
  .hours {
    position: relative;
    height: 16px;
    margin-left: 40px;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--fg-muted);
  }

  .hours span {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
  }

  .hours span:nth-child(1) {
    left: 0;
    transform: none;
  }
  .hours span:nth-child(2) {
    left: 25%;
  }
  .hours span:nth-child(3) {
    left: 50%;
  }
  .hours span:nth-child(4) {
    left: 75%;
  }

  .foot {
    margin-top: 10px;
  }

  .longer {
    margin-top: var(--space-6);
    border-top: 1px solid var(--line);
  }

  .longer summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 44px;
    padding: var(--space-3) 0;
    list-style: none;
    cursor: pointer;
    font-size: 15px;
    font-weight: 600;
    color: var(--fg-dim);
  }

  .longer summary::-webkit-details-marker {
    display: none;
  }

  .longer summary .chevron {
    transform: rotate(90deg);
    transition: transform var(--motion-fast) var(--ease);
  }

  .longer[open] summary .chevron {
    transform: rotate(-90deg);
  }

  .longer-body {
    padding-bottom: var(--space-4);
  }
</style>
