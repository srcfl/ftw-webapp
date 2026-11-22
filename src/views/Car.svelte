<!--
  The car, as the iPhone's car view. Its name sits over the ring; with more
  than one car the name is a menu of them all, so a car that is away is one
  tap from its goal. A ring holds the level, lit clockwise from twelve in
  the car's colour only while live and in ink when FTW assumes it, with the
  goal marked across it. Then what the charger does and whether the plan
  makes the goal, the goal itself, the car on the one timeline (six hours
  back, eighteen ahead), how full the car is, and while it is plugged in the
  speed Charge now runs at and the home battery's help. Plan · Charge now ·
  Pause stay at the foot, with the receipt log in room of its own.

  On a box that lists der.car the car is its own: its name, level and goal
  come from GET /api/cars and change with car.soc.set and car.goal.set. A
  plug-in the box asks about opens on "Which car?" (session.car.set), and
  one it cannot name says it is a visitor's. Any other box keeps the charger
  as its car.
-->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { CarStore } from '$lib/state/car.svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { householdZone, isLive, percent } from '$lib/state/status-line'
  import {
    LEVEL_PRESETS,
    NO_GOAL,
    SUGGESTED_GOAL,
    carLimit,
    carName,
    carOrigin,
    chargerStatus,
    goalLine,
    goalPct,
    isGuess,
    levelFigure,
    levelOrigin,
    planLine,
    readiness,
    readinessText,
    ringOrigin,
    sessionLine,
    stepped,
    unpluggedLine,
  } from '$lib/format/car'
  import {
    DURATIONS,
    DURATION_START,
    HOLD_CHOICES,
    RESERVE_MAX,
    RESERVE_MIN,
    RESERVE_START,
    batteryHint,
    choiceOf,
    durationText,
    holdChoice,
    reserveStep,
    speedRange,
    speedText,
    stepReceipt,
    stepText,
    stepTone,
    tapSends,
    timeLeft,
    type HoldChoice,
    type Step,
  } from '$lib/format/car-command'
  import { chargeCurrent, type Loadpoint } from '$lib/format/ev'
  import { FID } from '$lib/format/explanation'
  import { chargerLine, choiceReceipt, choiceText, identified, unnamed } from '$lib/format/cars'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import LevelRing from '$lib/ui/LevelRing.svelte'
  import Receipt from '$lib/ui/Receipt.svelte'
  import Row from '$lib/ui/Row.svelte'
  import { portal } from '$lib/ui/portal'
  import CarTimeline from './CarTimeline.svelte'
  import GoalSheet from './GoalSheet.svelte'
  import { wideWindow } from '$lib/ui/pane.svelte'
  import WhichCar from './WhichCar.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    /** The page's title for the bar above it. The car's name sits over its ring. */
    title?: string
  }

  let { site, title = $bindable('Car') }: Props = $props()

  const store = new CarStore(untrack(() => site))
  onDestroy(() => store.destroy())

  /** The car or the charger the page was opened on, from #/car?car=… or #/car?charger=… */
  function requested(): { car: string | null; charger: string | null } {
    const [, query = ''] = location.hash.split('?')
    const q = new URLSearchParams(query)
    return { car: q.get('car'), charger: q.get('charger') }
  }
  let opened = $state(requested())
  const chargerId = $derived(opened.charger)
  /** A car picked by its name over the ring, also one that is away. */
  let picked = $state<string | null>(null)
  $effect(() => {
    const read = () => {
      if (!location.hash.replace(/^#\/?/, '').startsWith('car')) return
      opened = requested()
      picked = null
    }
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  })

  // The clock the ages and the plan read by, and the five-second ask, as the
  // old sheet asked. The page is mounted only while it is open.
  let now = $state(Date.now())
  let epoch = $state(Math.floor(Date.now() / 5_000))
  $effect(() => {
    const t = setInterval(() => {
      now = Date.now()
      epoch = Math.floor(now / 5_000)
    }, 1_000)
    return () => clearInterval(t)
  })
  const passthrough = $derived(site.session.caps.has(CAP_API_PASSTHROUGH))
  askWhenLive(
    untrack(() => site),
    () => (site.documentVisible && passthrough ? `car ${epoch}` : null),
    () => store.load()
  )

  const zone = $derived(householdZone(site.session.box?.tz))
  const live = $derived(isLive(site))
  const canControl = $derived(site.canConfigure)
  const heard = $derived(site.heardFromBox)

  // ---------- which charger, which car ----------

  const points = $derived(store.loadpoints.points)
  /**
   * The car, on a box that keeps cars: the one picked, the one named, the one
   * on the charger named, or the first, unless a charger asks which car is on
   * it. Null for a plug-in the box cannot name.
   */
  const car = $derived.by(() => {
    if (!store.keepsCars) return null
    const named = store.car(picked) ?? store.car(opened.car)
    if (named) return named
    if (chargerId) {
      const at = points.find((p) => p.id === chargerId)
      return at ? store.carOn(at) : null
    }
    if (store.asking.length) return null
    return store.ordered[0] ?? null
  })
  /** The charger: the car's while it is on one; else the one that asks, the one named, a plugged one or the first. */
  const lp = $derived.by<Loadpoint | null>(() => {
    if (car) return store.chargerOf(car)
    if (store.keepsCars && !chargerId && store.asking[0]) return store.asking[0]
    return points.find((p) => p.id === chargerId) ?? points.find((p) => p.pluggedIn) ?? points[0] ?? null
  })
  $effect(() => {
    title = 'Car'
  })
  const loaded = $derived(store.loadpoints.loaded && (!store.keepsCars || store.carsReadAt !== null))

  /** A plug-in on a box that keeps cars whose car it cannot name: it asks, or it is a visitor's. */
  const asking = $derived(!car && store.keepsCars && lp?.carIdentifiedBy === 'asking' && !!lp.session)
  const visitor = $derived(!car && store.keepsCars && !!lp && unnamed(lp) && !asking)

  // ---------- the name, and with more than one car a menu of them ----------

  let menuOpen = $state(false)
  let nameEl = $state<HTMLButtonElement | null>(null)
  let menuAt = $state({ x: 0, y: 0, w: 0 })
  function openMenu() {
    if (!nameEl) return
    const r = nameEl.getBoundingClientRect()
    const w = Math.min(280, innerWidth - 32)
    menuAt = { x: Math.min(Math.max(16, r.left + r.width / 2 - w / 2), innerWidth - 16 - w), y: r.bottom + 6, w }
    menuOpen = true
  }
  function pick(id: string) {
    menuOpen = false
    picked = id
    correcting = false
    // The address names the car, so a reload opens on it.
    history.replaceState(history.state, '', `${location.pathname}${location.search}#/car?car=${encodeURIComponent(id)}`)
  }

  const level = $derived(store.level(lp, car, now))
  const schedule = $derived(store.schedule(lp, car))
  const goal = $derived(goalPct(schedule))
  const windows = $derived(lp ? (store.loadpoints.windows[lp.id] ?? []) : [])
  /** Every charger's planned charging, for the timeline. */
  const allWindows = $derived(Object.values(store.loadpoints.windows).flat())
  const goalSave = $derived(store.goalSaveOf(car?.id ?? lp?.id))
  const choice = $derived(lp && car ? (store.choice[lp.id] ?? null) : null)
  const ready = $derived(lp ? readiness(lp, schedule, level, store.shortfallWh[lp.id], now, zone) : null)
  /** A plug-in, or a car the box keeps: something to say a level of. */
  const hasCar = $derived(!!car || !!lp?.pluggedIn)

  // The plan's own number for the goal, read again whenever the car's plan changes.
  askWhenLive(
    untrack(() => site),
    () => {
      if (!passthrough || !lp?.pluggedIn || !schedule) return null
      const w = windows.map((x) => `${x.fromMs}-${x.toMs}`).join(',')
      return `shortfall ${lp.id} ${lp.planPending} ${lp.planOutdated} ${goalLine(schedule)} ${lp.manualActive} ${w}`
    },
    () => store.loadShortfall()
  )

  // MEASURED: lane 0 shows the car doing what was asked.
  $effect(() => {
    const evW = site.session.fields.get(FID.EV_W)
    const l = live
    untrack(() => store.notice(evW, l, Date.now()))
  })

  // ---------- the controls ----------

  const holdStep = $derived(lp ? store.standing('hold', lp.id) : null)
  const levelStep = $derived(store.standing('level', car?.id ?? lp?.id))
  const surplusStep = $derived(store.standing('surplus', car?.id ?? lp?.id))
  const boostStep = $derived(lp ? store.standing('boost', lp.id) : null)

  const current = $derived(lp ? holdChoice(lp) : null)
  const asked = $derived(holdStep && !holdStep.result ? choiceOf(holdStep.ask) : null)

  function tap(choice: HoldChoice) {
    if (!lp) return
    if (choice === current && choice === 'plan' && canControl) {
      editing = true
      return
    }
    if (!tapSends(choice, lp) || store.sending('hold')) return
    void store.hold(lp, choice)
  }

  const chosenLevel = $derived(store.levelWanted ?? level?.pct ?? null)
  /** A level the car reported is corrected only on purpose. */
  let correcting = $state(false)
  const fromCar = $derived(level?.origin === 'car' || level?.origin === 'carEarlier')

  /** The slider's amps until the box answers the release. */
  let held = $state<number | null>(null)
  const amps = $derived(lp ? (held ?? store.speed(lp)) : 0)
  async function release(value: number) {
    if (!lp) return
    held = value
    await store.setSpeed(lp, value)
    held = null
  }

  let reservePct = $state(RESERVE_START)
  let durationS = $state<number>(DURATION_START)
  const hasBattery = $derived(site.session.fields.has(FID.BATTERY_SOC))
  const surplusOn = $derived(store.surplusOnly(lp, car))
  const hint = $derived(lp ? batteryHint(lp, surplusOn) : null)

  let editing = $state(false)

  function receiptOf(s: Step | null) {
    return s ? stepReceipt(s, lp) : null
  }
</script>

{#snippet holdIcon(choice: HoldChoice, waiting: boolean)}
  <svg class="icon" class:turning={waiting} viewBox="0 0 24 24" aria-hidden="true">
    {#if waiting}
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-dasharray="1.5 3.2" stroke-linecap="round" />
    {:else if choice === 'plan'}
      <path fill-rule="evenodd" d="M7 2.5a1 1 0 0 1 1 1V4h8v-.5a1 1 0 1 1 2 0V4h.5A2.5 2.5 0 0 1 21 6.5v5.2a6 6 0 0 0-2-1V9H5v9.5c0 .3.2.5.5.5h5.6a6 6 0 0 0 1 2H5.5A2.5 2.5 0 0 1 3 18.5v-12A2.5 2.5 0 0 1 5.5 4H6v-.5a1 1 0 0 1 1-1Zm10 10a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm-.8 1.8v3l2.4 1.4.7-1.1-1.8-1v-2.3Z" />
    {:else if choice === 'chargeNow'}
      <path d="M13.2 2.2 4.6 13.1c-.4.5 0 1.2.6 1.2h5.3l-1.3 7.2c-.1.7.8 1.1 1.2.5l8.6-10.9c.4-.5 0-1.2-.6-1.2h-5.3l1.3-7.2c.1-.7-.8-1.1-1.2-.5Z" />
    {:else}
      <rect x="6" y="4" width="4.2" height="16" rx="1.4" /><rect x="13.8" y="4" width="4.2" height="16" rx="1.4" />
    {/if}
  </svg>
{/snippet}

<div class="page">

  {#if site.session.phase === 'streaming' && !passthrough}
    <p class="note" role="status">This box cannot show the car yet. It may need an update.</p>
  {:else if !loaded}
    <!-- The shape of the page, not a spinner. -->
    <div class="placeholder" aria-hidden="true">
      <LevelRing pct={0} tint="var(--energy-mobility)" lit={false} size={196}><span class="figure faint">—</span></LevelRing>
      <p class="said">Plugged in · charges at 01:00</p>
      <p class="said">80 % by 07:00 on weekdays</p>
    </div>
    {#if store.loadpoints.error || store.carsError}<p class="note" role="status">{store.loadpoints.error ?? store.carsError}</p>{/if}
  {:else if !lp && !car}
    <p class="note">This box has no charger.</p>
  {:else}
    {#if asking && lp}
      <WhichCar {lp} {store} canChoose={store.canControl} />
    {:else if visitor}
      <!-- A plug-in the box cannot name and no longer asks about. -->
      <div class="visitor">
        <p class="status">A visitor's car</p>
        <p class="dim small">FTW does not know this car, so it shows no level.</p>
      </div>
    {/if}
    <!-- The level, in a ring; a tap opens the goal. -->
    <section class="hero" aria-label="Level">
      {#if car}
        {#if store.cars.length > 1}
          <button type="button" class="name pick" bind:this={nameEl} aria-haspopup="menu" aria-expanded={menuOpen}
            aria-label="{carName(car)}. Show another car" data-testid="car-name" onclick={openMenu}>
            <span>{carName(car)}</span>
            <svg viewBox="0 0 14 8" aria-hidden="true"><path d="m1.5 1.5 5.5 5 5.5-5" /></svg>
          </button>
        {:else}
          <p class="name" data-testid="car-name">{carName(car)}</p>
        {/if}
      {/if}
      <button type="button" class="ring-button" disabled={!canControl || !heard} aria-label="Change the goal" onclick={() => (editing = true)}>
        <LevelRing
          pct={level?.pct ?? 0}
          goalPct={goal}
          goalLabel={goal === null ? null : percent(goal)}
          tint="var(--energy-mobility)"
          lit={!!level && level.origin !== 'assumed' && live}
          size={196}
        >
          <span class="middle">
            <span class="figure" class:faint={!level || level.origin === 'assumed'} data-testid="car-level">{level ? levelFigure(level) : '—'}</span>
            {#if goal === null && canControl}<span class="set-goal">Set a goal</span>{/if}
          </span>
        </LevelRing>
      </button>
      <p class="origin" data-testid="car-origin">
        {#if level}{car ? carOrigin(car, level, now, zone) : ringOrigin(level, now, zone)}{:else}Level unknown{/if}
      </p>
      {#if car && carLimit(car, goal)}<p class="origin">{carLimit(car, goal)}</p>{/if}
      {#if store.loadpoints.error ?? store.carsError}<p class="stale">{store.loadpoints.error ?? store.carsError}</p>{/if}
    </section>

    <!-- What the charger does now, and whether the plan makes the goal. -->
    <section class="now" aria-label="Charging">
      {#if lp}
        <!-- Which charger, only where there is more than one. -->
        {#if car && points.length > 1}<p class="dim small" data-testid="car-charger">{chargerLine(lp)}</p>{/if}
        <p class="status" aria-live="polite">{chargerStatus(lp, windows, zone)}</p>
        {#if sessionLine(lp)}<p class="dim">{sessionLine(lp)}</p>{/if}
        {#if ready}
          <p class="ready" data-short={ready.kind === 'short'}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              {#if ready.kind === 'short'}<path d="M10 2 19 17.5H1Z" /><path class="cut" d="M10 8v4.5M10 15v.2" />{:else}<circle cx="10" cy="10" r="8.2" /><path class="tick" d="m6.2 10.3 2.6 2.6 5-5.2" />{/if}
            </svg>
            <span>{readinessText(ready, level, now, zone)}</span>
          </p>
        {/if}
        {#if car && identified(lp, store.cars)}<p class="dim small">{identified(lp, store.cars)}</p>{/if}
        <!-- The tap that named this car, until its receipt fades. -->
        {#if choice && choice.carId === car?.id}
          {@const said = choiceText(choice, store.cars)}
          <div class="named"><Receipt receipt={choiceReceipt(choice)} text={said.text} tone={said.tone} /></div>
        {/if}
      {:else}
        <p class="status">Not plugged in</p>
        {#if unpluggedLine(schedule, level?.pct ?? null, now, zone)}<p class="dim">{unpluggedLine(schedule, level?.pct ?? null, now, zone)}</p>{/if}
      {/if}
    </section>

    <!-- The goal, then the car's own choice of spare solar beside it. -->
    <section class="block" aria-label="Goal">
      <h2 class="kicker">Goal</h2>
      {#if schedule}
        <button type="button" class="goal-row" disabled={!canControl || !heard} onclick={() => (editing = true)}>
          <span data-testid="car-goal">{goalLine(schedule)}</span>
          {#if canControl}<svg viewBox="0 0 8 14" aria-hidden="true"><path d="m1.5 1.5 5 5.5-5 5.5" /></svg>{/if}
        </button>
      {:else}
        <p class="body">{NO_GOAL}</p>
        {#if canControl}
          <div class="pair">
            <button type="button" class="pill ink" disabled={!heard || goalSave?.kind === 'saving'}
              onclick={() => void store.saveGoal(lp, car, SUGGESTED_GOAL.socPct, SUGGESTED_GOAL.clock, true, SUGGESTED_GOAL.days)}>
              Use {goalLine({ socPct: SUGGESTED_GOAL.socPct, timeOfDayMin: SUGGESTED_GOAL.clock, timeOfDayMinUtc: 0, recurring: true, days: SUGGESTED_GOAL.days })}
            </button>
            <button type="button" class="pill" disabled={!heard} onclick={() => (editing = true)}>Change</button>
          </div>
        {/if}
      {/if}
      {#if goalSave && !editing}
        <p class="dim" class:alarm={goalSave.kind === 'failed'} role="status">
          {goalSave.kind === 'failed' ? goalSave.help : goalSave.kind === 'saving' ? 'Saving the goal…' : goalSave.kind === 'removed' ? 'Goal removed.' : 'Goal saved. FTW is updating the plan.'}
        </p>
      {/if}
      {#if schedule && canControl}
        <div class="switch">
          <div><Row label="Only spare solar" toggle={{ checked: surplusOn, onchange: () => void store.setSurplusOnly(lp, car, !surplusOn) }} disabled={!heard || store.sending('surplus')} testid="car-surplus" /></div>
          <Receipt receipt={receiptOf(surplusStep)} text={surplusStep ? stepText(surplusStep, lp) : ''} tone={surplusStep ? stepTone(surplusStep) : 'working'} hint="It may miss its goal." />
        </div>
      {/if}
    </section>

    <!-- The car on the one timeline: what it charged, and the plan's charging ahead. -->
    {#if lp}
      <CarTimeline {site} windows={allWindows} {zone}
        line={lp.pluggedIn && !lp.manualActive && !lp.planPending && !lp.planOutdated ? planLine(windows, now, zone) : ''} />
    {/if}

    <!-- How full the car is, told by tap. Each tap goes to the box at once. -->
    {#if hasCar}
      <section class="block" aria-label="How full is the car?">
        {#if fromCar && !correcting}
          {#if canControl}<button type="button" class="quiet" onclick={() => (correcting = true)}>Correct the level</button>{/if}
        {:else}
          <h2 class="kicker">How full is the car?</h2>
          {#if !level || level.origin === 'assumed'}
            <p class="body">{canControl ? 'Level unknown. Choose it below.' : 'Level unknown'}</p>
          {:else if !car}
            <p class="body dim">{levelOrigin(level, zone)}</p>
          {/if}
          {#if canControl}
            {@const at = chosenLevel ?? 20}
            <div class="chips" role="group" aria-label="Set the level">
              {#each LEVEL_PRESETS as pct (pct)}
                <button type="button" class="pill" class:ink={Math.round(at) === pct} aria-pressed={Math.round(at) === pct} disabled={!heard}
                  onclick={() => void store.setLevel(lp, car, pct)}>{percent(pct)}</button>
              {/each}
            </div>
            <div class="steps">
              <button type="button" class="pill" disabled={!heard} aria-label="Set {percent(stepped(at, false))}" onclick={() => void store.setLevel(lp, car, stepped(at, false))}>−5</button>
              <button type="button" class="pill" disabled={!heard} aria-label="Set {percent(stepped(at, true))}" onclick={() => void store.setLevel(lp, car, stepped(at, true))}>+5</button>
            </div>
          {/if}
          <Receipt receipt={receiptOf(levelStep)} text={levelStep ? stepText(levelStep, lp) : ''} tone={levelStep ? stepTone(levelStep) : 'working'} />
        {/if}
      </section>
    {:else if lp && !lp.pluggedIn}
      <section class="block">
        <h2 class="kicker">How full is the car?</h2>
        <p class="body">Plug in the car to tell FTW its level.</p>
      </section>
    {/if}

    {#if lp?.pluggedIn && canControl}
      {@const range = speedRange(lp)}
      <!-- The speed Charge now runs at, sent when the finger lets go. -->
      <section class="block" aria-label="Charging speed">
        <h2 class="kicker">Charging speed</h2>
        <p class="speed" data-testid="car-speed">{speedText(lp, amps)}</p>
        <div class="slider-row">
          <span>{range.minA}&nbsp;A</span>
          <input
            type="range"
            min={range.minA}
            max={range.maxA}
            step="1"
            value={amps}
            aria-label="Charging speed"
            aria-valuetext={speedText(lp, amps)}
            disabled={!heard || store.sending('hold')}
            oninput={(e) => (held = Number(e.currentTarget.value))}
            onchange={(e) => void release(Number(e.currentTarget.value))}
          />
          <span>{range.maxA}&nbsp;A</span>
        </div>
      </section>

      {#if hasBattery && hint}
        {@const on = lp.boostActive}
        <!-- The home battery's help for a while: what it keeps, for how long, one button. -->
        <section class="block" aria-label="Home battery">
          <h2 class="kicker">Home battery</h2>
          <p class="body" class:strong={on}>{on ? 'The home battery may charge the car now.' : 'Let the home battery charge the car for a while.'}</p>
          <div class="pair-row">
            <span class="dim">{on ? 'Keeps at least' : 'Keep at least'}</span>
            {#if on}
              <span class="value">{percent(lp.boostReservePct ?? reservePct)}</span>
            {:else}
              <span class="value">{percent(reservePct)}</span>
              <span class="reserve">
                <button type="button" aria-label="Keep five percent less" disabled={reservePct <= RESERVE_MIN} onclick={() => (reservePct = reserveStep(reservePct, false))}>−</button>
                <button type="button" aria-label="Keep five percent more" disabled={reservePct >= RESERVE_MAX} onclick={() => (reservePct = reserveStep(reservePct, true))}>+</button>
              </span>
            {/if}
          </div>
          <div class="pair-row">
            <span class="dim">{on ? 'Time left' : 'For how long'}</span>
            {#if on && lp.boostExpiresAtMs !== null}
              <span class="value">{timeLeft(lp.boostExpiresAtMs, now)}</span>
            {:else}
              <span class="durations" role="group" aria-label="For how long">
                {#each DURATIONS as s (s)}
                  <button type="button" class:chosen={durationS === s} aria-pressed={durationS === s} onclick={() => (durationS = s)}>{durationText(s)}</button>
                {/each}
              </span>
            {/if}
          </div>
          <button
            type="button"
            class="pill wide"
            disabled={!heard || store.sending('boost') || (!on && hint.blocks)}
            onclick={() => void (on ? store.stopBoost(lp) : store.startBoost(lp, reservePct, durationS))}
          >
            {store.sending('boost') ? 'Sending to FTW…' : on ? 'Stop' : `Start for ${durationText(durationS)}`}
          </button>
          <Receipt receipt={receiptOf(boostStep)} text={boostStep ? stepText(boostStep, lp) : ''} tone={boostStep ? stepTone(boostStep) : 'working'} hint={hint.text} />
        </section>
      {/if}
    {/if}

    {#if lp?.pluggedIn && canControl}
      <!-- Plan · Charge now · Pause, always in these places. The one the box
           reports is in ink; the one asked for turns while it travels. -->
      <div class="bar">
        <div class="hold" class:wide={wideWindow.current} role="group" aria-label="Charging">
          {#each HOLD_CHOICES as h (h.choice)}
            {@const chosen = asked === null && current === h.choice}
            {@const waiting = asked === h.choice}
            <button
              type="button"
              class:chosen
              aria-pressed={chosen}
              disabled={!heard || waiting}
              data-testid="car-{h.choice}"
              onclick={() => tap(h.choice)}
            >
              {@render holdIcon(h.choice, waiting)}
              <span>{h.title}</span>
            </button>
          {/each}
        </div>
        <Receipt receipt={receiptOf(holdStep)} text={holdStep ? stepText(holdStep, lp) : ''} tone={holdStep ? stepTone(holdStep) : 'working'} hint="Runs until you go back to the plan or unplug." />
      </div>
    {/if}
  {/if}
</div>

{#if menuOpen && car}
  <div class="menu-layer" use:portal>
    <div class="menu-backdrop" onclick={() => (menuOpen = false)} aria-hidden="true"></div>
    <div class="menu" role="menu" aria-label="Cars" style:left="{menuAt.x}px" style:top="{menuAt.y}px" style:width="{menuAt.w}px">
      {#each store.ordered as other (other.id)}
        <button type="button" role="menuitemradio" aria-checked={other.id === car.id} data-testid="car-pick-{other.id}" onclick={() => pick(other.id)}>
          <svg class="tick" class:shown={other.id === car.id} viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3.2L13 4.8" /></svg>
          <span>{carName(other)}</span>
        </button>
      {/each}
    </div>
  </div>
{/if}

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') menuOpen = false }} />

{#if editing}
  <GoalSheet
    {schedule}
    {zone}
    save={goalSave}
    onsave={(socPct, clock, recurring, days) => store.saveGoal(lp, car, socPct, clock, recurring, days)}
    onremove={() => store.removeGoal(lp, car)}
    onclose={() => (editing = false)}
  />
{/if}

<style>
  .page {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 640px;
    min-height: 100%;
    margin-inline: auto;
    padding: 0 var(--space-4);
  }

  .note {
    padding: var(--space-5) 0;
    color: var(--fg-dim);
  }

  .placeholder {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-5);
    padding-top: var(--space-5);
  }

  .placeholder .said {
    color: transparent;
    border-radius: 4px;
    background: var(--line);
  }

  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: var(--space-4) 0 0;
    text-align: center;
  }

  .ring-button {
    padding: 0 40px 8px;
    border-radius: 50%;
  }

  /* The car's name over its ring; with more than one car a menu of them. */
  .name {
    max-width: 100%;
    margin-bottom: 8px;
    font-size: 20px;
    font-weight: 600;
    color: var(--fg);
    overflow-wrap: anywhere;
  }

  .name.pick {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    min-height: 44px;
    padding: 6px 4px;
  }

  .name.pick svg {
    flex: none;
    width: 12px;
    height: 8px;
    fill: none;
    stroke: var(--fg-dim);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .visitor {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-top: var(--space-4);
  }

  .small {
    font-size: 13px;
  }

  .named {
    padding-top: 6px;
  }

  .menu-layer {
    position: fixed;
    inset: 0;
    z-index: var(--z-overlay);
  }

  .menu-backdrop {
    position: absolute;
    inset: 0;
  }

  .menu {
    position: fixed;
    z-index: var(--z-sheet);
    display: grid;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface-elevated);
    box-shadow: 0 12px 32px var(--scrim);
    animation: pop var(--motion-fast) var(--ease);
  }

  .menu button {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 0 var(--space-4);
    font-size: 16px;
    color: var(--fg);
    text-align: left;
  }

  .menu button + button {
    border-top: 1px solid var(--line-soft);
  }

  .menu button:active {
    background: var(--surface-raised);
  }

  .tick {
    flex: none;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: var(--fg);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    visibility: hidden;
  }

  .tick.shown {
    visibility: visible;
  }

  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }

  .ring-button:disabled {
    opacity: 1;
    cursor: default;
  }

  .middle {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .figure {
    font-family: var(--sans);
    font-size: 46px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
    white-space: nowrap;
  }

  .figure.faint {
    color: var(--fg-muted);
  }

  .set-goal {
    font-size: 14px;
    color: var(--fg-dim);
  }

  .origin {
    font-size: 15px;
    color: var(--fg-dim);
  }

  .stale {
    font-size: 13px;
    color: var(--alarm);
  }

  .now {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: var(--space-5);
  }

  .status {
    font-size: 16px;
    font-weight: 500;
  }

  .dim {
    font-size: 15px;
    color: var(--fg-dim);
  }

  .alarm {
    color: var(--alarm);
  }

  .ready {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    font-size: 16px;
    font-weight: 500;
  }

  .ready svg {
    flex: none;
    width: 20px;
    height: 20px;
    margin-top: 1px;
    fill: none;
    stroke: var(--fg-dim);
    stroke-width: 1.4;
  }

  .ready .tick {
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .ready[data-short='true'] svg {
    fill: var(--alarm);
    stroke: none;
  }

  .ready[data-short='true'] .cut {
    stroke: var(--surface);
    stroke-width: 2;
    stroke-linecap: round;
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 28px;
  }

  .kicker {
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--fg-muted);
  }

  .body {
    font-size: 16px;
  }

  .body.strong {
    font-weight: 600;
  }

  .goal-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: 44px;
    font-size: 18px;
    font-weight: 600;
    text-align: left;
    color: var(--fg);
  }

  .goal-row:disabled {
    cursor: default;
  }

  .goal-row svg {
    flex: none;
    width: 8px;
    height: 14px;
    fill: none;
    stroke: var(--fg-muted);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The switch row without its card: space, not boxes. */
  .switch {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .switch :global(.ftw-row) {
    padding-inline: 0;
    font-weight: 600;
  }

  .pill {
    min-height: 44px;
    padding: 6px 14px;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
    color: var(--fg);
    font-size: 16px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    transition: background var(--motion-fast) var(--ease), color var(--motion-fast) var(--ease);
  }

  .pill.ink {
    background: var(--fg);
    color: var(--surface);
  }

  .pill:disabled {
    opacity: 0.5;
  }

  .pill.wide {
    width: 100%;
  }

  .pair {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
  }

  .chips {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }

  .steps {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .quiet {
    align-self: flex-start;
    min-height: 44px;
    font-size: 14px;
    color: var(--fg-dim);
  }

  .speed {
    font-size: 20px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .slider-row {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: var(--fg-dim);
    white-space: nowrap;
  }

  .slider-row input {
    flex: 1;
    min-width: 0;
    margin: 0;
    accent-color: var(--fg);
  }

  .pair-row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    font-size: 15px;
  }

  .pair-row .dim {
    flex: 1;
  }

  .value {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .reserve,
  .durations {
    display: flex;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
  }

  .reserve button {
    width: 46px;
    height: 32px;
    font-size: 18px;
    font-weight: 600;
    color: var(--fg);
  }

  .reserve button:disabled {
    color: var(--fg-muted);
  }

  .durations button {
    min-height: 32px;
    padding: 0 10px;
    border-radius: var(--radius-pill);
    font-size: 14px;
    font-weight: 600;
    color: var(--fg);
    white-space: nowrap;
  }

  .durations button.chosen {
    background: var(--fg);
    color: var(--surface);
  }

  /* The bar stays at the foot, where the thumb is, over what scrolls. */
  .bar {
    position: sticky;
    bottom: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: auto calc(-1 * var(--space-4)) 0;
    padding: var(--space-3) var(--space-4) var(--space-2);
    border-top: 1px solid var(--line-soft);
    background: var(--surface);
  }

  .block:last-of-type {
    padding-bottom: var(--space-5);
  }

  .hold {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }

  .hold button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 60px;
    padding: 6px 4px;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
    color: var(--fg);
    font-size: 15px;
    font-weight: 600;
    white-space: nowrap;
    transition: background var(--motion-fast) var(--ease), color var(--motion-fast) var(--ease);
  }

  /* A window wider than high: each button one line, its icon beside its
     name, so the bar leaves the car in view. */
  .hold.wide button {
    flex-direction: row;
    gap: 8px;
    min-height: 44px;
  }

  .hold button.chosen {
    background: var(--fg);
    color: var(--surface);
  }

  .hold button:disabled:not(.chosen) {
    opacity: 0.6;
  }

  .icon {
    width: 20px;
    height: 20px;
    fill: currentColor;
  }

  .icon.turning {
    fill: none;
    animation: turn 1.2s linear infinite;
  }

  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .icon.turning {
      animation: none;
    }
  }
</style>
