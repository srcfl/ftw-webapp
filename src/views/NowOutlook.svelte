<!--
  The plan at the foot of Now: the next twelve hours in one strip, the line
  under it and what its colours mean. The iPhone's plan section on Now.

  Loaded after the first frame, because none of it belongs on the path to a
  reading. The plan comes from the session (`plan.get`), the prices from the
  price window, and each car's windows and goal from the charger read Now
  already makes. A box that sends no level on its plan, or no windows with
  its chargers, is read once more in the planner's own document.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte'
  import { PlanStore } from '$lib/state/plan.svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { callBox } from '$lib/state/box-api'
  import type { SiteStatus } from '$lib/state/flow'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import type { Prices } from '$lib/protocol/messages'
  import { FID } from '$lib/format/explanation'
  import { planNowWords } from '$lib/format/control-feedback.js'
  import type { WireLoadpoint } from '$lib/format/ev'
  import { carPlans, forecastFromMpc, livePlanEntry, mpcActions } from '$lib/format/plan-entry'
  import { watchCharging } from '$lib/state/charging-watch'
  import {
    STALE_AFTER_MS, keptMoment, liveMoment, offPlanSentence, priceWhole, waitingMoment,
  } from '$lib/format/plan-glance'
  import { unitFor } from '$vendor/ftw/price-units.js'
  import { priceShown } from '$lib/state/price-shown.svelte'
  import { PRICE_LABEL, choosePrices, priceKind } from '$lib/format/price-shown'
  import PlanStrip from '$lib/ui/PlanStrip.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    status: SiteStatus | null
    statusFresh?: boolean
    statusReceivedAt?: number | null
    active?: boolean
    /** The price row's height, from Now's page (`strip-place.ts`). */
    priceHeight?: number
  }

  let { site, status, statusFresh = false, active = true, priceHeight = 112 }: Props = $props()

  const CAP_PRICE_SPOT = 'price.spot'
  const PRICE_HORIZON_MS = 48 * 3_600_000
  const PRICE_PUBLISH_HOUR = 14
  /** The box replans every quarter of an hour; the strip asks again as often. */
  const REASK_MS = 15 * 60_000
  /** Still trying, and not yet failed: the freshness band's "reaching". */
  const REACHING = new Set(['idle', 'handshaking', 'subscribing', 'failed', 'booting'])

  const plan = new PlanStore(untrack(() => site))
  onDestroy(() => plan.destroy())

  // The plan marks the minute, not the second.
  let nowMs = $state(Date.now())
  onMount(() => {
    const t = setInterval(() => (nowMs = Date.now()), 30_000)
    return () => clearInterval(t)
  })
  const quarter = $derived(Math.floor(nowMs / REASK_MS))

  askWhenLive(
    untrack(() => site),
    () => (active ? `plan ${plan.want} ${quarter}` : null),
    () => plan.load(),
  )

  // The session is replaced on every frame. Each thing read off it is its
  // own value here, so a frame that changes none of them draws nothing.
  const sessionPlan = $derived(plan.plan)

  /** When the box last sent its plan: an answer, or one it pushed. */
  let planAt = $state<number | null>(null)
  $effect(() => {
    if (sessionPlan) planAt = Date.now()
  })

  // ---- Prices ---------------------------------------------------------------

  let prices = $state.raw<Prices | null>(null)
  let priceGen = 0
  const priceEpoch = $derived.by(() => {
    const at = new Date(nowMs)
    return `${at.toDateString()}/${at.getHours() >= PRICE_PUBLISH_HOUR ? 'published' : 'pending'}`
  })
  const priceWanted = $derived(active && site.session.caps.has(CAP_PRICE_SPOT) ? priceEpoch : null)

  askWhenLive(untrack(() => site), () => priceWanted, askForPrices)

  function askForPrices(): Promise<void> {
    const mine = ++priceGen
    const fromMs = new Date(nowMs).setHours(0, 0, 0, 0)
    return site.prices({ fromMs, toMs: fromMs + PRICE_HORIZON_MS }).then((wire) => {
      priceShown.heard(wire)
      if (mine === priceGen) prices = wire
    })
  }

  // ---- The cars, from the charger read Now already makes -----------------------

  type Charger = WireLoadpoint & { target_time?: unknown }
  let chargers = $state.raw<Charger[]>([])
  let chargersKey = ''
  $effect(() => {
    if (!active) return
    return watchCharging(untrack(() => site), (snap) => {
      if (!snap.wire) return
      // Every five seconds; only a change of plan or goal draws again.
      const key = JSON.stringify(snap.wire.map((w: Charger) =>
        [w.id, w.plan_windows, w.plan_pending, w.plan_outdated, w.target_soc, w.target_soc_pct, w.schedule, w.target_time]))
      if (key === chargersKey) return
      chargersKey = key
      chargers = snap.wire
    })
  })

  // A current box sends each slot's level on its plan and each charger's
  // windows with its status. Only an older one is read once more, in the
  // planner's own document.
  let actions = $state.raw<unknown[]>([])
  const docWanted = $derived.by(() => {
    const p = sessionPlan
    if (!active || !p || !site.session.caps.has(CAP_API_PASSTHROUGH)) return null
    const levels = p.slots.some((s) => typeof s.socPermille === 'number')
    const windows = chargers.every((lp) => Array.isArray(lp.plan_windows) || lp.plan_pending === true || lp.plan_outdated === true)
    return levels && windows ? null : `doc ${p.rev} ${quarter}`
  })

  askWhenLive(untrack(() => site), () => docWanted, async () => {
    try {
      actions = mpcActions(await callBox<unknown>(site, { method: 'GET', path: '/api/mpc/plan' }))
    } catch {
      // A box with no planner has no document. The plan still draws.
      actions = []
    }
  })

  const cars = $derived(carPlans(chargers, actions))
  const forecast = $derived(forecastFromMpc(actions))

  // ---- The strip ------------------------------------------------------------

  // The price this device chose to show, in the strip and its header.
  const shown = $derived(prices ? choosePrices(prices, priceShown.choice) : null)
  const currency = $derived(prices?.currency || 'SEK')
  const entry = $derived(livePlanEntry({ plan: sessionPlan, cars, prices: shown?.slots ?? null, currency, forecast }))

  // A box out of reach may have planned again since: what is on screen is
  // the last plan known, dated and grey. A reconnect still under way is not
  // out of reach.
  const away = $derived(
    !(site.carrier === 'relay' || site.carrier === 'webrtc' || site.carrier === 'tunnel') && !REACHING.has(site.session.phase),
  )

  const moment = $derived.by(() => {
    if (!sessionPlan || planAt === null) return waitingMoment(entry, nowMs, plan.problem)
    if (away || nowMs - planAt >= STALE_AFTER_MS) return keptMoment(entry, planAt, nowMs, away)
    return liveMoment(entry, nowMs)
  })

  // The strip stays the plan. Its line says what happens now when that is
  // not the plan.
  const offPlan = $derived(
    moment.state === 'plan' && statusFresh ? offPlanSentence(planNowWords(status?.plan_now)) : null,
  )

  const priceNow = $derived.by(() => {
    const slot = shown?.slots.find((s) => nowMs >= s.startMs && nowMs < s.startMs + s.durationMs)
    return slot ? priceWhole(slot.totalMinor, currency) : null
  })

  const levelNow = $derived.by(() => {
    const permille = site.session.fields.get(FID.BATTERY_SOC)
    return permille === undefined ? null : Math.round(permille / 10)
  })

  const hasCar = $derived(cars.length > 0)
</script>

<section class="outlook" aria-label="Plan ahead">
  <PlanStrip
    {entry}
    {moment}
    {hasCar}
    sentence={offPlan?.text ?? moment.nextText}
    shorter={offPlan?.shorter ?? moment.nextShorter}
    sentenceFirst={offPlan !== null}
    {priceNow}
    unit={unitFor(currency).label.toUpperCase()}
    priceLabel={prices ? PRICE_LABEL[priceKind(priceShown.choice, prices.vatPermille)] : null}
    {levelNow}
    {priceHeight}
    href="#/plan"
    priceHref="#/price"
    legend
  />
</section>

<style>
  /* Now's page places it; it keeps no margin of its own. */
  .outlook {
    display: flex;
    flex-direction: column;
    overflow-anchor: none;
  }
</style>
