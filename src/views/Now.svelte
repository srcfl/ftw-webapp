<!--
  Now — the first screen, read at a glance: the energy flowing through the
  home right now, the car under it, and what comes next. The bar above says
  whether this is now and who controls the home; a screen of facts needs no
  sentence on top. As the iPhone's NowView.

  One page that never scrolls, laid out from the height of the pane
  (`strip-place.ts`): the car's row and the plan's strip hold the foot, the
  flow is centred in the room above, and the strip's price row takes a share
  of what the flow leaves. Each part keeps its size whatever arrives, and
  the strip keeps its height and place on Plan too. In a window wider than
  it is high the flow and the plan stand side by side instead. Where the
  flow would not get its least room, as with zoomed text or a short window,
  the page scrolls, as the iPhone's does at the accessibility sizes.
-->
<script lang="ts">
  import type { ControlScope } from '$lib/format/control-feedback.js'
  import { onMount, untrack } from 'svelte'
  import { flowReadings, flowReadingsFromStatus, withLoadpointEv, type SiteStatus } from '$lib/state/flow'
  import { flowLeast, ringKey, ringReadings, type RingReading } from '$lib/state/ring'
  import { CAR_ROW, NOW_LAYOUT, STRIP_PLACE, nowIsPage, stripHeight, stripPlace } from '$lib/format/strip-place'
  import { Pane, wideWindow } from '$lib/ui/pane.svelte'
  import EnergyRing from './EnergyRing.svelte'
  import NowCarRow from './NowCarRow.svelte'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import type { SiteStore } from '$lib/state/site.svelte'
  import type { Component } from 'svelte'

  interface Props {
    site: SiteStore
    /**
     * Whether this view is the one on screen.
     *
     * The shell hides Now rather than destroying it while another tab is up,
     * so without this the 1 Hz stream would keep feeding a display-none SVG
     * for as long as someone reads their history. The feed below reads the
     * current fields the moment this turns true, so nothing is missed by
     * having skipped the ones nobody could see.
     */
    active?: boolean
    /**
     * What to do when no carrier could be built. Null while one exists.
     *
     * The difference decides what this screen may promise: with a carrier,
     * waiting is genuinely the right thing to do, and without one nothing is
     * happening at all.
     */
    connectHelp?: string | null
    /**
     * Open the pairing screen from a phone that already has a home.
     *
     * The one screen that can put back a missing key, spend a code the box
     * read out, or open the sealed copy — and until this existed it was
     * mounted only for a phone pointed at no home at all. Every state below
     * that offers it is a state where waiting heals nothing, which is what
     * makes an offer the honest thing and a promise to keep trying a lie.
     */
    wayBack?: (() => void) | null
    /** Build the connection again, with a passkey if the key needs one. */
    retry?: (() => void) | null
  }

  let { site, active = true, connectHelp = null, wayBack = null, retry = null }: Props = $props()

  // Live is three claims at once, and every one has failed on its own: a
  // session still connecting, a cache being shown, and a stream whose socket
  // is open while its frames — or one inverter behind them — have gone
  // quiet. That last one is the exact case the static switch exists for,
  // and phase and carrier cannot see it.
  const live = $derived(
    site.session.phase === 'streaming' && site.carrier !== 'cache' && site.srcState === 'live'
  )

  // Charger watts from /api/loadpoints, for a box whose 1 Hz stream still
  // folds the car into the house. Fetched in a later chunk so callBox does
  // not sit in the first frame.
  let evFromLp = $state(0)
  $effect(() => {
    if (!active) return
    const s = untrack(() => site)
    let stop: (() => void) | undefined
    let cancelled = false
    void import('$lib/state/now-ev-overlay').then((m) => {
      if (cancelled) return
      stop = m.watchLoadpointCharge(s, (w) => {
        evFromLp = w
      })
    })
    return () => {
      cancelled = true
      stop?.()
    }
  })

  // The box page's own snapshot. Same later-chunk rule as the charger
  // overlay: callBox is not on the path to the first frame. Frozen fields
  // keep drawing until one lands, and after a drop.
  let status = $state<SiteStatus | null>(null)
  let statusFresh = $state(false)
  let statusReceivedAt = $state<number | null>(null)
  const watchStatusNow = $derived(active && site.documentVisible &&
    site.session.phase === 'streaming' && site.session.caps.has(CAP_API_PASSTHROUGH))
  $effect(() => {
    if (!watchStatusNow) return
    const s = untrack(() => site)
    let stop: (() => void) | undefined
    let cancelled = false
    void import('$lib/state/now-status').then((m) => {
      if (cancelled) return
      stop = m.watchStatus(s, (next) => {
        if (next.status) {
          status = next.status
          statusReceivedAt = next.receivedAt
        }
        statusFresh = next.fresh
      })
    })
    return () => {
      cancelled = true
      stop?.()
    }
  })
  const statusLive = $derived(statusFresh && live && watchStatusNow)

  const flowFields = $derived(withLoadpointEv(site.session.fields, evFromLp))
  const liveReadings = $derived(
    status && (statusLive || !live) ? flowReadingsFromStatus(status, statusLive) : flowReadings(flowFields)
  )

  // The ring's nodes, replaced only when what they show changes: the
  // figures as drawn, not the watts behind them. Only while
  // this view is the one on screen — fed hidden it is 1 Hz of work nobody
  // can see — and because the effect reads the fields as they are when
  // `active` returns, coming back starts from the present.
  let ring = $state.raw<RingReading[]>([])
  let ringShown = ''
  $effect(() => {
    if (!active) return
    const next = ringReadings(liveReadings, live)
    const key = ringKey(next)
    if (key === ringShown) return
    ringShown = key
    ring = next
  })

  /** The charger's sheet, opened by a tap on its bubble. Loaded on demand
   *  so callBox and the loadpoint store stay out of the first frame. */
  let evOpen = $state(false)
  let selectedCharger = $state<string | null>(null)
  let requestedCharger = $state<string | null>(null)
  onMount(() => {
    const read = () => {
      const hash = location.hash
      requestedCharger = hash.startsWith('#/now?') ? new URLSearchParams(hash.split('?')[1]).get('charger') : null
    }
    const message = (e: MessageEvent) => {
      if (e.data?.type === 'ftw-open-charger' && typeof e.data.loadpointId === 'string') {
        location.hash = '#/now?charger=' + encodeURIComponent(e.data.loadpointId)
        requestedCharger = e.data.loadpointId
      }
    }
    read(); window.addEventListener('hashchange', read)
    navigator.serviceWorker?.addEventListener('message', message)
    return () => { window.removeEventListener('hashchange', read); navigator.serviceWorker?.removeEventListener('message', message) }
  })
  $effect(() => {
    if (active && requestedCharger) {
      selectedCharger = requestedCharger
      selectedDriver = null
      evOpen = true
      requestedCharger = null
    }
  })
  /** The car row's door: the car's page, at the car's charger. */
  function openCar(loadpointId: string | null) {
    location.hash = loadpointId ? `#/car?charger=${encodeURIComponent(loadpointId)}` : '#/car'
  }
  const hasCar = $derived(ring.some((r) => r.node === 'car'))

  // ---- The page -------------------------------------------------------------

  // From the pane and the home's shape alone, so nothing moves when data
  // arrives. Plan works out the same place for its strip.
  let root = $state<HTMLDivElement | null>(null)
  const pane = new Pane()
  $effect(() => pane.follow(root))
  const wide = $derived(wideWindow.current)
  const column = $derived(pane.height - STRIP_PLACE.foot)
  const carRow = $derived(hasCar ? CAR_ROW + STRIP_PLACE.carGap : 0)
  const planLeast = $derived(carRow + stripHeight(NOW_LAYOUT.minPrice, true))
  const least = $derived(flowLeast(ring.map((r) => r.node)))
  const place = $derived(
    !wide && pane.height > 0 && nowIsPage(column, planLeast, least) ? stripPlace(column, planLeast, carRow, least) : null,
  )
  // Side by side, the strip takes its tallest price row, as on the iPhone.
  const priceHeight = $derived(place ? place.price : wide ? NOW_LAYOUT.maxPrice : 112)
  const flowHeight = $derived(place ? place.now.flow : wide && column > 0 ? column : null)

  function closeEv() {
    evOpen = false
    selectedCharger = null
    selectedDriver = null
    if (location.hash.startsWith('#/now?charger=')) history.replaceState(null, '', location.pathname + location.search + '#/now')
  }
  let selectedDriver = $state<string | null>(null)
  let EvPanel = $state<Component<{ site: SiteStore; onclose: () => void; loadpointId?: string | null; driverName?: string | null }> | null>(null)
  $effect(() => {
    if (!evOpen || EvPanel) return
    void import('./EvPanel.svelte').then((m) => {
      EvPanel = m.default
    })
  })

  /** Price, plan, today, fuse — the rest of Overview. Same later-chunk
   *  rule: none of it sits on the path to the first reading. */
  let Outlook = $state<Component<{
    site: SiteStore
    status: SiteStatus | null
    statusFresh: boolean
    statusReceivedAt: number | null
    active?: boolean
    priceHeight?: number
  }> | null>(null)
  $effect(() => {
    if (!active || site.session.fields.size === 0 || Outlook) return
    void import('./NowOutlook.svelte').then((m) => {
      Outlook = m.default
    })
  })

  /** Each ring label's own page, as on the iPhone; the car keeps its sheet. */
  const NODE_PAGE: Record<string, string> = { pv: 'solar', load: 'home', battery: 'battery', grid: 'grid' }

  function openPlanetControls(scope: ControlScope) {
    if (scope.role === 'ev') { selectedCharger = null; selectedDriver = scope.id?.startsWith('agg-') ? null : scope.name ?? null; evOpen = true }
    else if (scope.role && NODE_PAGE[scope.role]) location.hash = `#/node/${NODE_PAGE[scope.role]}`
  }

  // A newly mounted dialog can still pull the scroller to itself on some
  // WebKits. Hold the house where it was for that frame.
  $effect(() => {
    if (!evOpen) return
    const pane = document.querySelector('main')
    if (!pane) return
    const top = pane.scrollTop
    const id = requestAnimationFrame(() => {
      if (pane.scrollTop !== top) pane.scrollTop = top
    })
    return () => cancelAnimationFrame(id)
  })

</script>

{#if site.session.phase === 'booting'}
  <section class="empty">
    <h2>Your box is starting</h2>
    <p>This can take a few minutes after an update.</p>
    {#if site.session.boot}
      <p class="note">{site.session.boot.pct}%</p>
    {/if}
  </section>
{:else if site.session.phase === 'terminated'}
  <section class="empty">
    <h2>Access ended</h2>
    <p>
      {site.session.terminated?.reason === 'revoked'
        ? 'Your access to this home was withdrawn by its owner.'
        : 'This session ended.'}
    </p>
    <!-- The box stopped taking this key and said so. Whoever is standing at
         it can let this phone back in with a code from its screen, so the
         floor is offered here, quietly: being let back in is the owner's
         decision. -->
    {#if wayBack && site.session.terminated?.reason === 'revoked'}
      <button class="quiet" onclick={wayBack}>Your box won't let this phone in?</button>
    {/if}
  </section>
{:else if site.session.fields.size === 0}
  <!-- Paired, and not one reading has ever arrived, from the box or off the
       disk. A ring drawn hollow would read as a home at zero, so this says
       what is true instead. A refused handshake sounds like silence, so the
       way back is asked as a question; the app keeps trying either way. -->
  <section class="empty">
    <h2>Nothing from your box yet</h2>
    <p>{connectHelp ?? 'This phone keeps trying on its own.'}</p>
    <div class="actions">
      {#if retry}<button class="retry" onclick={retry}>Try again</button>{/if}
      {#if wayBack}<button class="quiet" onclick={wayBack}>Your box won't let this phone in?</button>{/if}
    </div>
  </section>
{:else}
  <div
    class="now"
    class:paged={place !== null}
    class:wide
    bind:this={root}
    style:height={place ? `${pane.height}px` : null}
  >
    <div class="flow" style:top={place ? `${place.now.above}px` : null}>
      <!-- A tap opens the node: the charger's sheet for the car, the node's
           own page for the rest. Both work while the saved home reconnects. -->
      <EnergyRing readings={ring} {active} readingAt={site.lastFrameAtMs} onopen={openPlanetControls} height={flowHeight} />
    </div>
    <div class="plan" style:top={place ? `${place.planTop}px` : null}>
      <!-- The car's row comes and goes with the ring's car, from the same nodes. -->
      {#if hasCar}
        <div class="car-row">
          <NowCarRow {site} {live} {active} onopen={openCar} />
        </div>
      {/if}
      {#if Outlook}
        <Outlook {site} {status} {active} statusFresh={statusLive} {statusReceivedAt} {priceHeight} />
      {:else}
        <!-- The strip's room, held until its code arrives. -->
        <div style:height="{stripHeight(priceHeight, true)}px"></div>
      {/if}
    </div>
  </div>

  {#if evOpen && EvPanel}
    <EvPanel {site} loadpointId={selectedCharger} driverName={selectedDriver} onclose={closeEv} />
  {/if}
{/if}

<style>
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-4);
    padding: var(--space-7) var(--space-4);
    max-width: 34rem;
  }

  .empty h2 {
    font-size: 24px;
    font-weight: 500;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }

  .empty p {
    color: var(--fg-dim);
    max-width: 30rem;
  }

  .note {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--fg-muted);
  }

  /* One column at most the iPhone's readable width; Plan's is the same, so
     the strip is as wide on both. */
  .now {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-width: 640px;
    margin-inline: auto;
    padding: 0 var(--space-4) var(--space-5);
  }

  .plan {
    display: flex;
    flex-direction: column;
    /* STRIP_PLACE.carGap */
    gap: 18px;
  }

  /* CAR_ROW: Plan reserves the same over its strip. */
  .car-row {
    height: 52px;
  }

  /* The page: each part where strip-place puts it. */
  .now.paged {
    position: relative;
    padding: 0;
  }

  .paged .flow,
  .paged .plan {
    position: absolute;
    left: var(--space-4);
    right: var(--space-4);
  }

  /* Side by side: two columns of the iPhone's width and gap, the flow at
     the pane's height and the plan centred beside it. */
  .now.wide {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 640px));
    justify-content: center;
    align-items: center;
    column-gap: 24px;
    max-width: none;
    padding: 0 var(--space-4) var(--space-4);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-4);
  }

  .retry {
    font-size: 14px;
    font-weight: 600;
    color: var(--fg);
  }

  /* A question asked while the app is still trying. */
  .quiet {
    color: var(--fg-dim);
    font-size: 14px;
    text-align: left;
  }

</style>
