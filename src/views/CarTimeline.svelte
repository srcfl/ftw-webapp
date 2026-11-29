<!--
  The car on the one timeline, as the iPhone's CarPlan: what it charged, from
  the box's hourly ledger, the live charge at now, and the plan's charging
  after it as ghost bars. It opens on the six hours behind and the eighteen
  ahead, following now, since the night's charge is what the car page is
  for; drag, pinch and hold read across all three. Over it, what the window
  shows and the way back to now; under it, the plan in one sentence.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import NodeTimeline from '$lib/ui/NodeTimeline.svelte'
  import type { TimelineSeries } from '$lib/ui/timeline-picture'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { CarEnergyStore } from '$lib/state/car-energy.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'
  import { CAR_STEP_MS, atCarOpening, carAhead, carOpening, carSamples, type PlannedCharge } from '$lib/format/car-timeline'
  import { FID } from '$lib/format/explanation'
  import { JOIN_PERIODS, isLive, nodeFreshness, readPeriod } from '$lib/format/node-live'
  import { emptyWords, readingAt, readingWatts, readingWords } from '$lib/format/timeline'
  import { HISTORY_MS, following, windowLabel, type TimelineWindow } from '$lib/format/timeline-window'
  import { ZoneClock } from '$lib/format/zone-clock'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'

  interface Props {
    site: SiteStore
    /** Every charger's planned charging. */
    windows: readonly PlannedCharge[]
    /** The plan in one sentence. */
    line: string
    zone?: string | undefined
  }

  let { site, windows, line, zone }: Props = $props()

  /** The longest silence between two frames while readings stream. */
  const SOURCE_GAP_MS = 3_500
  const COLOR = 'var(--energy-mobility)'
  /** The least the scale reaches, so a quiet car's noise stays small. */
  const FLOOR_W = 3_700

  const clock = $derived(new ZoneClock(zone))

  // Each frame moves now; between frames a slow beat keeps the window rolling.
  let beat = $state(Date.now())
  $effect(() => {
    const t = setInterval(() => (beat = Date.now()), 15_000)
    return () => clearInterval(t)
  })
  const nowMs = $derived.by(() => {
    void site.session
    void beat
    return Date.now()
  })

  // The ledger, asked when the page opens and again when the hour turns.
  const energy = new CarEnergyStore(untrack(() => site))
  const hour = $derived(Math.floor(nowMs / 3_600_000))
  askWhenLive(
    untrack(() => site),
    () => (site.documentVisible && site.session.caps.has(CAP_API_PASSTHROUGH) ? `car energy ${hour}` : null),
    () => energy.load(Date.now() - HISTORY_MS)
  )

  const observations = $derived.by(() => {
    void site.session
    return site.recentField(FID.EV_W).map((s) => ({ t: s.t, v: s.v }))
  })
  const gapMs = $derived(Math.max(SOURCE_GAP_MS, JOIN_PERIODS * (readPeriod(observations) ?? 1_000)))
  const history = $derived(carSamples(energy.hours, nowMs - HISTORY_MS))
  const ahead = $derived(carAhead(windows, nowMs))
  const live = $derived(
    isLive(nodeFreshness({
      fid: FID.EV_W,
      session: site.session,
      carrier: site.carrier,
      streamQuietMs: site.sinceLastFrameMs,
      shelfMs: site.carrier === 'cache' && site.cachedAtMs !== null ? Math.max(0, nowMs - site.cachedAtMs) : null,
      fallback: site.lastFrameAtMs === null ? 'stale' : site.srcState,
    }))
  )

  const series = $derived<TimelineSeries[]>([
    { key: 'car', color: COLOR, twoWay: false, stepMs: CAR_STEP_MS, history, observations, gapMs, ahead, live },
  ])

  let view = $state<TimelineWindow>(carOpening(Date.now()))
  const shown = $derived(following(view, nowMs, clock))

  function read(ms: number) {
    const r = readingAt(ms, { history, sampleMs: CAR_STEP_MS, observations, gapMs, nowMs, ahead })
    return { words: readingWords(r, ms, clock), watts: readingWatts(r), color: COLOR }
  }

  const empty = $derived(emptyWords({
    node: 'car', window: shown, nowMs, history, sampleMs: CAR_STEP_MS, observations, ahead,
    loaded: energy.loaded, problem: energy.loaded ? null : energy.problem,
  }))

</script>

<section class="car-plan" aria-label="Plan">
  <div class="window">
    <h2 class="kicker">{windowLabel(shown, nowMs, clock)}</h2>
    <button type="button" class="back" class:away={!atCarOpening(view)} disabled={atCarOpening(view)} aria-hidden={atCarOpening(view)}
      data-testid="car-timeline-now" onclick={() => (view = carOpening(Date.now()))}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3 2.5 6l3 3M2.5 6h7a4 4 0 0 1 0 8H7" /></svg>
      Now
    </button>
  </div>
  <div class="chart">
    <NodeTimeline
      {series}
      bind:view
      {nowMs}
      {clock}
      floorW={FLOOR_W}
      {read}
      {empty}
      label="Car"
      valueText={windowLabel(shown, nowMs, clock)}
    />
  </div>
  <p class="line" data-testid="car-plan">{line}</p>
</section>

<style>
  .car-plan {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 28px;
  }

  .window {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .kicker {
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--fg-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .back {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 32px;
    font-size: 13px;
    font-weight: 600;
    color: var(--fg);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--motion-fast, 150ms) ease-out;
  }

  .back.away {
    opacity: 1;
    pointer-events: auto;
  }

  .back svg {
    width: 13px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The chart reaches the page's edges, as the iPhone's does. */
  .chart {
    height: 190px;
    margin: 0 calc(-1 * var(--space-4) + 4px);
  }

  /* Two lines held, so a longer plan never moves what is under it. */
  .line {
    min-height: calc(2 * 1.35em);
    font-size: 15px;
    line-height: 1.35;
    color: var(--fg-dim);
    font-variant-numeric: tabular-nums;
  }
</style>
