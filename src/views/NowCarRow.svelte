<!--
  The car under Now's ring: its goal and its level, and a door into the
  charger's sheet. The row is there whenever the ring has a car and holds
  the shape of its two lines until the box has said, so nothing moves when
  the charger answers. A long press (or a right click) offers Charge now,
  Pause and Back to the plan, only where each would change something. The
  iPhone's NowCarRow and CarMenu.

  On a box that keeps cars the row is a car's: the one on a charger, else the
  first, with its name, goal and level, into that car's page. A charger that
  asks which car is on it, or holds a visitor's car, takes the row first.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import type { Loadpoint } from '$lib/format/ev'
  import { portal } from '$lib/ui/portal'
  import type { ChargingSnapshot } from '$lib/state/charging-watch'
  import type { LoadpointsStore } from '$lib/state/loadpoints.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'
  import type { Car } from '$lib/format/car'
  import { householdZone } from '$lib/state/status-line'
  import { CAP_DER_CAR } from '$lib/protocol/contract'

  interface Props {
    site: SiteStore
    /** Light means live: the car's colour only while the home is live. */
    live: boolean
    active?: boolean
    /** Open the charger's sheet. */
    onopen: (loadpointId: string | null) => void
  }

  let { site, live, active = true, onopen }: Props = $props()

  // The same read the ring's car uses. It and the row's words live in a later
  // chunk, so callBox and the charger's words stay off the first frame; the
  // row holds its shape meanwhile.
  let snapshot = $state.raw<ChargingSnapshot>({ points: [], fresh: false })
  let words = $state.raw<typeof import('$lib/format/car-row') | null>(null)
  $effect(() => {
    if (!active) return
    const s = untrack(() => site)
    let stop: (() => void) | undefined
    let cancelled = false
    void Promise.all([import('$lib/state/charging-watch'), import('$lib/format/car-row')]).then(([m, w]) => {
      if (cancelled) return
      words = w
      stop = m.watchCharging(s, (next) => (snapshot = next))
    })
    return () => {
      cancelled = true
      stop?.()
    }
  })

  // ---------- the cars, on a box that keeps them ----------

  const keepsCars = $derived(site.session.caps.has(CAP_DER_CAR))
  let carWords = $state.raw<typeof import('$lib/format/cars') | null>(null)
  let reader = $state.raw<typeof import('$lib/state/cars-read') | null>(null)
  let cars = $state.raw<Car[]>([])
  /** When the box last listed its cars; null until it has, or after a read that failed. */
  let carsReadAt = $state<number | null>(null)
  let carsTried = $state(false)
  $effect(() => {
    if (!active || !keepsCars || carWords) return
    void Promise.all([import('$lib/format/cars'), import('$lib/state/cars-read')]).then(([w, r]) => {
      carWords = w
      reader = r
    })
  })
  // Read once the chargers have answered, and again when a charger shows a
  // car that moved: plugged in, named, asked about, or its level.
  const news = $derived(reader && keepsCars && snapshot.fresh ? reader.carNews(snapshot.points) : null)
  $effect(() => {
    const r = reader
    if (!active || news === null || !r || site.session.phase !== 'streaming') return
    let cancelled = false
    void r.readCars(untrack(() => site)).then(
      (list) => {
        if (cancelled) return
        cars = list
        carsReadAt = Date.now()
        carsTried = true
      },
      () => {
        if (!cancelled) carsTried = true
      }
    )
    return () => {
      cancelled = true
    }
  })

  const zone = $derived(householdZone(site.session.box?.tz))
  /** The row: a car's on a box that keeps them, once they are read; the charger's otherwise. */
  const line = $derived.by(() => {
    if (!words) return null
    if (keepsCars) {
      if (!carsTried) return null
      const row = carWords && carsReadAt !== null ? carWords.carsRow(cars, snapshot.points, carsReadAt, Date.now(), zone) : null
      if (row) return row
    }
    const l = words.carRowLine(snapshot.points)
    return l ? { ...l, href: null as string | null } : null
  })
  const point = $derived<Loadpoint | undefined>(snapshot.points.find((p) => p.id === line?.loadpointId))

  function open() {
    if (line?.href) location.hash = line.href
    else onopen(line?.loadpointId ?? null)
  }

  // ---------- the long-press menu ----------

  let store = $state.raw<LoadpointsStore | null>(null)
  let menu = $state<{ x: number; y: number } | null>(null)
  /** Why the last choice did not go through, said in the row's second line for a moment. */
  let refused = $state<string | null>(null)
  let refusedTimer: ReturnType<typeof setTimeout> | undefined
  const sending = $derived(store?.command.kind === 'sending')
  const actions = $derived(words && site.canConfigure && site.heardFromBox && !sending ? words.carActions(point) : null)
  let rowEl = $state<HTMLButtonElement | null>(null)

  function openMenu() {
    if (!actions || !rowEl) return
    const r = rowEl.getBoundingClientRect()
    menu = { x: Math.max(16, r.right - 220), y: Math.min(r.bottom + 4, window.innerHeight - 160) }
    navigator.vibrate?.(8)
    if (!store) void import('$lib/state/loadpoints.svelte').then((m) => (store ??= new m.LoadpointsStore(site)))
  }

  async function run(choice: 'chargeNow' | 'pause' | 'backToPlan') {
    menu = null
    const lp = point
    if (!lp) return
    const loadpoints = store ?? new (await import('$lib/state/loadpoints.svelte')).LoadpointsStore(site)
    store = loadpoints
    if (choice === 'chargeNow') {
      // The speed Charge now runs at: the box's own while it holds, else the full current.
      const { chargeCurrent, wattsToAmps } = await import('$lib/format/ev')
      const range = chargeCurrent(lp)
      const held = lp.manualActive && (lp.manualChargeW ?? 0) > 0 ? wattsToAmps(lp, lp.manualChargeW!) : range.maxA
      await loadpoints.chargeNow(lp, Math.min(range.maxA, Math.max(range.minA, held)))
    } else if (choice === 'pause') await loadpoints.pauseCharging(lp)
    else await loadpoints.stopCharging(lp)
    const c = loadpoints.command
    clearTimeout(refusedTimer)
    if (c.kind === 'failed') {
      refused = c.help
      navigator.vibrate?.([20, 40, 20])
      refusedTimer = setTimeout(() => (refused = null), 6_000)
    } else {
      refused = null
      navigator.vibrate?.(10)
    }
  }

  $effect(() => () => {
    clearTimeout(refusedTimer)
    store?.destroy()
  })

  /** A press held still for half a second opens the menu, and the click it
   *  ends in does not also open the sheet. */
  function longPress(node: HTMLElement, fire: () => void) {
    let timer: ReturnType<typeof setTimeout> | undefined
    let fired = false
    let x = 0
    let y = 0
    const cancel = () => clearTimeout(timer)
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return
      fired = false
      x = e.clientX
      y = e.clientY
      timer = setTimeout(() => {
        fired = true
        fire()
      }, 500)
    }
    const move = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel()
    }
    const click = (e: Event) => {
      if (!fired) return
      fired = false
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    const context = (e: Event) => {
      e.preventDefault()
      cancel()
      fire()
    }
    node.addEventListener('pointerdown', down)
    node.addEventListener('pointermove', move)
    node.addEventListener('pointerup', cancel)
    node.addEventListener('pointercancel', cancel)
    node.addEventListener('pointerleave', cancel)
    node.addEventListener('click', click, true)
    node.addEventListener('contextmenu', context)
    return {
      destroy() {
        cancel()
        node.removeEventListener('pointerdown', down)
        node.removeEventListener('pointermove', move)
        node.removeEventListener('pointerup', cancel)
        node.removeEventListener('pointercancel', cancel)
        node.removeEventListener('pointerleave', cancel)
        node.removeEventListener('click', click, true)
        node.removeEventListener('contextmenu', context)
      },
    }
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') menu = null
  }
</script>

<svelte:window {onkeydown} />

<button
  type="button"
  class="car"
  bind:this={rowEl}
  disabled={line === null}
  data-placeholder={line === null}
  aria-label={line ? `${line.title}. ${refused ?? line.detail}` : 'Car'}
  aria-haspopup={actions ? 'menu' : undefined}
  onclick={open}
  use:longPress={openMenu}
>
  <svg class="icon" class:live viewBox="0 0 32 24" aria-hidden="true">
    <path d="M5.2 11.2 8 5.6C8.6 4.4 9.8 3.6 11.2 3.6h9.6c1.4 0 2.6.8 3.2 2l2.8 5.6c1.6.6 2.6 2 2.6 3.7v3.7c0 .8-.6 1.4-1.4 1.4h-1v1.6c0 1-.8 1.8-1.8 1.8h-1.4c-1 0-1.8-.8-1.8-1.8V20H9.8v1.6c0 1-.8 1.8-1.8 1.8H6.6c-1 0-1.8-.8-1.8-1.8V20h-1c-.8 0-1.4-.6-1.4-1.4v-3.7c0-1.7 1-3.1 2.8-3.7Zm3.4-.4h14.8l-2-4.2c-.2-.4-.6-.6-1-.6h-8.8c-.4 0-.8.2-1 .6Zm-.2 6.6a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Zm15.2 0a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z" />
    {#if line?.plugged}
      <path class="bolt" d="M17.2 8.4 13.4 14h2.8l-1 4.6 4-5.8h-2.9Z" />
    {/if}
  </svg>
  <span class="lines">
    <span class="title">{line?.title ?? 'Car'}</span>
    <span class="detail" class:guessed={line?.guessed} class:refused={refused !== null}>{refused ?? line?.detail ?? 'Level unknown'}</span>
  </span>
  <svg class="chevron" viewBox="0 0 8 14" aria-hidden="true"><path d="m1.5 1.5 5 5.5-5 5.5" /></svg>
</button>

{#if menu && actions}
  <div class="menu-layer" use:portal>
    <div class="menu-backdrop" onclick={() => (menu = null)} aria-hidden="true"></div>
    <div class="menu" role="menu" aria-label="Car" style:left="{menu.x}px" style:top="{menu.y}px">
      {#if actions.chargeNow}
        <button type="button" role="menuitem" onclick={() => void run('chargeNow')}>
          Charge now
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.4 1 3.5 9.2h4l-1 5.8 6-8.2h-4Z" /></svg>
        </button>
      {/if}
      {#if actions.pause}
        <button type="button" role="menuitem" onclick={() => void run('pause')}>
          Pause
          <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" rx="1" /><rect x="9.5" y="2.5" width="3" height="11" rx="1" /></svg>
        </button>
      {/if}
      {#if actions.backToPlan}
        <button type="button" role="menuitem" onclick={() => void run('backToPlan')}>
          Back to the plan
          <svg viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="M4.5 1a.75.75 0 0 1 .75.75V2.5h5.5v-.75a.75.75 0 0 1 1.5 0v.75h.5A1.75 1.75 0 0 1 14.5 4.25v8A1.75 1.75 0 0 1 12.75 14h-9.5A1.75 1.75 0 0 1 1.5 12.25v-8A1.75 1.75 0 0 1 3.25 2.5h.5v-.75A.75.75 0 0 1 4.5 1ZM3 6v6.25c0 .14.11.25.25.25h9.5c.14 0 .25-.11.25-.25V6Z" /></svg>
        </button>
      {/if}
    </div>
  </div>
{/if}

<style>
  .car {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-height: 48px;
    padding: var(--space-1) 0;
    text-align: left;
    color: var(--fg);
    -webkit-touch-callout: none;
    user-select: none;
    touch-action: manipulation;
  }

  .icon {
    flex: none;
    width: 32px;
    height: 24px;
    fill: var(--fg-muted);
    transition: fill var(--motion-base) var(--ease);
  }

  .icon.live {
    fill: var(--energy-mobility);
  }

  .bolt {
    fill: var(--surface);
  }

  .lines {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 2px;
  }

  .title,
  .detail {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .title {
    font-size: 15px;
    font-weight: 600;
    color: var(--fg);
  }

  .detail {
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: var(--fg-dim);
  }

  .detail.guessed {
    color: var(--fg-muted);
  }

  .detail.refused {
    color: var(--alarm);
  }

  /* The shape of the two lines while the box has not said. */
  .car[data-placeholder='true'] .title,
  .car[data-placeholder='true'] .detail {
    width: max-content;
    color: transparent;
    border-radius: 4px;
    background: var(--line);
  }

  .chevron {
    flex: none;
    width: 8px;
    height: 14px;
    fill: none;
    stroke: var(--fg-muted);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: var(--z-overlay);
  }

  .menu {
    position: fixed;
    z-index: var(--z-sheet);
    width: 220px;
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
    justify-content: space-between;
    min-height: 44px;
    padding: 0 var(--space-4);
    font-size: 15px;
    color: var(--fg);
    text-align: left;
  }

  .menu button + button {
    border-top: 1px solid var(--line-soft);
  }

  .menu button:active {
    background: var(--surface-raised);
  }

  .menu svg {
    width: 16px;
    height: 16px;
    fill: var(--fg-dim);
  }

  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }
</style>
