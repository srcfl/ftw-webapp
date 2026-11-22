<!--
  The bar of a home's screens: the tab's title with the status line under
  it, as the iPhone's HomeBar. It sits above the scroller, so the line never
  scrolls away. A tap on the line opens the home's "Are we in control?".

  `● LIVE · FTW IN CONTROL` in the terminal's mono. The dot is lit only
  while live; anything else is a hollow ring and a clock time that holds
  still. Nothing here counts. Each part keeps its place while it stays, and
  only a new part fades in, so the line is never blank. A line too long for
  its room first drops NOT LIVE, then shrinks as one, to three quarters at
  most.
-->
<script lang="ts">
  import { untrack, type Component } from 'svelte'
  import StatusDot from './StatusDot.svelte'
  import { ControlCheck } from '$lib/state/control-check.svelte'
  import { lineText, makeStatusLine, shorterLine, statusFacts, type StatusLine } from '$lib/state/status-line'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    title: string
    demo?: boolean
    /** What to do when no carrier could be built. Null while one exists. */
    connectHelp?: string | null
    /** Build the connection again. */
    retry?: (() => void) | null
    /** Open the pairing screen from a phone that already has a home. */
    wayBack?: (() => void) | null
    /** A page opened over a tab: the way back to it, left of the title. */
    back?: (() => void) | null
  }

  let { site, title, demo = false, connectHelp = null, retry = null, wayBack = null, back = null }: Props = $props()

  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false)
  $effect(() => {
    const update = () => (online = navigator.onLine !== false)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  })

  // One check per home. It asks the box only while the line is on screen.
  let check = $state.raw<ControlCheck | null>(null)
  $effect(() => {
    const c = new ControlCheck(site)
    check = c
    return () => c.destroy()
  })
  $effect(() => {
    const c = check
    if (!c || !site.documentVisible) return
    untrack(() => c.activate())
    return () => c.deactivate()
  })
  // Every frame: a cheap look at whether the answer may have changed.
  $effect(() => {
    void site.session
    const c = check
    if (c) untrack(() => c.evaluate())
  })

  const line = $derived(
    makeStatusLine(
      statusFacts(site, { demo, online, noCarrier: connectHelp !== null, attention: check?.attention ?? [] })
    )
  )
  const short = $derived(shorterLine(line))
  const text = $derived(lineText(line))

  // The width the bar gives the words, and the words' own at full size.
  let room = $state(0)
  let natural = $state(0)
  let naturalShort = $state(0)
  const shown = $derived<StatusLine>(short && room > 0 && natural > room && room / natural < 0.9 ? short : line)
  const scale = $derived.by(() => {
    const need = shown === line ? natural : naturalShort
    if (room <= 0 || need <= room) return 1
    return Math.max(0.75, (room - 1) / need)
  })

  function pieces(l: StatusLine) {
    const out = l.parts.map((p, i) => ({ id: `${l.dot}|${p.text}`, joiner: i === 0 ? '' : p.joiner, text: p.text, tone: p.tone }))
    if (l.opens === 'help') out.push({ id: `${l.dot}|›`, joiner: ' ', text: '›', tone: 'ink' })
    return out
  }

  let open = $state(false)
  let Sheet = $state<Component<{
    site: SiteStore
    check: ControlCheck
    demo: boolean
    connectHelp: string | null
    retry: (() => void) | null
    wayBack: (() => void) | null
    onclose: () => void
  }> | null>(null)
  function show() {
    open = true
    if (!Sheet) void import('./ControlSheet.svelte').then((m) => (Sheet = m.default))
  }
</script>

<header class="bar" class:with-back={back !== null}>
  {#if back}
    <button type="button" class="back" aria-label="Back" onclick={back}>
      <svg viewBox="0 0 10 18" aria-hidden="true"><path d="M8.5 1.5 1.5 9l7 7.5" /></svg>
    </button>
  {/if}
  <h1 class="title">{title}</h1>
  <button
    type="button"
    class="line"
    aria-label="Status: {text}"
    title="Shows whether FTW is in control, and how it knows."
    aria-live="polite"
    onclick={show}
  >
    <StatusDot lit={shown.dot === 'lit'} />
    <span class="words" bind:clientWidth={room}>
      <span class="said" style:font-size="{10.5 * scale}px">
        {#each pieces(shown) as p (p.id)}
          <span class="part" data-tone={p.tone}>{#if p.joiner}<span class="joiner">{p.joiner}</span>{/if}{p.text}</span>
        {/each}
      </span>
    </span>
  </button>
  <!-- Never drawn: what the whole line, and the line without its spare
       parts, would need at full size. -->
  <span class="measure" aria-hidden="true" bind:clientWidth={natural}>{text}</span>
  {#if short}<span class="measure" aria-hidden="true" bind:clientWidth={naturalShort}>{lineText(short)}</span>{/if}
</header>

{#if open && Sheet && check}
  <Sheet {site} {check} {demo} {connectHelp} {retry} {wayBack} onclose={() => (open = false)} />
{/if}

<style>
  .bar {
    position: relative;
    z-index: var(--z-band);
    display: grid;
    gap: 1px;
    padding: var(--space-2) var(--space-4) var(--space-3);
    background: var(--surface);
  }

  /* The way back sits left of the title and its line, as the iPhone's. */
  .bar.with-back {
    grid-template-columns: 44px minmax(0, 1fr);
    column-gap: var(--space-3);
    align-items: center;
  }

  .with-back > :not(.back) {
    grid-column: 2;
  }

  .back {
    grid-row: 1 / span 2;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--surface-raised);
    color: var(--fg);
  }

  .back svg {
    width: 10px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .title {
    font-size: 17px;
    font-weight: 600;
    line-height: 1.25;
    letter-spacing: -0.01em;
    color: var(--fg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    min-height: 24px;
    margin: -2px 0;
    text-align: left;
    color: var(--fg-dim);
    touch-action: manipulation;
  }

  .words {
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }

  .said,
  .measure {
    display: inline-block;
    font-family: var(--mono);
    font-weight: 500;
    letter-spacing: 0.048em;
    white-space: nowrap;
  }

  .measure {
    position: absolute;
    visibility: hidden;
    pointer-events: none;
    font-size: 10.5px;
  }

  .part {
    animation: arrive 180ms ease-in;
  }

  .joiner,
  .part[data-tone='ink'] {
    color: var(--fg-dim);
  }

  .part[data-tone='live'] {
    color: var(--live);
  }

  .part[data-tone='alarm'] {
    color: var(--alarm);
  }

  /* A new part starts faint rather than unseen, so the line is never blank
     while it arrives. */
  @keyframes arrive {
    from {
      opacity: 0.35;
    }
  }
</style>
