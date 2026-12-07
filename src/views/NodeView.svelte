<!--
  One node's page, as the iPhone's NodeView: the figure and its word, the
  node's second fact (the battery's level as a ring, what the grid costs an
  hour, the sun against its forecast, where the home's power comes from),
  the series chips, one timeline, the two lines under it, the grid's phases,
  how FTW controls the device, and the footer that says how the reading
  arrives.

  The timeline opens on today, midnight to midnight, from the box's cached
  five-minute history; the live readings build on it at now and the plan or
  forecast carries on after it as a ghost. A tap on the chart opens it on
  the whole screen.

  Loaded on demand from a ring label on Now or a row in History.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack, type Component } from 'svelte'
  import NodeTimeline from '$lib/ui/NodeTimeline.svelte'
  import SeriesChips from '$lib/ui/SeriesChips.svelte'
  import LevelRing from '$lib/ui/LevelRing.svelte'
  import GridPhases from '$lib/ui/GridPhases.svelte'
  import ControlFeedback from '$lib/ui/ControlFeedback.svelte'
  import { portal } from '$lib/ui/portal'
  import type { TimelineSeries } from '$lib/ui/timeline-picture'
  import { HistoryStore } from '$lib/state/history.svelte'
  import { PlanStore } from '$lib/state/plan.svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { callBox } from '$lib/state/box-api'
  import { watchStatus } from '$lib/state/now-status'
  import { watchLoadpointCharge } from '$lib/state/now-ev-overlay'
  import { flowReadings, flowReadingsFromStatus, fuseView, withLoadpointEv, type SiteStatus } from '$lib/state/flow'
  import { NODE_TITLE, quantised, ringReadings } from '$lib/state/ring'
  import type { SiteStore } from '$lib/state/site.svelte'
  import { controlForPlanet, controlRows } from '$lib/format/control-feedback.js'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import type { Prices } from '$lib/protocol/messages'
  import { FID } from '$lib/format/explanation'
  import { dayNodes, daySamples, type DayNode } from '$lib/format/day'
  import { formatPower } from '$lib/format/power'
  import { forecastFromMpc, mpcActions, type Forecast } from '$lib/format/plan-entry'
  import { ZoneClock } from '$lib/format/zone-clock'
  import {
    NODE_ORDER, emptyWords, readSeries, readingAt, readingKind, readingWatts, readingWhen, readingWords,
    timelineSummary, toggledSeries, type Ahead, type ChartSample, type LiveSample, type TimelineReading,
  } from '$lib/format/timeline'
  import { HISTORY_MS, following, todayWindow, windowLabel, type TimelineWindow } from '$lib/format/timeline-window'
  import {
    JOIN_PERIODS, gridCost, homeShares, isLive, nodeFooter, nodeFreshness, readPeriod, solarOutlook, solarShare,
  } from '$lib/format/node-live'

  interface Props {
    site: SiteStore
    /** Opened at `#/node/<node>`; the car has a page of its own. */
    node: 'solar' | 'home' | 'battery' | 'grid'
  }

  let { site, node }: Props = $props()

  /** From contract/registry.yaml. */
  const CAP_HISTORY_5M = 'history.5m'
  const CAP_PRICE_SPOT = 'price.spot'
  /** The longest silence between two frames while readings stream. */
  const SOURCE_GAP_MS = 3_500

  const FIELD: Record<DayNode, number> = {
    solar: FID.PV_W, home: FID.LOAD_W, battery: FID.BATTERY_W, grid: FID.GRID_W, car: FID.EV_W,
  }
  /** One colour per node on every chart of it. The battery runs cyan both
   *  ways and the grid magenta: the side of zero and the word say which. */
  const CHART: Record<DayNode, string> = {
    solar: 'var(--energy-generation)', battery: 'var(--energy-storage)', home: 'var(--fg)',
    grid: 'var(--energy-import)', car: 'var(--energy-mobility)',
  }
  /** The least the scale reaches, so a quiet node's noise stays small. */
  const FLOOR: Record<DayNode, number> = { home: 2_000, grid: 3_000, battery: 3_000, solar: 3_000, car: 3_700 }
  const DIRECTIONS: Partial<Record<DayNode, { up: string; down: string }>> = {
    battery: { up: 'charging', down: 'discharging' },
    grid: { up: 'buying', down: 'selling' },
  }
  /** The kind of device the box reports control for, by node. */
  const CONTROLLED: Partial<Record<DayNode, string>> = { solar: 'pv', battery: 'battery', grid: 'grid' }

  /** Watts as a node shows them: solar as what it makes. */
  const shown = (n: DayNode, w: number) => (n === 'solar' ? -w : w)

  const clock = new ZoneClock()

  // ---- The clock ------------------------------------------------------------

  // Each frame moves now; between frames a slow beat keeps the window
  // rolling and the ages honest while nothing streams.
  let beat = $state(Date.now())
  onMount(() => {
    const t = setInterval(() => (beat = Date.now()), 15_000)
    return () => clearInterval(t)
  })
  const nowMs = $derived.by(() => {
    void site.session
    void beat
    return Date.now()
  })
  const visible = $derived(site.documentVisible)
  const homeLive = $derived(site.session.phase === 'streaming' && site.carrier !== 'cache' && site.srcState === 'live')

  // ---- The box's record -------------------------------------------------------

  const history = new HistoryStore(untrack(() => site), (now) => ({
    fromMs: Math.floor((now - HISTORY_MS) / 300_000) * 300_000,
    toMs: now,
    res: '5m',
  }))
  onDestroy(() => history.destroy())
  const keepsHistory = $derived(!site.heardFromBox || site.session.caps.has(CAP_HISTORY_5M))
  // Asked when the five minutes turn while the page is on screen; the tiles
  // already held go along, so each ask is a delta.
  askWhenLive(
    untrack(() => site),
    () => (visible && keepsHistory ? `node ${Math.floor(nowMs / 300_000)}` : null),
    () => history.load()
  )
  const pending = $derived(history.loading || (!history.loaded && history.error === null))
  const stepMs = $derived(history.frame?.stepMs ?? 300_000)

  function samplesOf(n: DayNode): ChartSample[] {
    return daySamples(history.frame, n, 0, pending, history.knownToMs).map((s) => ({ startMs: s.startMs, value: s.watts, fetching: s.fetching }))
  }

  /** The live readings this device has seen, as the node shows them. */
  function observationsOf(n: DayNode): LiveSample[] {
    void site.session
    return site.recentField(FIELD[n]).map((s) => ({ t: s.t, v: shown(n, s.v) }))
  }

  // ---- Which series the chart shows -------------------------------------------------

  const KEY = `ftw.chart.series.${untrack(() => node)}`
  function remembered(): DayNode[] {
    try {
      return readSeries(localStorage.getItem(KEY), untrack(() => node))
    } catch {
      return [untrack(() => node)]
    }
  }
  let chosen = $state<DayNode[]>(remembered())

  // Which nodes the home has, as one string: a frame that changes none of
  // them stops here.
  const homeKey = $derived(dayNodes(site.session.fields).filter((n) => n !== 'car').join(' '))
  const available = $derived.by(() => {
    const has = homeKey ? homeKey.split(' ') : []
    return NODE_ORDER.filter((n) => n === node || has.includes(n))
  })
  const series = $derived(chosen.filter((n) => available.includes(n)))

  function toggle(n: DayNode): void {
    const next = toggledSeries(chosen, n, node)
    if (next.join() === chosen.join()) return
    chosen = next
    try {
      localStorage.setItem(KEY, next.join(','))
    } catch {
      // Private window or blocked storage: the choice holds for this visit.
    }
  }

  // ---- The plan and the forecast after now ---------------------------------------

  const plan = new PlanStore(untrack(() => site))
  onDestroy(() => plan.destroy())
  const quarter = $derived(Math.floor(nowMs / 900_000))
  askWhenLive(untrack(() => site), () => (visible ? `plan ${plan.want} ${quarter}` : null), () => plan.load())

  // The sun and the home are forecast, in the planner's own document. A
  // document without one of them forecasts nothing for it, never zero.
  let forecast = $state.raw<Forecast[]>([])
  let forecasts = $state({ pv: false, load: false })
  const wantsForecast = $derived(node === 'solar' || chosen.includes('solar') || chosen.includes('home'))
  askWhenLive(
    untrack(() => site),
    () => (visible && wantsForecast && site.session.caps.has(CAP_API_PASSTHROUGH) ? `doc ${plan.plan?.rev ?? 0} ${quarter}` : null),
    async () => {
      try {
        const actions = mpcActions(await callBox<unknown>(site, { method: 'GET', path: '/api/mpc/plan' }))
        const has = (...keys: string[]) => actions.some((a) => keys.some((k) => typeof (a as Record<string, unknown>)?.[k] === 'number'))
        forecasts = { pv: has('forecast_pv_w', 'pv_w'), load: has('forecast_load_w', 'load_w') }
        forecast = forecastFromMpc(actions)
      } catch {
        // A box with no planner has no document; the past still draws.
        forecast = []
        forecasts = { pv: false, load: false }
      }
    }
  )

  function aheadOf(n: DayNode): Ahead | null {
    if (n === 'battery' || n === 'grid') {
      const marks = (plan.plan?.slots ?? [])
        .filter((s) => s.startMs + s.durationMs > nowMs)
        .map((s) => ({ startMs: s.startMs, endMs: s.startMs + s.durationMs, watts: n === 'battery' ? s.batteryW : s.gridW }))
      return marks.length ? { kind: 'plan', marks } : null
    }
    if ((n === 'solar' && forecasts.pv) || (n === 'home' && forecasts.load)) {
      const marks = forecast
        .filter((f) => f.startMs + f.durationMs > nowMs)
        .map((f) => ({ startMs: f.startMs, endMs: f.startMs + f.durationMs, watts: n === 'solar' ? f.pvW : f.loadW }))
      return marks.length ? { kind: 'forecast', marks } : null
    }
    return null
  }

  // ---- What the chart shows ------------------------------------------------------

  function freshnessOf(n: DayNode) {
    return nodeFreshness({
      fid: FIELD[n],
      session: site.session,
      carrier: site.carrier,
      streamQuietMs: site.sinceLastFrameMs,
      shelfMs: site.carrier === 'cache' && site.cachedAtMs !== null ? Math.max(0, nowMs - site.cachedAtMs) : null,
      fallback: site.lastFrameAtMs === null ? 'stale' : site.srcState,
    })
  }

  interface Input {
    node: DayNode
    history: ChartSample[]
    observations: LiveSample[]
    gapMs: number
    ahead: Ahead | null
    live: boolean
    periodMs: number | null
  }

  function inputOf(n: DayNode): Input {
    const observations = observationsOf(n)
    const periodMs = readPeriod(observations)
    return {
      node: n,
      history: samplesOf(n),
      observations,
      gapMs: Math.max(SOURCE_GAP_MS, JOIN_PERIODS * (periodMs ?? 1_000)),
      ahead: aheadOf(n),
      live: isLive(freshnessOf(n)),
      periodMs,
    }
  }

  const inputs = $derived(series.map(inputOf))
  /** The page's own node, whether its chip is on or not. */
  const own = $derived(inputs.find((i) => i.node === node) ?? inputOf(node))

  const timeline = $derived<TimelineSeries[]>(inputs.map((i) => ({
    key: i.node,
    color: CHART[i.node],
    twoWay: i.node === 'battery' || i.node === 'grid',
    stepMs,
    history: i.history,
    observations: i.observations,
    gapMs: i.gapMs,
    ahead: i.ahead,
    live: i.live,
    directions: DIRECTIONS[i.node],
  })))

  let view = $state<TimelineWindow>(todayWindow(Date.now(), clock))
  const shownWindow = $derived(following(view, nowMs, clock))
  let enlarged = $state(false)

  /** What a moment reads: the page's own series, or the first chosen when
   *  its chip is off, in that series' words and colour. */
  function readOf(ms: number): { from: DayNode; reading: TimelineReading } {
    const i = inputs.find((x) => x.node === node) ?? inputs[0] ?? own
    return {
      from: i.node,
      reading: readingAt(ms, { history: i.history, sampleMs: stepMs, observations: i.observations, gapMs: i.gapMs, nowMs, ahead: i.ahead }),
    }
  }

  function tag(ms: number) {
    const { from, reading } = readOf(ms)
    // Another series than the page's own says whose it is, so the battery's
    // plan never reads as the home's.
    const whose = from === node ? '' : `${NODE_TITLE[from]} · `
    return { words: whose + readingWords(reading, ms, clock), watts: readingWatts(reading), color: CHART[from] }
  }

  let scrubMs = $state<number | null>(null)
  const under = $derived.by(() => {
    if (scrubMs === null) return null
    const { from, reading } = readOf(scrubMs)
    const w = readingWatts(reading)
    // The page's own series gives its time; another its name, the time
    // being on the tag.
    const word = from === node ? readingWhen(reading, from, scrubMs, clock) : NODE_TITLE[from] + readingKind(reading, from)
    return { watts: w === null ? null : Math.abs(w), signed: w ?? 0, word, from }
  })

  const summary = $derived(timelineSummary({
    node, window: shownWindow, nowMs, samples: own.history, sampleMs: stepMs, loaded: history.loaded, problem: history.error,
  }))
  const empty = $derived(emptyWords({
    node, window: shownWindow, nowMs, history: own.history, sampleMs: stepMs, observations: own.observations,
    ahead: own.ahead, loaded: history.loaded || !keepsHistory, problem: history.error,
  }))

  // ---- The box page's snapshot: control, phases, and Now's figures -----------------

  let status = $state.raw<SiteStatus | null>(null)
  let statusFresh = $state(false)
  const watchNow = $derived(visible && site.session.phase === 'streaming' && site.session.caps.has(CAP_API_PASSTHROUGH))
  $effect(() => {
    if (!watchNow) return
    return watchStatus(untrack(() => site), (snap) => {
      if (snap.status) status = snap.status
      statusFresh = snap.fresh
    })
  })
  const statusLive = $derived(statusFresh && homeLive && watchNow)

  // A box whose stream still folds the car into the home: the chargers'
  // own watts come off, as on Now.
  let evFromLp = $state(0)
  $effect(() => {
    if (node !== 'home' || !visible) return
    return watchLoadpointCharge(untrack(() => site), (w) => (evFromLp = w))
  })

  /** The node as Now's ring reads it, so the two never disagree. */
  const reading = $derived.by(() => {
    const r = status && (statusLive || !homeLive)
      ? flowReadingsFromStatus(status, statusLive)
      : flowReadings(withLoadpointEv(site.session.fields, evFromLp))
    return ringReadings(r, homeLive).find((x) => x.node === node) ?? null
  })
  const heroLive = $derived(reading?.live ?? false)

  /** A signed reading's colour: the battery storing or giving, each other
   *  node its own, ink at rest. */
  function toneOf(n: DayNode, w: number): string {
    if (Math.abs(w) <= 42 && n !== 'home') return 'var(--fg-muted)'
    if (n === 'battery') return w > 0 ? 'var(--energy-storage)' : 'var(--energy-gives)'
    return CHART[n]
  }

  const figureWatts = $derived(under ? under.watts : reading?.watts == null ? null : quantised(reading.watts))
  const parts = $derived(figureWatts === null ? null : formatPower(figureWatts))
  const heroLit = $derived(heroLive || under !== null)
  const heroWord = $derived(
    under?.word ?? (reading && reading.watts !== null ? reading.word.charAt(0).toUpperCase() + reading.word.slice(1) : 'Your box sends no reading for this.')
  )
  // At rest a node speaks in ink, as the iPhone's tone does.
  const heroColor = $derived(
    under ? toneOf(under.from, under.signed)
      : reading && reading.watts !== null && (reading.watts > 42 || node === 'home') ? reading.color
        : 'var(--fg-muted)'
  )

  // ---- The second fact --------------------------------------------------------------

  let prices = $state.raw<Prices | null>(null)
  const day = $derived(todayWindow(nowMs, clock))
  const dayStart = $derived(day.fromMs)
  askWhenLive(
    untrack(() => site),
    () => (visible && node === 'grid' && site.session.caps.has(CAP_PRICE_SPOT) ? `prices ${dayStart}` : null),
    async () => {
      prices = await site.prices({ fromMs: dayStart, toMs: day.toMs })
    }
  )

  const second = $derived.by((): { first: string | null; then: string | null } => {
    const f = site.session.fields
    if (node === 'grid') {
      const slot = prices?.slots.find((s) => s.startMs <= nowMs && nowMs < s.startMs + s.durationMs)
      return { first: gridCost(f.get(FID.GRID_W) ?? 0, slot?.totalMinor ?? null, prices?.currency || 'SEK'), then: null }
    }
    if (node === 'solar' && forecasts.pv) {
      const now = forecast.find((s) => s.startMs <= nowMs && nowMs < s.startMs + s.durationMs)
      const share = solarShare(reading?.watts ?? 0, now?.pvW ?? null)
      const outlook = solarOutlook(forecast, nowMs, clock, day.toMs)
      return { first: share ?? outlook, then: share ? outlook : null }
    }
    return { first: null, then: null }
  })

  const shares = $derived(
    node === 'home'
      ? homeShares(site.session.fields.get(FID.PV_W) ?? 0, site.session.fields.get(FID.BATTERY_W) ?? 0, site.session.fields.get(FID.GRID_W) ?? 0)
      : null
  )

  // ---- The grid's phases, the device's control, the foot ------------------------------

  const fuse = $derived(node === 'grid' && status ? fuseView(status) : null)
  const phases = $derived(fuse && fuse.phases.length > 0 ? fuse : null)

  const kind = $derived(CONTROLLED[node])
  const feedback = $derived(kind ? controlForPlanet(status?.control_feedback, { role: kind }) : [])
  const hasFeedback = $derived(controlRows(feedback).length > 0)
  // Beside the control feedback only, and fetched when it is.
  let Journal = $state<Component<{ site: SiteStore }> | null>(null)
  $effect(() => {
    if (!hasFeedback || Journal) return
    void import('$lib/ui/ControlJournal.svelte').then((m) => (Journal = m.default))
  })

  const footer = $derived(nodeFooter(node, freshnessOf(node), { periodMs: own.periodMs, titleSaysAge: !homeLive, nowMs, clock }))

  function onkeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && enlarged) enlarged = false
  }
</script>

<svelte:window {onkeydown} />

{#snippet hero()}
  <div class="hero">
    <div class="figure-col">
      <p class="figure" class:lit={heroLit}>
        <span class="value">{parts?.text ?? '—'}</span><span class="unit">{parts?.unit ?? ''}</span>
      </p>
      <p class="word" style:color={heroLit ? heroColor : 'var(--fg-muted)'}>{heroWord}</p>
    </div>
    <div class="second">
      {#if node === 'battery' && reading?.levelPct != null}
        <LevelRing pct={reading.levelPct} tint={reading.color} lit={heroLive} glows><span class="ring-figure" class:lit={heroLive}>{Math.round(reading.levelPct)}<span class="pct">%</span></span></LevelRing>
      {:else if node === 'home'}
        <p class="fact">calculated</p>
        {#if shares}
          <div class="share" class:live={heroLive} aria-hidden="true">
            {#each [{ v: shares.sun, c: 'var(--energy-generation)' }, { v: shares.battery, c: 'var(--energy-gives)' }, { v: shares.grid, c: 'var(--energy-import)' }] as part, i (i)}
              {#if part.v > 0.01}<span style:flex-grow={part.v} style:--part={part.c}></span>{/if}
            {/each}
          </div>
        {/if}
      {:else}
        {#if second.first}<p class="fact">{second.first}</p>{/if}
        {#if second.then}<p class="fact small">{second.then}</p>{/if}
      {/if}
    </div>
  </div>
{/snippet}

{#snippet chips()}
  <SeriesChips available={available} chosen={series} colors={CHART} names={NODE_TITLE} ontoggle={toggle} />
{/snippet}

{#snippet chart(whole: boolean)}
  <NodeTimeline
    series={timeline}
    bind:view
    {nowMs}
    {clock}
    floorW={FLOOR[node]}
    read={tag}
    onscrub={(ms) => (scrubMs = ms)}
    onenlarge={whole ? null : () => (enlarged = true)}
    {empty}
    label={NODE_TITLE[node]}
    valueText={windowLabel(shownWindow, nowMs, clock)}
    {whole}
  />
{/snippet}

{#snippet controls()}
  <div class="controls">
    <div class="window">
      <p class="shows">{windowLabel(shownWindow, nowMs, clock)}</p>
      <button type="button" class="today" class:away={!view.isToday} disabled={view.isToday} aria-hidden={view.isToday} onclick={() => (view = todayWindow(Date.now(), clock))}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3 2.5 6l3 3M2.5 6h7a4 4 0 0 1 0 8H7" /></svg>
        Today
      </button>
    </div>
    <p class="summary">{summary}</p>
  </div>
{/snippet}

{#snippet foot()}
  <p class="footer">{footer}</p>
{/snippet}

<section class="node" aria-label={NODE_TITLE[node]}>
  {@render hero()}
  {@render chips()}
  <div class="chart">{@render chart(false)}</div>
  {@render controls()}
  {#if phases}
    <div class="extra"><GridPhases fuse={phases} live={statusFresh && homeLive} /></div>
  {/if}
  {#if hasFeedback}
    <div class="extra">
      <ControlFeedback value={feedback} live={statusLive} />
      {#if Journal}<Journal {site} />{/if}
    </div>
  {/if}
  {@render foot()}
</section>

{#if enlarged}
  <!-- The chart on the whole screen, the same window and the same series. -->
  <div class="whole" use:portal role="dialog" aria-modal="true" aria-label={NODE_TITLE[node]}>
    <header>
      <h2>{NODE_TITLE[node]}</h2>
      <button type="button" class="close" onclick={() => (enlarged = false)}>Close</button>
    </header>
    {@render hero()}
    {@render chips()}
    <div class="chart grow">{@render chart(true)}</div>
    {@render controls()}
    {@render foot()}
  </div>
{/if}

<style>
  .node {
    display: flex;
    flex-direction: column;
    max-width: 640px;
    margin-inline: auto;
    padding: var(--space-2) 0 var(--space-5);
  }

  .hero {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 0 var(--space-4);
  }

  .figure-col {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .figure {
    display: flex;
    align-items: baseline;
    gap: 4px;
    font-family: var(--num);
    color: var(--fg-muted);
    white-space: nowrap;
  }

  .figure.lit {
    color: var(--fg);
  }

  .value {
    font-size: clamp(44px, 15vw, 60px);
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  .unit {
    font-size: 22px;
    font-weight: 500;
    color: var(--fg-dim);
  }

  .word {
    font-size: 17px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }

  .second {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
    flex: none;
    padding-top: 6px;
  }

  .fact {
    font-size: 17px;
    font-weight: 600;
    color: var(--fg-dim);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .fact.small {
    font-size: 13px;
    font-weight: 400;
  }

  .ring-figure {
    font-family: var(--num);
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--fg-muted);
    font-variant-numeric: tabular-nums;
  }

  .ring-figure.lit {
    color: var(--fg);
  }

  /* The figure's font is monospaced, so any space is a whole cell. */
  .pct {
    margin-left: 2px;
    font-size: 0.7em;
  }

  .share {
    display: flex;
    gap: 1px;
    width: 74px;
    height: 4px;
  }

  .share span {
    min-width: 2px;
    border-radius: 2px;
    background: var(--fg-muted);
  }

  .share.live span {
    background: var(--part);
  }

  .node > :global(.chips),
  .whole > :global(.chips) {
    padding: var(--space-4) 14px 0;
  }

  .chart {
    height: clamp(200px, 38dvh, 50dvh);
    padding: 0 4px;
  }

  .controls {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: var(--space-3) var(--space-4) 0;
  }

  .window {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .shows {
    font-size: 15px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .today {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 32px;
    font-size: 15px;
    font-weight: 600;
    color: var(--fg);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--motion-fast, 150ms) ease-out;
  }

  .today.away {
    opacity: 1;
    pointer-events: auto;
  }

  .today svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* Two lines held, so a longer one never moves what is under it. */
  .summary {
    min-height: calc(2 * 1.35em);
    font-size: 15px;
    line-height: 1.35;
    color: var(--fg-dim);
    font-variant-numeric: tabular-nums;
  }

  .extra {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4) 0;
  }

  .footer {
    padding: var(--space-4) var(--space-4) var(--space-2);
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 0.05em;
    color: var(--fg-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .whole {
    position: fixed;
    inset: 0;
    z-index: var(--z-sheet);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: calc(env(safe-area-inset-top, 0px) + var(--space-2)) 0 calc(env(safe-area-inset-bottom, 0px) + var(--space-2));
    background: var(--surface);
  }

  .whole header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--space-4);
    min-height: 44px;
  }

  .whole h2 {
    font-size: 17px;
    font-weight: 600;
  }

  .close {
    min-height: 44px;
    font-size: 15px;
    font-weight: 600;
    color: var(--fg);
  }

  .chart.grow {
    flex: 1;
    height: auto;
    min-height: 200px;
  }
</style>
