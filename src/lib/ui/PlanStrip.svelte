<!--
  The plan in one strip: twelve hours from the quarter running now, or any
  span of quarters the caller asks for. The iPhone's PlanStripView.

  A header with the price now, the battery's and the car's lanes, the price
  as bars from zero in the colour of what the plan does then, a dashed line
  at the price now, the hours, and under it the three figures of one pass:
  the battery's run under way or next, until a tap on another run or car
  window chooses it. With no pass, or when the box does something other
  than the plan, the sentence says what comes next.

  A tap on a pass chooses it; a tap anywhere else opens `href`. The price in
  the header opens `priceHref`, the price view (xorath, 11 Nov 2026). A drag
  of 4 px or more reads the quarters one at a time: the quarter under the
  finger lights, and the header names its time and price on the right and
  what the plan does on the left. What sits under the strip holds still. A
  plan is not live, so nothing glows.
-->
<script module lang="ts">
  /** Four corners of a rectangle, each an arm long: the lock-on around a quarter. */
  function brackets(x0: number, y0: number, x1: number, y1: number, arm = 4): string {
    return [
      `M${x0},${y0 + arm}V${y0}H${x0 + arm}`,
      `M${x1 - arm},${y0}H${x1}V${y0 + arm}`,
      `M${x1},${y1 - arm}V${y1}H${x1 - arm}`,
      `M${x0 + arm},${y1}H${x0}V${y1 - arm}`,
    ].join('')
  }
</script>

<script lang="ts">
  import {
    BATTERY_Y, CAR_Y, LANE, LANES_BOTTOM, STRIP_QUARTERS, STRIP_WORDS,
    barInk, buildStrip, openingPass, passFigures, stripLayout,
    type BarInk, type Battery, type PassKind, type PlanPass,
  } from '$lib/format/plan-strip'
  import type { PlanEntry } from '$lib/format/plan-entry'
  import PlanLegend from './PlanLegend.svelte'
  import type { PlanMoment } from '$lib/format/plan-glance'

  interface Props {
    entry: PlanEntry | null
    moment: PlanMoment
    hasCar: boolean
    /** How many quarters the strip spans: twelve hours, or the whole plan. */
    quarters?: number
    /** The next thing the box will do, and its shorter forms. */
    sentence: string
    shorter?: string[]
    /** The sentence stands in for the opening pass's figures: they would
     *  say "Charges" over a battery that does something else. */
    sentenceFirst?: boolean
    /** "93", the price now in whole öre. Null when there is none. */
    priceNow: string | null
    /** "ÖRE", after a price. */
    unit: string
    /** Which price the bars are, after the kicker. */
    priceLabel?: string | null
    /** The battery's level now, where a run under way starts from. */
    levelNow?: number | null
    /** The price row's height, in CSS pixels. */
    priceHeight?: number
    /** Where a tap off the passes goes. Null: a tap off the passes does
     *  nothing, as on the plan's own page. */
    href: string | null
    /** Where the price in the header goes: the price view, else `href`. */
    priceHref?: string | null
    /** Say what the colours mean, under the figures. */
    legend?: boolean
    /** Name the sun's forecast in the legend, where a dial draws it. */
    sun?: boolean
    /** The battery level's row over the price, for the plan's lanes. */
    levelHeight?: number
    /** The pass drawn in full, for a dial over the strip to light. */
    picked?: PlanPass | null
  }

  let {
    entry, moment, hasCar, quarters = STRIP_QUARTERS, sentence, shorter = [], sentenceFirst = false,
    priceNow, unit, priceLabel = null, levelNow = null, priceHeight = 112, href, priceHref = null, legend = false,
    sun = false, levelHeight = 0, picked = $bindable(null),
  }: Props = $props()

  const priceTo = $derived(priceHref ?? href)

  const strip = $derived(buildStrip(entry, moment, hasCar, quarters))
  let width = $state(0)
  const layout = $derived(stripLayout(strip, width, priceHeight, 10, levelHeight))

  /** The pass a tap chose, by id, so it holds while the plan has it. */
  let chosenId = $state<string | null>(null)
  const tapped = $derived(strip.passes.find((p) => p.id === chosenId) ?? null)
  /** The one a tap chose, else the battery's run under way or next. */
  const pick = $derived(tapped ?? openingPass(strip.passes))
  /** The pass drawn in full. An old plan draws none. */
  const chosen = $derived(strip.grey ? null : pick)
  $effect(() => {
    picked = chosen
  })
  /** The pass whose figures stand under the strip, if any. */
  const shown = $derived(moment.placeholder ? null : sentenceFirst ? tapped : pick)

  // ---- Colour ---------------------------------------------------------------

  const HUE: Record<BarInk['hue'] | Battery | PassKind, string> = {
    stores: 'var(--energy-storage)',
    gives: 'var(--energy-gives)',
    sells: 'var(--energy-export)',
    grid: 'var(--energy-export)',
    car: 'var(--energy-mobility)',
    ink: 'var(--fg)',
  }
  /** A plan's marks are a ghost of their colour. */
  const GHOST = 0.75

  // ---- What the drawing needs -----------------------------------------------

  const inChosen = (first: number, last: number, battery: boolean) =>
    !!chosen && (chosen.kind !== 'car') === battery && first >= chosen.first && last <= chosen.last

  /** The price runs cut where the ink changes, so each piece is one fill. */
  const bars = $derived.by(() => {
    const out: { first: number; last: number; minor: number; ink: BarInk }[] = []
    for (let i = 0; i < strip.minor.length; i++) {
      const m = strip.minor[i] ?? null
      const ink = barInk(strip, i, chosen)
      if (m === null || !ink) continue
      const prev = out[out.length - 1]
      if (prev && prev.last === i - 1 && prev.minor === m && prev.ink.hue === ink.hue && prev.ink.opacity === ink.opacity) prev.last = i
      else out.push({ first: i, last: i, minor: m, ink })
    }
    return out
  })

  /** A price's bar from the zero line, rounded at its far end. */
  function barPath(minor: number, x0: number, x1: number): string {
    const zero = layout.priceY(0), end = layout.priceY(minor)
    const up = end <= zero
    const h = Math.max(1, Math.abs(zero - end))
    const r = Math.min(1.25, (x1 - x0) / 2)
    if (up) {
      const y = zero - h
      return `M${x0},${zero}V${y + r}Q${x0},${y} ${x0 + r},${y}H${x1 - r}Q${x1},${y} ${x1},${y + r}V${zero}Z`
    }
    const y = zero + h
    return `M${x0},${zero}V${y - r}Q${x0},${y} ${x0 + r},${y}H${x1 - r}Q${x1},${y} ${x1},${y - r}V${zero}Z`
  }

  const nowX = $derived(Math.round(strip.grid.x(strip.nowMs, layout.plotWidth)))
  const scaleLines = $derived([...strip.scale.lines, ...(strip.scale.bottom < 0 ? [0] : [])])
  /** The scale's figures, the top first, each kept clear of the last. */
  const scaleLabels = $derived.by(() => {
    const out: { y: number; text: string }[] = []
    for (const v of [...strip.scale.lines].sort((a, b) => b - a)) {
      const y = layout.priceY(v)
      const last = out[out.length - 1]
      if (last && Math.abs(y - last.y) < 12) continue
      out.push({ y, text: strip.scale.label(v) })
    }
    return out
  })
  /** The battery's level as a line through each quarter's end, in the
   *  colour of what the battery does then; lit within the chosen run. */
  const levelLines = $derived.by(() => {
    if (levelHeight <= 0) return []
    const out: { d: string; hue: string; lit: boolean }[] = []
    let last: [number, number] | null = null
    for (let i = 0; i < strip.levelPct.length; i++) {
      const pct = strip.levelPct[i]
      if (pct === null || pct === undefined) { last = null; continue }
      const p: [number, number] = [strip.grid.x(strip.grid.endMs(i), layout.plotWidth), layout.levelY(pct)]
      if (last) {
        const b = strip.battery[i] ?? null
        const lit = !!chosen && chosen.kind !== 'car' && i >= chosen.first && i <= chosen.last
        const hue = strip.grey ? 'var(--fg-muted)' : b ? HUE[b] : 'var(--fg-dim)'
        const prev = out[out.length - 1]
        const seg = `M${last[0]},${last[1]}L${p[0]},${p[1]}`
        if (prev && prev.hue === hue && prev.lit === lit) prev.d += seg
        else out.push({ d: seg, hue, lit })
      }
      last = p
    }
    return out
  })

  /** The hours, never cut at either edge. */
  const hours = $derived(strip.hours
    .map((h) => ({ ...h, x: strip.grid.x(h.ms, layout.plotWidth) }))
    .filter((h) => h.x - 7 >= 0 && h.x + 7 <= layout.plotWidth))

  /** A tap target over each pass's lanes, at least 28 px wide. Where a battery
   *  run and a car window share minutes, each takes its own lane's half. */
  function target(pass: PlanPass): { left: number; top: number; width: number; height: number } {
    const x0 = strip.grid.x(strip.grid.startMs(pass.first), layout.plotWidth)
    const x1 = strip.grid.x(strip.grid.endMs(pass.last), layout.plotWidth)
    const w = Math.max(28, x1 - x0)
    const left = Math.min(Math.max(0, (x0 + x1) / 2 - w / 2), Math.max(0, layout.plotWidth - w))
    const battery = pass.kind !== 'car'
    const shared = strip.passes.some((p) => (p.kind !== 'car') !== battery && p.first <= pass.last && p.last >= pass.first)
    const split = CAR_Y - 2
    const top = shared && !battery ? split : -8
    const bottom = shared && battery ? split : LANES_BOTTOM
    return { left, top, width: w, height: bottom - top }
  }

  // ---- A finger -------------------------------------------------------------

  let plotEl = $state<HTMLDivElement | null>(null)
  // The plot's width, followed where the platform can say when it moves.
  $effect(() => {
    const el = plotEl
    if (!el) return
    width = el.clientWidth
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => (width = el.clientWidth))
    watch.observe(el)
    return () => watch.disconnect()
  })
  /** The quarter under a finger, or null. */
  let scrub = $state<number | null>(null)
  let drag: { id: number; x: number; y: number; scrubbing: boolean } | null = null
  let swallowClick = false

  function down(e: PointerEvent) {
    if (e.button !== 0) return
    swallowClick = false
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, scrubbing: false }
  }

  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id || !plotEl) return
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    if (!drag.scrubbing) {
      // Up or down is the page's; sideways reads the strip.
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { drag = null; return }
      if (Math.abs(dx) < 4 || Math.abs(dx) < Math.abs(dy)) return
      drag.scrubbing = true
      try { plotEl.setPointerCapture(e.pointerId) } catch { /* a finger the page lost */ }
    }
    const left = plotEl.getBoundingClientRect().left
    const i = strip.grid.indexAtX(e.clientX - left, layout.plotWidth)
    if (i !== scrub) scrub = i
  }

  function up(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return
    if (drag.scrubbing && e.type === 'pointerup') swallowClick = true
    drag = null
    scrub = null
  }

  /** A drag ends on a click; it was a read, not a tap. */
  function click(e: MouseEvent) {
    if (!swallowClick) return
    swallowClick = false
    e.preventDefault()
    e.stopPropagation()
  }

  const quarter = $derived(scrub === null ? null : strip.quarters[scrub] ?? null)
  const scrubSpan = $derived(scrub === null ? null : layout.span(scrub, scrub))

  // ---- The line under the strip ------------------------------------------------

  // By the words, not the list: a list built again with the same words
  // measures nothing again.
  const formsKey = $derived([sentence, ...shorter].join('\n'))
  const forms = $derived(formsKey.split('\n'))
  let fit = $state(0)
  let sentenceEl = $state<HTMLParagraphElement | null>(null)
  $effect(() => {
    void formsKey
    void width
    fit = 0
  })
  // The longest form that fits its two lines, never one cut with "…".
  $effect(() => {
    const el = sentenceEl
    if (!el || fit >= forms.length - 1) return
    if (el.scrollHeight > el.clientHeight + 1) fit += 1
  })

  const figures = $derived(shown ? passFigures(shown, levelNow) : [])
  const kicker = $derived(priceLabel ? `${strip.kicker} · ${priceLabel}` : strip.kicker)
</script>

<section class="strip" class:grey={strip.grey} aria-label="Plan ahead">
  <header class="head">
    <span class="kicker" class:hidden={quarter !== null && quarter.doing !== ''}>{kicker}</span>
    {#if quarter && quarter.doing}
      <span class="doing">{quarter.doing.toUpperCase()}</span>
    {/if}
    {#if priceNow !== null}
      <a class="price" href={priceTo} aria-label="Price now, {priceNow} {unit.toLowerCase()}. Opens {priceTo === '#/plan' ? 'the plan' : 'the price'}.">
        {#if quarter}
          <span class="mono dim">{quarter.time} ·</span> <span class="fig">{quarter.price ?? '—'}</span>
          <span class="mono dim">{unit}</span>
        {:else}
          <span class="fig">{priceNow}</span> <span class="mono dim">{unit} {STRIP_WORDS.now}</span>
        {/if}
        <span class="chevron" aria-hidden="true">›</span>
      </a>
    {/if}
  </header>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="plot"
    bind:this={plotEl}
    style:height="{layout.height}px"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onclickcapture={click}
  >
    {#if href}<a class="open" {href} draggable="false" aria-label="Plan ahead. {forms[fit]} Opens the plan."></a>{/if}
    {#if width > 0}
      <svg width={layout.width} height={layout.height} aria-hidden="true">
        <defs>
          {#if chosen}
            <linearGradient id="strip-column" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style:stop-color={HUE[chosen.kind]} stop-opacity="0.16" />
              <stop offset="1" style:stop-color={HUE[chosen.kind]} stop-opacity="0.03" />
            </linearGradient>
          {/if}
          <pattern id="strip-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="1" height="3" fill="var(--fg-muted)" />
          </pattern>
        </defs>

        <!-- The chosen pass's column, behind everything. -->
        {#if chosen}
          {@const s = layout.span(chosen.first, chosen.last)}
          <rect x={Math.max(0, s.x0 - 3)} y="0" width={Math.min(layout.plotWidth, s.x1 + 3) - Math.max(0, s.x0 - 3)}
            height={layout.priceBottom} rx="5" fill="url(#strip-column)" />
        {/if}

        <!-- A lane with nothing keeps a hairline, so a run never appears out of nothing. -->
        <rect x="0" y={BATTERY_Y + LANE / 2} width={layout.plotWidth} height="1" fill="var(--fg)" opacity="0.08" />
        {#if strip.hasCar}
          <rect x="0" y={CAR_Y + LANE / 2} width={layout.plotWidth} height="1" fill="var(--fg)" opacity="0.08" />
        {/if}

        {#each strip.batteryRuns as run (run.first)}
          {@const s = layout.span(run.first, run.first + run.count - 1)}
          {@const lit = inChosen(run.first, run.first + run.count - 1, true)}
          <rect x={s.x0} y={BATTERY_Y} width={s.x1 - s.x0} height={LANE} rx={Math.min(3, (s.x1 - s.x0) / 2)}
            fill={strip.grey ? 'var(--fg-muted)' : HUE[run.value]} opacity={strip.grey ? 0.45 : lit ? 1 : GHOST} />
        {/each}
        {#each strip.carRuns as run (run.first)}
          {@const s = layout.span(run.first, run.first + run.count - 1)}
          {@const lit = inChosen(run.first, run.first + run.count - 1, false)}
          <rect x={s.x0} y={CAR_Y} width={s.x1 - s.x0} height={LANE} rx={Math.min(3, (s.x1 - s.x0) / 2)}
            fill={strip.grey ? 'var(--fg-muted)' : HUE.car} opacity={strip.grey ? 0.45 : lit ? 1 : GHOST} />
        {/each}
        <!-- The goal: a tick at the end of its quarter, past the lane. -->
        {#each [...strip.goals.keys()] as i (i)}
          {@const s = layout.span(i, i)}
          <rect x={s.x1 - 2} y={CAR_Y - 2} width="2" height={LANE + 4}
            fill={strip.grey ? 'var(--fg-muted)' : HUE.car} opacity={strip.grey ? 0.45 : GHOST} />
        {/each}

        <!-- The level's row: 0 and 100 % with their figures, and the line between. -->
        {#if levelHeight > 0}
          {#each [0, 100] as pct (pct)}
            <rect x="0" y={Math.round(layout.levelY(pct))} width={layout.plotWidth} height="1" fill="var(--fg)" opacity="0.08" />
            <text class="axis" x={layout.plotWidth + 4} y={layout.levelY(pct)} dominant-baseline="middle" font-size="9">{pct}&nbsp;%</text>
          {/each}
          {#each levelLines as l, i (i)}
            <path d={l.d} fill="none" stroke={l.hue} stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" opacity={l.lit ? 1 : GHOST} />
          {/each}
        {/if}

        <!-- The scale: half the top and the top, and zero when a price falls under it. -->
        {#each scaleLines as v (v)}
          <rect x="0" y={Math.round(layout.priceY(v))} width={layout.plotWidth} height="1" fill="var(--fg)" opacity="0.1" />
        {/each}
        {#each scaleLabels as l (l.text)}
          <text class="axis" x={layout.plotWidth + 4} y={l.y} dominant-baseline="middle" font-size="9">{l.text}</text>
        {/each}

        {#each bars as b (b.first)}
          {@const s = layout.span(b.first, b.last)}
          <path d={barPath(b.minor, s.x0, s.x1)} fill={HUE[b.ink.hue]} opacity={b.ink.opacity} />
        {/each}

        <!-- Not priced yet: a hatched stub, so a guess never looks like a price. -->
        {#each strip.pending as run (run.first)}
          {@const s = layout.span(run.first, run.first + run.count - 1)}
          <rect x={s.x0} y={layout.priceY(0) - layout.priceHeight / 4} width={s.x1 - s.x0} height={layout.priceHeight / 4}
            fill="url(#strip-hatch)" />
        {/each}

        <!-- The price now, carried on as a dashed line, and now across lanes and bars. -->
        {#if strip.nowMinor !== null}
          <line x1={nowX} x2={layout.plotWidth} y1={Math.round(layout.priceY(strip.nowMinor)) + 0.5} y2={Math.round(layout.priceY(strip.nowMinor)) + 0.5}
            stroke={strip.grey ? 'var(--fg-muted)' : 'var(--fg-dim)'} stroke-width="1" stroke-dasharray="2 2" />
        {/if}
        <rect x={nowX} y={BATTERY_Y} width="1" height={layout.priceBottom - BATTERY_Y} fill={strip.grey ? 'var(--fg-muted)' : 'var(--fg)'} />

        {#each hours as h (h.ms)}
          <text class="axis" x={h.x} y={layout.hoursTop} text-anchor="middle" dominant-baseline="hanging" font-size="10">{h.label}</text>
        {/each}

        <!-- The finger: its quarter lit, the rest dimmed, the lock-on brackets. -->
        {#if scrubSpan && scrub !== null}
          {@const x0 = scrubSpan.x0}
          {@const x1 = Math.max(scrubSpan.x0 + 1, scrubSpan.x1)}
          <rect x="0" y="0" width={x0} height={layout.priceBottom} fill="var(--surface)" opacity="0.5" />
          <rect x={x1} y="0" width={Math.max(0, layout.plotWidth - x1)} height={layout.priceBottom} fill="var(--surface)" opacity="0.5" />
          <rect x={x0} y="0" width={x1 - x0} height={layout.priceBottom} fill="var(--fg)" opacity="0.16" />
          {#if strip.minor[scrub] !== null}
            <path d={barPath(strip.minor[scrub]!, x0, x1)} fill="var(--fg)" />
          {/if}
          <path fill="none" stroke="var(--fg)" stroke-opacity="0.8" stroke-width="1.25" stroke-linecap="round"
            d={brackets(x0 - 3, 0.75, x1 + 3, layout.priceBottom + 2.25)} />
        {/if}
      </svg>

      {#each strip.passes as pass (pass.id)}
        {@const t = target(pass)}
        <button
          type="button"
          class="pass"
          style:left="{t.left}px"
          style:top="{t.top}px"
          style:width="{t.width}px"
          style:height="{t.height}px"
          aria-label={pass.spoken}
          aria-pressed={pass.id === pick?.id}
          onclick={() => (chosenId = pass.id)}
        ></button>
      {/each}
    {/if}
  </div>

  <div class="under">
    {#if shown}
      <div class="figures" aria-label={shown.spoken}>
        {#each figures as f, i (i)}
          <div class="figure" class:trailing={i === figures.length - 1 && i > 0}>
            <span class="title" style:color={i === 0 && f.tint !== 'ink' && !strip.grey ? HUE[f.tint] : null}>{f.title}</span>
            <span class="value">{f.value}</span>
            <span class="sub">{f.sub || ' '}</span>
          </div>
        {/each}
      </div>
    {:else}
      <p class="sentence" class:placeholder={moment.placeholder} bind:this={sentenceEl}>{forms[fit]}</p>
    {/if}
  </div>
  {#if legend}
    <PlanLegend sells={strip.sells && !strip.grey} car={strip.hasCar} {sun} />
  {/if}
</section>



<style>
  .strip {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .head {
    position: relative;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    /* STRIP_PARTS.head: Now and Plan place the strip by it. */
    height: 21px;
  }

  .kicker,
  .doing,
  .mono {
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 500;
    letter-spacing: 0.05em;
    white-space: nowrap;
  }

  .kicker {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--fg-dim);
  }

  .kicker.hidden {
    visibility: hidden;
  }

  /* What the plan does under a finger, where the thumb never covers it. */
  .doing {
    position: absolute;
    left: 0;
    right: 40%;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--fg);
  }

  .price {
    flex: none;
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    color: var(--fg);
    text-decoration: none;
    white-space: nowrap;
  }

  .dim {
    color: var(--fg-dim);
  }

  .fig {
    font-size: 14px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }

  .chevron {
    color: var(--fg-muted);
    font-size: 14px;
    line-height: 1;
  }

  .plot {
    position: relative;
    /* Up and down scroll the page; sideways reads the strip. */
    touch-action: pan-y;
  }

  .open {
    position: absolute;
    inset: 0;
    -webkit-user-drag: none;
  }

  svg {
    position: absolute;
    inset: 0;
    display: block;
    overflow: visible;
    pointer-events: none;
  }

  .axis {
    font-family: var(--mono);
    fill: var(--fg-muted);
  }

  .pass {
    position: absolute;
    min-height: 0;
    padding: 0;
    border-radius: 6px;
  }

  .pass:active:not(:disabled) {
    opacity: 1;
  }

  /* The figures and the sentence share one reserved height, so a tap or a
     late answer never moves what sits under the strip (STRIP_PARTS.under). */
  .under {
    min-height: 62px;
  }

  /* Three columns that grow from what they hold, so a long level keeps its
     figure whole rather than ending in "…". */
  .figures {
    display: flex;
    gap: 12px;
  }

  .figure {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .figure.trailing {
    align-items: flex-end;
    text-align: right;
  }

  .figure > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }

  .title {
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.05em;
    color: var(--fg-dim);
  }

  .value {
    font-size: clamp(17px, 5.2vw, 21px);
    font-weight: 500;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }

  .sub {
    font-size: 12px;
    color: var(--fg-dim);
  }

  .sentence {
    font-size: 15px;
    line-height: 1.35;
    max-height: calc(2 * 1.35em);
    overflow: hidden;
    color: var(--fg-dim);
  }

  .placeholder {
    color: transparent;
    background: linear-gradient(var(--line) 0 0) 0 0.2em / 80% 0.9em no-repeat,
      linear-gradient(var(--line) 0 0) 0 1.55em / 55% 0.9em no-repeat;
    border-radius: 4px;
  }

  .grey .value,
  .grey .title,
  .grey .sub,
  .grey .sentence {
    color: var(--fg-muted);
  }
</style>
