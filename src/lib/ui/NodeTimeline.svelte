<!--
  A node's one timeline, as the iPhone's NodeTimeline: the box's stored
  means, the live readings built on them at now, and the plan or forecast
  carrying on after it as a ghost. No picker. Drag to move through time (two
  days back, one ahead), pinch with two fingers or turn the wheel to zoom
  (5 min to 78 h), and hold to read: the finger runs on across now into the
  plan. A window with now in it follows now; one dragged off now stays put
  while data lands.

  One SVG draws the picture, built once per change of data
  (`timeline-picture.ts`); a small overlay alone follows the finger, so a
  finger moving redraws nothing else. A tap asks to enlarge.
-->
<script lang="ts">
  import { onDestroy } from 'svelte'
  import { AHEAD_MS, HISTORY_MS, following, timeAt, transformed, type TimelineWindow } from '$lib/format/timeline-window'
  import type { ZoneClock } from '$lib/format/zone-clock'
  import { timelinePicture, type Domain, type TimelineSeries } from './timeline-picture'

  interface Props {
    /** The chart's own series first. */
    series: readonly TimelineSeries[]
    view: TimelineWindow
    nowMs: number
    clock: ZoneClock
    floorW: number
    /** What a moment reads: the tag's words, the watts and their colour. */
    read: (ms: number) => { words: string; watts: number | null; color: string }
    /** The moment under the finger, or null when it lifts. */
    onscrub?: (ms: number | null) => void
    /** A tap, and the corner button: the chart on the whole screen. */
    onenlarge?: (() => void) | null
    /** Said over the chart when it has nothing to draw. */
    empty?: string | null
    label: string
    /** What the window shows, in words: "Today", "Yesterday 18:00 – Today 06:00". */
    valueText: string
    /** On the whole screen a vertical swipe is the chart's too. */
    whole?: boolean
  }

  let {
    series, view = $bindable(), nowMs, clock, floorW, read, onscrub, onenlarge = null, empty = null, label, valueText, whole = false,
  }: Props = $props()

  /** The tag's band over the plot, the hours under it, the scale beside it. */
  const TOP = 24
  const BOTTOM = 20
  const GUTTER = 46
  const FETCHING_WORDS = 'Waiting for history'

  let width = $state(0)
  let height = $state(0)
  const plotW = $derived(Math.max(1, width - GUTTER))
  const plotH = $derived(Math.max(1, height - TOP - BOTTOM))

  let interacting = $state(false)
  /** The window as drawn: the stored one while a finger is on it, else the
   *  stored one carried along with now. Nothing here writes it back, so a
   *  reading redraws once. */
  const shown = $derived(interacting ? view : following(view, nowMs, clock))

  // The scale holds still between pictures: it grows at once and shrinks
  // only when the data fills little of it. Plain, so holding it is no news.
  let held: Domain | null = null
  const picture = $derived.by(() => {
    const p = timelinePicture({
      series, fromMs: shown.fromMs, toMs: shown.toMs, nowMs, width: plotW, height: plotH, floorW,
      previous: held, clock, fetchingWidth: FETCHING_WORDS.length * 6.2,
    })
    held = p.domain
    return p
  })

  const id = `tl${Math.random().toString(36).slice(2, 8)}`
  const yOf = (v: number) => plotH - ((v - picture.domain.lower) / (picture.domain.upper - picture.domain.lower)) * plotH

  // ---- The finger ---------------------------------------------------------------

  let overlay = $state<HTMLDivElement | null>(null)
  let scrubMs = $state<number | null>(null)
  const pointers = new Map<number, { x: number; y: number }>()
  /** 0 waits for intent, 1 pans, 2 reads, 3 zooms, 4 is the page's. */
  let start: { window: TimelineWindow; positions: number[]; startY: number; lastX: number; mode: number; acted: boolean } | null = null
  let holdTimer: ReturnType<typeof setTimeout> | undefined

  function at(e: { clientX: number; clientY: number }) {
    const r = overlay!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  function readAt(x: number): void {
    const ms = timeAt(shown, Math.min(Math.max(x / plotW, 0), 1))
    scrubMs = ms
    onscrub?.(ms)
  }

  function lift(): void {
    if (scrubMs === null) return
    scrubMs = null
    onscrub?.(null)
  }

  /** The fingers changed: start again from the window as it is now. */
  function begin(): void {
    const pts = [...pointers.values()].sort((a, b) => a.x - b.x)
    if (pts.length === 0) return
    // A changed finger count keeps the gesture from being a tap, so a
    // pinch never ends by opening the whole screen.
    start = { window: view, positions: pts.map((p) => p.x), startY: pts[0]!.y, lastX: pts[0]!.x, mode: pts.length >= 2 ? 3 : 0, acted: start !== null || pts.length >= 2 }
    if (pts.length >= 2) lift()
  }

  function down(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    overlay?.setPointerCapture?.(e.pointerId)
    if (pointers.size === 0) {
      // Held from where it was drawn, so nothing moves under the finger.
      view = shown
      interacting = true
      start = null
    }
    pointers.set(e.pointerId, at(e))
    begin()
    clearTimeout(holdTimer)
    if (pointers.size === 1) {
      holdTimer = setTimeout(() => {
        if (!start || start.mode !== 0 || pointers.size !== 1) return
        start.mode = 2
        start.acted = true
        readAt(start.lastX)
      }, 250)
    }
  }

  function move(e: PointerEvent): void {
    if (!pointers.has(e.pointerId)) {
      // A mouse over the chart reads where it points.
      if (e.pointerType === 'mouse' && e.buttons === 0 && overlay) readAt(at(e).x)
      return
    }
    pointers.set(e.pointerId, at(e))
    const pts = [...pointers.values()].sort((a, b) => a.x - b.x)
    const s = start
    if (!s || s.positions.length !== pts.length) return begin()
    if (s.mode === 4) return
    const first = pts[0]!
    const dx = Math.abs(first.x - s.positions[0]!)
    const dy = Math.abs(first.y - s.startY)
    if (pts.length >= 2) {
      s.mode = 3
      s.acted = true
      const a = s.positions[0]!, b = s.positions[s.positions.length - 1]!
      const c = first.x, d = pts[pts.length - 1]!.x
      view = transformed(s.window, (a + b) / 2 / plotW, (c + d) / 2 / plotW, Math.max(1, d - c) / Math.max(1, b - a), nowMs)
      lift()
    } else if (s.mode === 2) {
      readAt(first.x)
    } else if (s.mode === 0 && !whole && e.pointerType !== 'mouse' && dy >= 6 && dy > dx) {
      // Up or down first: the page's.
      s.mode = 4
      s.acted = true
    } else if (s.mode === 1 || (s.mode === 0 && dx >= 6)) {
      s.mode = 1
      s.acted = true
      view = transformed(s.window, s.positions[0]! / plotW, first.x / plotW, 1, nowMs)
    }
    s.lastX = first.x
    if (s.mode !== 0) clearTimeout(holdTimer)
  }

  function up(e: PointerEvent): void {
    if (!pointers.delete(e.pointerId)) return
    if (pointers.size > 0) return begin()
    const tap = e.type === 'pointerup' && start !== null && start.mode === 0 && !start.acted
    clearTimeout(holdTimer)
    start = null
    interacting = false
    if (e.pointerType !== 'mouse') lift()
    if (tap) onenlarge?.()
  }

  function leave(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && pointers.size === 0) lift()
  }

  // The wheel zooms around the pointer; a sideways wheel moves through time.
  // Not passive: the page must not scroll under it.
  $effect(() => {
    const el = overlay
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? plotH : 1
      const base = shown
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) {
        view = transformed(base, 0, (-e.deltaX * unit) / plotW, 1, nowMs)
      } else {
        const f = Math.min(Math.max(at(e).x / plotW, 0), 1)
        view = transformed(base, f, f, Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.002)), nowMs)
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })

  function key(e: KeyboardEvent): void {
    const base = shown
    if (e.key === 'ArrowLeft') view = transformed(base, 0, 0.25, 1, nowMs)
    else if (e.key === 'ArrowRight') view = transformed(base, 0, -0.25, 1, nowMs)
    else if (e.key === '+' || e.key === '=') view = transformed(base, 0.5, 0.5, 2, nowMs)
    else if (e.key === '-') view = transformed(base, 0.5, 0.5, 0.5, nowMs)
    else if ((e.key === 'Enter' || e.key === ' ') && onenlarge) onenlarge()
    else return
    e.preventDefault()
  }

  onDestroy(() => clearTimeout(holdTimer))

  // ---- What the finger reads ----------------------------------------------------

  const finger = $derived.by(() => {
    if (scrubMs === null) return null
    const x = ((scrubMs - shown.fromMs) / (shown.toMs - shown.fromMs)) * plotW
    const r = read(scrubMs)
    return { x, y: r.watts === null ? null : yOf(r.watts), color: r.color, words: r.words }
  })
  let tagWidth = $state(0)
  const tagLeft = $derived(finger ? Math.min(Math.max(0, finger.x - tagWidth / 2), Math.max(0, plotW - tagWidth)) : 0)
</script>

<div class="timeline" bind:clientWidth={width} bind:clientHeight={height}>
  {#if width > 0 && height > 0}
    <svg class="surface" {width} {height} aria-hidden="true">
      <defs>
        <pattern id="{id}-hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" class="hatch-line" />
        </pattern>
        <clipPath id="{id}-plot"><rect x="0" y="-12" width={plotW} height={plotH + 24} /></clipPath>
        {#if picture.nowX !== null || shown.fromMs >= nowMs}
          <clipPath id="{id}-ahead"><rect x={picture.nowX ?? 0} y="-12" width={plotW} height={plotH + 24} /></clipPath>
        {/if}
        {#each picture.layers as layer (layer.key)}
          <clipPath id="{id}-{layer.key}">
            {#each layer.uncovered as u, i (i)}<rect x={u.x0} y="-12" width={Math.max(0, u.x1 - u.x0)} height={plotH + 24} />{/each}
          </clipPath>
        {/each}
      </defs>

      <g transform="translate(0 {TOP})">
        {#each picture.rungs as rung (rung.label + rung.y)}
          <line class="rung" x1="0" x2={plotW} y1={rung.y} y2={rung.y} />
        {/each}
        {#if picture.zeroY > 0 && picture.zeroY < plotH}
          <line class="zero" x1="0" x2={plotW} y1={picture.zeroY} y2={picture.zeroY} />
        {/if}

        <g clip-path="url(#{id}-plot)">
          {#each [...picture.layers].reverse() as layer (layer.key)}
            <g class="layer" class:own={layer.own} style:--c={layer.color} style:--live-c={layer.live ? layer.color : 'var(--fg-dim)'}>
              {#if layer.bars.length || layer.forecast}
                <g clip-path={picture.nowX !== null ? `url(#${id}-ahead)` : undefined}>
                  {#each layer.bars as b, i (i)}<rect class="ghost" x={b.x} y={b.y} width={b.w} height={b.h} />{/each}
                  {#if layer.forecast}<path class="forecast" d={layer.forecast} />{/if}
                </g>
              {/if}
              <g clip-path="url(#{id}-{layer.key})">
                {#if layer.body}<path class="body" d={layer.body} />{/if}
                {#if layer.history}<path class="mean" d={layer.history} />{/if}
              </g>
              {#each layer.fetching as f, i (i)}
                <rect class="fetching" x={f.x0} y="0" width={Math.max(1, f.x1 - f.x0)} height={plotH} fill="url(#{id}-hatch)" />
              {/each}
              {#if layer.missing}<path class="missing" d={layer.missing} />{/if}
              {#if layer.traceBody}<path class="trace-body" d={layer.traceBody} />{/if}
              {#if layer.trace}<path class="trace" d={layer.trace} />{/if}
              {#if layer.head}
                <circle class="halo" cx={layer.head.x} cy={layer.head.y} r="5" />
                <circle class="head" cx={layer.head.x} cy={layer.head.y} r="2.5" />
              {/if}
            </g>
          {/each}
        </g>

        {#each picture.layers.filter((l) => l.own) as layer (layer.key)}
          {#each layer.fetching.filter((f) => f.label) as f, i (i)}
            <text class="axis" x={Math.min(Math.max(0, (f.x0 + f.x1) / 2), plotW)} y="11" text-anchor="middle">{FETCHING_WORDS.toUpperCase()}</text>
          {/each}
        {/each}
        {#if picture.directions}
          <text class="axis" x="2" y="11">{picture.directions.up}</text>
          <text class="axis" x="2" y={plotH - 4}>{picture.directions.down}</text>
        {/if}
        {#if picture.nowX !== null}
          <line class="now" x1={picture.nowX} x2={picture.nowX} y1="0" y2={plotH} />
        {/if}
        {#each picture.rungs as rung (rung.label + rung.y)}
          <text class="axis" x={plotW + 6} y={rung.y + 3.5}>{rung.label}</text>
        {/each}
        {#each picture.ticks as t (t.x)}
          <text class="axis" x={t.x} y={plotH + 14} text-anchor="middle">{t.label}</text>
        {/each}
        {#if picture.nowX !== null}
          <text class="axis now-word" x={picture.nowX} y={plotH + 14} text-anchor="middle">NOW</text>
        {/if}
      </g>
    </svg>

    {#if finger}
      <svg class="finger" {width} {height} aria-hidden="true">
        <g transform="translate(0 {TOP})">
          <line class="rule" x1={finger.x} x2={finger.x} y1="0" y2={plotH} />
          {#if finger.y !== null}<circle class="dot" cx={finger.x} cy={finger.y} r="4" style:fill={finger.color} />{/if}
        </g>
      </svg>
      <p class="tag" bind:clientWidth={tagWidth} style:left="{tagLeft}px">{finger.words}</p>
    {/if}
  {/if}

  <div
    class="touch"
    class:whole
    bind:this={overlay}
    role="slider"
    aria-roledescription="timeline"
    aria-label="{label}. History and live readings"
    aria-valuemin={nowMs - HISTORY_MS}
    aria-valuemax={nowMs + AHEAD_MS}
    aria-valuenow={shown.fromMs}
    aria-valuetext={valueText}
    aria-orientation="horizontal"
    tabindex="0"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onpointerleave={leave}
    onkeydown={key}
  ></div>

  {#if onenlarge}
    <button type="button" class="enlarge" class:hidden={finger !== null} style:right="{GUTTER + 2}px" aria-label="Enlarge the chart" onclick={onenlarge}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" /></svg>
    </button>
  {/if}

  {#if empty}<p class="empty" style:right="{GUTTER}px">{empty}</p>{/if}
</div>

<style>
  .timeline {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
  }

  .surface,
  .finger {
    position: absolute;
    inset: 0;
    display: block;
    overflow: visible;
  }

  .touch {
    position: absolute;
    inset: 0;
    /* A vertical swipe is the page's; the rest is the chart's. */
    touch-action: pan-y;
    outline: none;
    cursor: crosshair;
  }

  .touch.whole {
    touch-action: none;
  }

  .touch:focus-visible {
    box-shadow: inset 0 0 0 1px var(--line);
    border-radius: var(--radius-sm);
  }

  .rung {
    stroke: var(--line-soft);
    stroke-width: 1;
    stroke-dasharray: 2 4;
  }

  .zero {
    stroke: var(--line);
    stroke-width: 1;
  }

  .now {
    stroke: var(--fg);
    stroke-opacity: 0.5;
    stroke-width: 1;
  }

  .axis {
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 0.04em;
    fill: var(--fg-muted);
  }

  .now-word {
    fill: var(--fg-dim);
  }

  path {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .mean {
    stroke: var(--c);
    stroke-width: 1.25;
    opacity: 0.85;
  }

  .own .mean {
    stroke-width: 1.75;
    opacity: 1;
  }

  .body {
    fill: var(--c);
    fill-opacity: 0.1;
    stroke: none;
  }

  .trace {
    stroke: var(--live-c);
    stroke-width: 1.5;
  }

  .own .trace {
    stroke-width: 2;
  }

  .trace-body {
    fill: var(--live-c);
    fill-opacity: 0.12;
    stroke: none;
  }

  .head {
    fill: var(--c);
  }

  .halo {
    fill: var(--c);
    opacity: 0;
  }

  /* Only a fresh observed head glows, on the dark ground. */
  :global(html:not([data-theme='light'])) .halo {
    opacity: 0.25;
  }

  .ghost {
    fill: var(--c);
    fill-opacity: 0.28;
  }

  .forecast {
    stroke: var(--c);
    stroke-width: 1.75;
    stroke-dasharray: 3 4;
    opacity: 0.8;
  }

  .fetching {
    stroke: none;
  }

  .hatch-line {
    stroke: var(--fg);
    stroke-opacity: 0.1;
    stroke-width: 1;
  }

  .missing {
    stroke: var(--fg-muted);
    stroke-width: 1;
    stroke-dasharray: 1 3;
  }

  .rule {
    stroke: var(--fg);
    stroke-width: 1;
  }

  .dot {
    stroke: var(--surface);
    stroke-width: 1.5;
  }

  .tag {
    position: absolute;
    top: 2px;
    margin: 0;
    padding: 2px 6px;
    border-radius: var(--radius-xs);
    background: var(--fg);
    color: var(--surface);
    font-family: var(--mono);
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }

  .enlarge {
    position: absolute;
    top: 0;
    display: grid;
    place-items: end;
    width: 44px;
    height: 24px;
    color: var(--fg-muted);
    transition: opacity var(--motion-fast, 150ms) ease-out;
  }

  .enlarge.hidden {
    opacity: 0;
    pointer-events: none;
  }

  .enlarge svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .empty {
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    margin: 0;
    padding: 0 28px;
    text-align: center;
    font-size: 13px;
    color: var(--fg-dim);
    pointer-events: none;
  }
</style>
