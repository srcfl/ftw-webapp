<!--
  Plan — what the box means to do, as the iPhone's Plan tab shows it.

  The next twelve hours round the plan dial, a clock a finger winds on into
  the rest of the plan, or the whole plan the box sent in lanes; the dial is
  the default and the reader's choice is kept on this device. Under either,
  Now's strip: twelve hours under the dial, the whole plan under the lanes
  with the battery's level in a row of its own. Then what each colour means,
  what a change of the reader's own moved, the cheapest hours, the saving,
  when the box planned and the style, and at the foot what can be changed.
  When the batteries do something other than the plan, a block says what
  happens now and why.

  On the dial the strip stands at Now's height and in Now's place
  (`strip-place.ts`, Hannes, 21 Nov 2026), worked out from the same pane and
  the same home, so a switch between the two tabs leaves it where it was;
  the dial takes the room over it, and the rest follows under the fold. The
  lanes, a page too short for Now's and a window wider than high scroll
  from the top.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte'
  import type { SiteStore } from '$lib/state/site.svelte'
  import { PlanStore } from '$lib/state/plan.svelte'
  import { ControlCheck } from '$lib/state/control-check.svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { callBox } from '$lib/state/box-api'
  import { watchCharging } from '$lib/state/charging-watch'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import type { Plan as WirePlan, Prices } from '$lib/protocol/messages'
  import { FID } from '$lib/format/explanation'
  import { toLoadpoint, type WireLoadpoint } from '$lib/format/ev'
  import { carPlans, daylightFrom, forecastFromMpc, livePlanEntry, mpcActions, sells } from '$lib/format/plan-entry'
  import { STALE_AFTER_MS, keptMoment, liveMoment, priceText, priceWhole, reach, waitingMoment } from '$lib/format/plan-glance'
  import { QUARTER_MS, STRIP_QUARTERS, type PlanPass } from '$lib/format/plan-strip'
  import { CAR_ROW, NOW_LAYOUT, STRIP_PLACE, dialPlace, nowIsPage, stripHeight, stripPlaceParts } from '$lib/format/strip-place'
  import { flowReadings } from '$lib/state/flow'
  import { flowLeast, ringReadings } from '$lib/state/ring'
  import { Pane, wideWindow } from '$lib/ui/pane.svelte'
  import { PlanDial } from '$lib/format/plan-dial'
  import { movedLine, savingFromMpc, savingLine, styleLine, summaryLine, type PlanSaving } from '$lib/format/plan-lines'
  import { styleForK } from '$lib/format/plan-prefs'
  import { ZoneClock } from '$lib/format/zone-clock'
  import { unitFor } from '$vendor/ftw/price-units.js'
  import { priceShown } from '$lib/state/price-shown.svelte'
  import { PRICE_LABEL, choosePrices, priceKind } from '$lib/format/price-shown'
  import PlanStrip from '$lib/ui/PlanStrip.svelte'
  import PlanLegend from '$lib/ui/PlanLegend.svelte'
  import PlanDialCard from '$lib/ui/PlanDialCard.svelte'
  import PlanLevers from '$lib/ui/PlanLevers.svelte'

  interface Props {
    site: SiteStore
  }

  let { site }: Props = $props()

  const CAP_PRICE_SPOT = 'price.spot'
  /** Today and tomorrow from local midnight: all the day-ahead market has. */
  const PRICE_HORIZON_MS = 48 * 3_600_000
  const PRICE_PUBLISH_HOUR = 14
  /** The box replans every quarter of an hour; the page asks again as often. */
  const REASK_MS = 15 * 60_000
  /** Still trying, and not yet failed: the freshness band's "reaching". */
  const REACHING = new Set(['idle', 'handshaking', 'subscribing', 'failed', 'booting'])
  const STYLE_KEY = 'ftw.planStyle'

  // The site store is one long-lived object, not a value that changes.
  const plan = new PlanStore(untrack(() => site))
  const check = new ControlCheck(untrack(() => site))
  onDestroy(() => {
    plan.destroy()
    check.destroy()
  })

  // ---- Dial or lanes, kept on this device -----------------------------------

  type Style = 'dial' | 'lanes'
  function stored(): Style {
    try {
      return localStorage.getItem(STYLE_KEY) === 'lanes' ? 'lanes' : 'dial'
    } catch {
      return 'dial'
    }
  }
  let style = $state<Style>(stored())
  function choose(next: Style) {
    style = next
    try {
      localStorage.setItem(STYLE_KEY, next)
    } catch {
      /* the choice holds for this visit */
    }
  }

  // ---- Whether the page is on screen ------------------------------------------

  // The shell hides a tab rather than destroying it. A hidden page has no
  // size, so it asks the box for nothing until it is shown again.
  let root = $state<HTMLDivElement | null>(null)
  let shown = $state(true)
  $effect(() => {
    const el = root
    if (!el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => (shown = el.getClientRects().length > 0))
    watch.observe(el)
    return () => watch.disconnect()
  })

  // The plan marks the minute, not the second.
  let nowMs = $state(Date.now())
  onMount(() => {
    const t = setInterval(() => (nowMs = Date.now()), 30_000)
    return () => clearInterval(t)
  })
  const minute = $derived(Math.floor(nowMs / 60_000) * 60_000)
  const quarter = $derived(Math.floor(nowMs / REASK_MS))

  // ---- What the box is asked for --------------------------------------------

  askWhenLive(untrack(() => site), () => (shown ? `plan ${plan.want} ${quarter}` : null), () => plan.load())

  const sessionPlan = $derived(plan.plan)
  /** When the box last sent its plan: an answer, or one it pushed. */
  let planAt = $state<number | null>(null)
  $effect(() => {
    const p = sessionPlan
    if (!p) return
    planAt = Date.now()
    untrack(() => plan.take(p))
  })

  let prices = $state.raw<Prices | null>(null)
  let priceGen = 0
  const priceEpoch = $derived.by(() => {
    const day = new Date(nowMs)
    return `${day.toDateString()}/${day.getHours() >= PRICE_PUBLISH_HOUR ? 'published' : 'pending'}`
  })
  const priceWanted = $derived(shown && site.session.caps.has(CAP_PRICE_SPOT) ? priceEpoch : null)
  askWhenLive(untrack(() => site), () => priceWanted, () => {
    const mine = ++priceGen
    const fromMs = new Date(nowMs).setHours(0, 0, 0, 0)
    return site.prices({ fromMs, toMs: fromMs + PRICE_HORIZON_MS }).then((wire) => {
      priceShown.heard(wire)
      if (mine === priceGen) prices = wire
    })
  })
  // The price this device chose to show, as on Now.
  const chosen = $derived(prices ? choosePrices(prices, priceShown.choice) : null)

  type Charger = WireLoadpoint & { target_time?: unknown }
  let chargers = $state.raw<Charger[]>([])
  let chargersKey = ''
  $effect(() => {
    if (!shown) return
    return watchCharging(untrack(() => site), (snap) => {
      if (!snap.wire) return
      const key = JSON.stringify(snap.wire)
      if (key === chargersKey) return
      chargersKey = key
      chargers = snap.wire
    })
  })
  const points = $derived(chargers.map(toLoadpoint))

  // The planner's own document: the forecast the dial's sun comes from, the
  // levels and windows an older box leaves off its plan, and the saving.
  let actions = $state.raw<unknown[]>([])
  let saving = $state.raw<PlanSaving | null>(null)
  const docWanted = $derived(
    shown && sessionPlan && site.session.caps.has(CAP_API_PASSTHROUGH) ? `doc ${sessionPlan.rev} ${quarter} ${plan.want}` : null,
  )
  askWhenLive(untrack(() => site), () => docWanted, async () => {
    try {
      const wire = await callBox<unknown>(site, { method: 'GET', path: '/api/mpc/plan' })
      actions = mpcActions(wire)
      saving = savingFromMpc(wire)
    } catch {
      // A box with no planner has no document. The plan still draws.
      actions = []
      saving = null
    }
  })

  // "Are we in control?" for the plan: what the batteries do beside it.
  $effect(() => {
    if (!shown || !site.documentVisible) return
    untrack(() => check.activate())
    return () => check.deactivate()
  })
  $effect(() => {
    void site.session
    untrack(() => check.evaluate())
  })

  // ---- The plan as the page draws it ------------------------------------------

  const forecast = $derived(forecastFromMpc(actions))
  const daylight = $derived(daylightFrom(forecast))
  const cars = $derived(carPlans(chargers, actions))
  const currency = $derived(prices?.currency || 'SEK')
  const timeZone = $derived(site.session.box?.tz ?? null)
  const entryOf = (p: WirePlan | null) =>
    livePlanEntry({ plan: p, cars, prices: chosen?.slots ?? null, currency, forecast, daylight, timeZone })
  const entry = $derived(entryOf(sessionPlan))

  // A box out of reach may have planned again since: what is on screen is
  // the last plan known, dated and grey.
  const away = $derived(
    !(site.carrier === 'relay' || site.carrier === 'webrtc' || site.carrier === 'tunnel') && !REACHING.has(site.session.phase),
  )
  const whole = $derived(reach(entry, minute))
  const moment = $derived.by(() => {
    const to = style === 'lanes' ? whole : undefined
    if (!sessionPlan || planAt === null) return waitingMoment(entry, minute, plan.problem, to)
    if (away || minute - planAt >= STALE_AFTER_MS) return keptMoment(entry, planAt, minute, away, to)
    return liveMoment(entry, minute, to)
  })
  const quarters = $derived(style === 'lanes' ? Math.ceil((moment.toMs - minute) / QUARTER_MS) + 1 : STRIP_QUARTERS)
  const dial = $derived(PlanDial.build(entry, minute, whole))

  /** The pass chosen on the strip, lit on the dial too. */
  let picked = $state.raw<PlanPass | null>(null)
  const lit = $derived(picked ? { startMs: picked.startMs, endMs: picked.endMs } : null)

  // The strip stays the plan. When the batteries do something else, the
  // block says what happens now, and the strip's line says it is the plan.
  const planWords = $derived(moment.state === 'plan' ? check.planWords : null)
  const sentence = $derived(planWords ? `The plan: ${moment.nextText}` : moment.nextText)
  const shorter = $derived(planWords ? moment.nextShorter.map((s) => `The plan: ${s}`) : moment.nextShorter)

  const priceSlot = $derived(chosen?.slots.find((s) => minute >= s.startMs && minute < s.startMs + s.durationMs) ?? null)
  const levelNow = $derived.by(() => {
    const permille = site.session.fields.get(FID.BATTERY_SOC)
    return permille === undefined ? null : Math.round(permille / 10)
  })

  // ---- The lines ------------------------------------------------------------

  const ahead = $derived((entry.battery ?? []).filter((s) => s.startMs + s.durationMs > minute && s.startMs < moment.toMs))
  const legend = $derived({
    sun: style === 'dial' && dial.sun.length > 0,
    sells: ahead.some(sells),
    level: style === 'lanes' && ahead.some((s) => s.levelPct !== null),
  })
  const moved = $derived(plan.move ? movedLine(entryOf(plan.move.before), entry, plan.move.atMs) : null)
  const savingText = $derived(savingLine(saving, currency, minute, timeZone))
  const boxStale = $derived(moment.state === 'boxStale')
  const readAt = $derived(planAt ?? moment.readAtMs)
  const planned = $derived(
    boxStale
      ? "Your box couldn't plan ahead just now, so it runs on safe defaults."
      : readAt === null
        ? 'Reading the plan from your box…'
        : PlanDial.planned(readAt, moment.state === 'old', timeZone),
  )
  const stateLine = $derived(
    boxStale || readAt === null ? planned : `Planned ${new ZoneClock(timeZone).label(readAt)}`,
  )
  const lean = $derived(styleLine(plan.prefs ? styleForK(plan.prefs.safetyK).style : null))
  const summary = $derived(
    moment.state === 'plan' || moment.state === 'old' ? summaryLine(entry, minute, moment.toMs, moment.state === 'plan') : moment.nextText,
  )

  // ---- Now's place for the strip ----------------------------------------------

  /** How far under the bar the page's content starts. */
  const INSET = 12
  const pane = new Pane()
  $effect(() => pane.follow(root))
  // Now's shape, from the nodes its ring draws: whether its car row stands
  // over the strip, and the room its flow needs.
  const nowNodes = $derived(ringReadings(flowReadings(site.session.fields), false).map((r) => r.node))
  const nowCar = $derived(nowNodes.includes('car'))
  const nowLeast = $derived(flowLeast(nowNodes))
  const placed = $derived.by(() => {
    if (style !== 'dial' || wideWindow.current || pane.height <= 0) return null
    const column = pane.height - STRIP_PLACE.foot
    const strip = stripHeight(NOW_LAYOUT.minPrice, true)
    const car = nowCar ? CAR_ROW : null
    if (!nowIsPage(column, strip + (car === null ? 0 : car + STRIP_PLACE.carGap), nowLeast)) return null
    const place = stripPlaceParts(column, strip, car, nowLeast)
    const d = dialPlace(place, Math.min(STRIP_PLACE.readable, pane.width) - 32, INSET)
    return d ? { stripTop: place.top - INSET, dialTop: d.y - INSET, dial: d.side, price: place.price } : null
  })

  /** "Now: discharging 1.2 kW", as the line over the plan's own words. */
  const nowLine = (now: string) => `Now: ${now.charAt(0).toLowerCase()}${now.slice(1)}`
</script>

{#snippet switcher()}
  <div class="switch" role="group" aria-label="Show the plan as">
    <button type="button" aria-pressed={style === 'dial'} aria-label="Dial" data-testid="plan-style-dial" onclick={() => choose('dial')}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.6 2.4" /></svg>
    </button>
    <button type="button" aria-pressed={style === 'lanes'} aria-label="Lanes" data-testid="plan-style-lanes" onclick={() => choose('lanes')}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 16.5h14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /><rect x="4" y="9" width="2.4" height="6" rx="0.8" /><rect x="7.6" y="5" width="2.4" height="10" rx="0.8" /><rect x="11.2" y="7" width="2.4" height="8" rx="0.8" /><rect x="14.4" y="10.5" width="2" height="4.5" rx="0.8" /></svg>
    </button>
  </div>
{/snippet}

{#snippet nowBlock()}
  {#if planWords}
    <section class="now" data-testid="plan-now">
      <p class="now-line">{nowLine(planWords.now)}</p>
      <p class="said">{planWords.plan}</p>
      <p class="why">{planWords.why}</p>
      {#if planWords.then}<p class="why then">{planWords.then}</p>{/if}
    </section>
  {/if}
{/snippet}

{#snippet strip()}
  <PlanStrip
    {entry}
    {moment}
    hasCar={cars.length > 0}
    {quarters}
    {sentence}
    {shorter}
    sentenceFirst={planWords !== null}
    priceNow={priceSlot ? priceWhole(priceSlot.totalMinor, currency) : null}
    unit={unitFor(currency).label.toUpperCase()}
    priceLabel={prices ? PRICE_LABEL[priceKind(priceShown.choice, prices.vatPermille)] : null}
    {levelNow}
    priceHeight={placed ? placed.price : style === 'lanes' ? 56 : 112}
    levelHeight={style === 'lanes' ? 50 : 0}
    legend={placed !== null}
    sun={legend.sun}
    href={null}
    priceHref="#/price"
    bind:picked
  />
{/snippet}

<div class="plan" bind:this={root} data-style={style}>
  {#if style === 'dial'}
    <!-- Placed, the strip stands where Now's does and the dial is centred in
         the room over it. -->
    <div class="top" class:placed={placed !== null} style:padding-top={placed ? `${placed.stripTop}px` : null}>
      <div class="dial" style:top={placed ? `${placed.dialTop}px` : null} style:width={placed ? `${placed.dial}px` : null}>
        <PlanDialCard {dial} grey={moment.grey} {lit} />
      </div>
      <div class="corner">{@render switcher()}</div>
      {@render strip()}
    </div>
    {@render nowBlock()}
  {:else}
    <header class="lanes-head">
      <div class="summary">
        <p class="sum" class:grey={moment.grey} class:placeholder={moment.placeholder} data-testid="plan-summary">{summary}</p>
        <p class="state" class:alarm={boxStale}>{stateLine}</p>
      </div>
      {@render switcher()}
    </header>
    {@render nowBlock()}
    {@render strip()}
  {/if}

  <div class="notes">
    {#if !placed}<PlanLegend sun={legend.sun} sells={legend.sells} level={legend.level} car={cars.length > 0} />{/if}
    {#if moved}<p class="moved" data-testid="plan-moved">{moved}</p>{/if}
    <div class="lines">
      {#if style === 'dial' && dial.cheapestText}<p class="ink2">{dial.cheapestText}</p>{/if}
      {#if savingText}<p class="ink2">{savingText}</p>{/if}
      {#if style === 'dial'}<p class="ink3" class:alarm={boxStale} data-testid="plan-planned">{planned}</p>{/if}
      {#if lean}<p class="ink3">{lean}</p>{/if}
    </div>
  </div>

  <PlanLevers
    {site}
    {plan}
    {points}
    price={priceSlot ? { figure: priceText(priceSlot.totalMinor, currency), perKwh: unitFor(currency).perKwh } : null}
    {moved}
  />
</div>

<style>
  .plan {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    max-width: 640px;
    margin-inline: auto;
    padding: var(--space-3) var(--space-4) var(--space-6);
  }

  .top {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .top.placed .dial {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
  }

  .corner {
    position: absolute;
    top: 0;
    right: 0;
  }

  .switch {
    display: inline-flex;
    flex: none;
    gap: 2px;
    padding: 3px;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
  }

  /* Small enough for the dial's corner, clear of the hours on its rim. */
  .switch button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 28px;
    min-height: 0;
    border-radius: var(--radius-pill);
    color: var(--fg-dim);
  }

  .switch button[aria-pressed='true'] {
    background: var(--surface-elevated);
    color: var(--fg);
  }

  .switch svg {
    width: 18px;
    height: 18px;
    fill: currentColor;
  }

  .lanes-head {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
  }

  .summary {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sum {
    font-size: 17px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--fg);
  }

  .sum.grey {
    color: var(--fg-dim);
  }

  .sum.placeholder {
    color: transparent;
    background: linear-gradient(var(--line) 0 0) 0 0.2em / 80% 0.9em no-repeat;
    border-radius: 4px;
  }

  .state {
    font-size: 13px;
    color: var(--fg-dim);
  }

  .state.alarm,
  .lines .alarm {
    color: var(--alarm);
  }

  .now {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px;
    border-radius: 12px;
    background: var(--surface-raised);
  }

  .now-line {
    font-size: 17px;
    font-weight: 600;
    color: var(--fg);
  }

  .said {
    font-size: 15px;
    color: var(--fg-dim);
  }

  .why {
    font-size: 15px;
    color: var(--fg);
    padding-top: 2px;
  }

  .why.then {
    padding-top: 0;
  }

  .notes {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .moved {
    font-size: 15px;
    font-weight: 500;
    color: var(--fg);
  }

  .lines {
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-family: var(--mono);
    font-size: 11.5px;
    letter-spacing: 0.05em;
  }

  .ink2 {
    color: var(--fg-dim);
  }

  .ink3 {
    color: var(--fg-muted);
  }
</style>
