<!--
  What the status line opens: the box's own answer to "Are we in control?",
  in the iPhone's order. First the home as a whole and how its readings reach
  this phone, then what needs a look now, the plan beside now, what happened
  in the last day, what light means, what to do when the box is out of
  reach, and every other device function.
-->
<script lang="ts">
  import { onMount, untrack, type Component } from 'svelte'
  import ControlFeedback from './ControlFeedback.svelte'
  import StatusDot from './StatusDot.svelte'
  import { portal } from './portal'
  import { controlSummary } from '$lib/format/control-feedback.js'
  import { inControl, modeLabel, readingsWords, type AnswerTone } from '$lib/format/control-sheet'
  import { prefsFromWire, type PlannerPrefsWire } from '$lib/format/plan-prefs'
  import { FID } from '$lib/format/explanation'
  import { clock, isLive } from '$lib/state/status-line'
  import type { ControlCheck } from '$lib/state/control-check.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    check: ControlCheck
    demo: boolean
    connectHelp: string | null
    retry: (() => void) | null
    wayBack: (() => void) | null
    onclose: () => void
  }

  let { site, check, demo, connectHelp, retry, wayBack, onclose }: Props = $props()

  const zone = $derived(site.session.box?.tz ?? null)
  const needsLook = (severity: string) => severity === 'warning' || severity === 'alarm'
  const look = $derived(check.rows.filter((r) => needsLook(r.severity)))
  const rest = $derived(check.rows.filter((r) => !needsLook(r.severity)))

  /** The whole home in one answer: the box's own summary once it has
   *  answered, else what the stream says. */
  const summary = $derived.by((): { title: string; detail: string | null; tone: AnswerTone } => {
    if (check.readAtMs !== null && check.rows.length > 0) {
      const s = controlSummary(check.rows, check.live)
      return { title: s.title, detail: null, tone: s.tone }
    }
    return inControl({
      streaming: isLive(site),
      lastKnownMs: site.cachedAtMs ?? site.lastFrameAtMs,
      dispatchBlockedBy: site.session.dispatchBlockedBy,
      sources: site.session.sources,
      zone,
    })
  })

  const reach = $derived(
    demo
      ? 'Simulated on this phone'
      : readingsWords({
          carrier: site.carrier,
          transport: site.session.carrier,
          srcState: site.srcState,
          phase: site.session.phase,
          waitMs: site.connectionWaitMs,
          noCarrier: connectHelp !== null,
          busy: site.session.busy,
          lastReadingMs: site.lastFrameAtMs ?? site.cachedAtMs,
          zone,
        })
  )

  // The planning style is the household's, read from the box once the sheet opens.
  let safetyK = $state<number | null>(null)
  const modeKey = $derived.by(() => {
    const i = site.session.fields.get(FID.MODE)
    return i === undefined ? null : (site.session.modes[i] ?? null)
  })
  const mode = $derived(modeLabel(modeKey?.key, modeKey?.label, safetyK))

  const footer = $derived(
    check.readAtMs !== null && check.rows.length > 0
      ? `Read from your box at ${clock(check.readAtMs, zone)}.`
      : check.problem
        ? check.problem
        : !check.canRead && site.session.phase === 'streaming'
          ? 'Your box sends no more detail to this phone.'
          : null
  )

  let Journal = $state<Component<{ site: SiteStore }> | null>(null)
  let sheetEl = $state<HTMLElement | null>(null)

  onMount(() => {
    sheetEl?.focus({ preventScroll: true })
    // Asked as the sheet opens; the journal after the answer, so the answer comes first.
    void untrack(() => check.read()).then(() => import('./ControlJournal.svelte')).then((m) => (Journal = m.default))
    if (!demo && untrack(() => check.canRead)) {
      void import('$lib/state/box-api')
        .then(({ callBox }) => callBox<PlannerPrefsWire>(site, { method: 'GET', path: '/api/planner/prefs' }))
        .then((wire) => (safetyK = prefsFromWire(wire).safetyK))
        .catch(() => {})
    }
  })

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onclose()
  }

  function backIn() {
    onclose()
    wayBack?.()
  }
</script>

<svelte:window {onkeydown} />

{#snippet mark(tone: AnswerTone)}
  <svg class="mark" data-tone={tone} viewBox="0 0 20 20" aria-hidden="true">
    {#if tone === 'ok'}
      <circle cx="10" cy="10" r="9" />
      <path d="M5.8 10.3 8.6 13l5.6-6" fill="none" stroke="var(--surface)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    {:else if tone === 'warning'}
      <path d="M10 2 19 17.5H1Z" stroke-linejoin="round" />
      <path d="M10 8v4.5M10 15v.2" stroke="var(--surface)" stroke-width="2" stroke-linecap="round" />
    {:else if tone === 'alarm'}
      <path d="M6.3 1.5h7.4l5.2 5.2v7.4l-5.2 5.2H6.3l-5.2-5.2V6.7Z" />
      <path d="M10 5.5v6M10 14.5v.2" stroke="var(--surface)" stroke-width="2" stroke-linecap="round" />
    {:else if tone === 'stale'}
      <circle cx="10" cy="10" r="8.3" fill="none" stroke="currentColor" stroke-width="1.4" />
      <path d="M6 10h.1M10 10h.1M14 10h.1" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
    {:else}
      <circle cx="10" cy="10" r="8" />
    {/if}
  </svg>
{/snippet}

<div class="layer" use:portal>
  <div class="backdrop" onclick={onclose} aria-hidden="true"></div>
  <div class="sheet" bind:this={sheetEl} role="dialog" aria-modal="true" aria-label="Are we in control?" tabindex="-1">
    <header>
      <h2>Are we in control?</h2>
      <button type="button" class="close" onclick={onclose} aria-label="Close">Close</button>
    </header>

    <section class="group" aria-label="Your home">
      <div class="row answer">
        {@render mark(summary.tone)}
        <div>
          <p class="strong">{summary.title}</p>
          {#if summary.detail}<p class="dim">{summary.detail}</p>{/if}
        </div>
      </div>
      <div class="row pair"><span>Readings</span><span class="dim">{reach}</span></div>
      {#if mode}<div class="row pair"><span>Mode</span><span class="dim">{mode}</span></div>{/if}
      {#if site.session.needsUpdate}
        <p class="row dim">This app is older than your box. Some things are hidden until it updates.</p>
      {/if}
    </section>
    {#if footer}<p class="foot" role="status">{footer}</p>{/if}

    {#if look.length}
      <ControlFeedback value={look} live={check.live} heading={false} />
    {/if}

    {#if check.planWords}
      {@const words = check.planWords}
      <p class="kicker">Plan and now</p>
      <section class="group">
        <div class="row plan-now">
          <p class="strong">{words.now}</p>
          <p class="dim">{words.plan}</p>
          <p>{words.why}</p>
          {#if words.then}<p>{words.then}</p>{/if}
        </div>
      </section>
    {/if}

    {#if Journal}<Journal {site} />{/if}

    <p class="kicker">Light means live</p>
    <section class="group legend">
      <div class="row"><StatusDot lit={true} /><span>Lit: read just now.</span></div>
      <div class="row"><StatusDot lit={false} /><span>Grey: the last reading.</span></div>
      <div class="row"><span class="pale" aria-hidden="true"></span><span>Pale: the plan.</span></div>
    </section>

    {#if connectHelp}
      <section class="group help">
        <p class="row">{connectHelp}</p>
        {#if retry}<button type="button" class="row act" onclick={retry}>Try again</button>{/if}
        {#if wayBack}<button type="button" class="row act" onclick={backIn}>Get this phone back in</button>{/if}
      </section>
    {/if}

    {#if rest.length}
      <ControlFeedback value={rest} live={check.live} heading={false} />
    {/if}
  </div>
</div>

<style>
  /* Above the view whatever its place among the shell's children. */
  .layer {
    position: relative;
    z-index: var(--z-overlay);
  }

  .backdrop {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    z-index: var(--z-overlay);
  }

  .sheet {
    max-width: 34rem;
    margin-inline: auto;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: var(--z-sheet);
    max-height: 85dvh;
    overflow-y: auto;
    overscroll-behavior: contain;
    background: var(--surface);
    border-top: 1px solid var(--line);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    padding: var(--space-4) var(--space-4) calc(var(--space-5) + env(safe-area-inset-bottom, 0px));
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    outline: none;
  }

  /* The sheet scrolls; its sections keep their height. */
  .sheet > :global(*) {
    flex-shrink: 0;
  }

  header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: var(--space-2);
  }

  h2 {
    font-size: 17px;
    font-weight: 600;
    color: var(--fg);
  }

  .close {
    color: var(--fg-dim);
    font-size: 14px;
  }

  .group {
    display: grid;
    border-radius: var(--radius-md);
    background: var(--surface-raised);
    overflow: hidden;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: 44px;
    padding: var(--space-2) var(--space-4);
    font-size: 15px;
    color: var(--fg);
    text-align: left;
  }

  .row + .row {
    border-top: 1px solid var(--line-soft);
  }

  .pair {
    justify-content: space-between;
  }

  .pair .dim {
    text-align: right;
  }

  .strong {
    font-weight: 600;
  }

  .dim {
    color: var(--fg-dim);
  }

  .plan-now {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding-block: var(--space-3);
  }

  .plan-now p:not(.strong) {
    font-size: 14px;
  }

  .mark {
    flex: none;
    width: 22px;
    height: 22px;
    fill: var(--fg-muted);
    color: var(--fg-muted);
  }

  .mark[data-tone='ok'] {
    fill: var(--live);
  }

  .mark[data-tone='warning'],
  .mark[data-tone='alarm'] {
    fill: var(--alarm);
  }

  .foot {
    padding: 0 var(--space-4);
    font-size: 13px;
    color: var(--fg-muted);
  }

  .kicker {
    margin-top: var(--space-3);
    padding: 0 var(--space-4);
    font-size: 15px;
    font-weight: 600;
    color: var(--fg-dim);
  }

  .legend .row {
    font-size: 14px;
    color: var(--fg-dim);
  }

  .pale {
    flex: none;
    width: 11px;
    height: 4px;
    border-radius: 2px;
    background: color-mix(in srgb, var(--energy-storage) 40%, transparent);
  }

  .act {
    width: 100%;
    font-weight: 500;
  }

  .help .row:first-child {
    color: var(--fg-dim);
    font-size: 14px;
  }

  /* The device sections and the journal keep their own rows; the sheet
     gives them its gaps, headers and raised ground. */
  .sheet :global(.control),
  .sheet :global(.journal) {
    margin: var(--space-2) 0 0;
  }

  .sheet :global(.journal .kicker) {
    margin: var(--space-3) 0 var(--space-2);
    padding: 0 var(--space-4);
    font-family: var(--sans);
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
    text-transform: none;
    color: var(--fg-dim);
  }

  .sheet :global(.journal ul),
  .sheet :global(.journal > .note) {
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-md);
    background: var(--surface-raised);
  }

  .sheet :global(.journal .foot),
  .sheet :global(.journal .more) {
    padding: 0 var(--space-4);
  }
</style>
