<!--
  The price view's chart, as the iPhone's PriceBarsDrawing draws it: dashed
  lines at three to five round prices with their figures in the right
  gutter, a faint rule at each midnight, a bar per slot standing on zero in
  the colour of what the plan does then, stronger the dearer, or in ink by
  thirds; the slot now is in, in full ink with its rule; the window's dearest
  and cheapest price over their bars; the average as a dotted rule; the
  slots still to be priced as hatched stubs under TOMORROW ~13:00; the
  cheapest two hours bracketed and named; NOW and the hours under it.

  A finger that rests reads the slot under it, with the lock-on: the slot
  lit, the rest dimmed, a rule and an inverse tag. Two fingers read the span
  between them. A finger that moves before it rests moves the chart through
  time, where the page lets it. A mouse reads where it hovers, and the
  arrow keys read slot by slot.
-->
<script module lang="ts">
  import type { Planned } from '$lib/format/plan-strip'

  /** What a finger decides before the chart moves: the iPhone's TouchIntent. */
  export const SLOP = 6
  export const HOLD_MS = 150

  const AXIS = 10
  const KICKER = 10.5
  const TAG = 11
  /** A mono figure's width per character, at its size. */
  const CHAR = 0.62
  const STUB = 6

  /** What the plan does, in its colour, as on Now's strip. */
  export const HUE: Record<Planned, string> = {
    stores: 'var(--energy-storage)',
    gives: 'var(--energy-gives)',
    sells: 'var(--energy-export)',
    car: 'var(--energy-mobility)',
  }

  const INK = { cheap: 0.32, middle: 0.5, dear: 0.8 } as const
  const STRENGTH = { cheap: 0.55, middle: 0.72, dear: 0.9 } as const
</script>

<script lang="ts">
  import { PRICE_WORDS, meanOf, priceFigure, spanWhen, type PriceChart } from '$lib/format/price-chart'

  interface Props {
    chart: PriceChart
    /** The slot a finger reads, or null. */
    index?: number | null
    /** The slots two fingers hold, or null. */
    span?: [number, number] | null
    /** A move through time: where the finger came down and where it is, each
     *  across the plot, and whether the move just began. */
    onpan?: ((anchor: number, destination: number, began: boolean) => void) | null
    onpanend?: (() => void) | null
  }

  let { chart, index = $bindable(null), span = $bindable(null), onpan = null, onpanend = null }: Props = $props()

  let width = $state(0)
  let height = $state(0)

  const textWidth = (s: string, size = AXIS) => s.length * size * CHAR

  // ---- The frame --------------------------------------------------------------

  const plot = $derived.by(() => {
    const labels = [PRICE_WORDS.average, chart.meanText, ...chart.lines.map((l) => l.label)]
    const gutter = Math.ceil(Math.max(...labels.map((l) => textWidth(l)))) + 8
    const top = Math.round(TAG * 1.35 + 6)
    const bottom = Math.round(6 + 3 + KICKER * 1.35 + 3 + AXIS * 1.35)
    const x0 = 8
    const x1 = Math.max(x0 + 1, width - gutter)
    const y0 = top
    const y1 = Math.max(y0 + 1, height - bottom)
    return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 }
  })

  const y = (minor: number) => plot.y1 - chart.scale.fraction(minor) * plot.h
  const x = (ms: number) => plot.x0 + chart.grid.x(ms, plot.w)
  const baseline = $derived(Math.round(y(0)))

  /** A price's bar from the zero line, its far corners rounded. */
  function barPath(minor: number, a: number, b: number): string {
    const end = y(minor)
    const up = end <= baseline
    const h = Math.max(1, Math.abs(baseline - end))
    const r = Math.min(1.25, (b - a) / 2, h)
    if (up) {
      const t = baseline - h
      return `M${a},${baseline}V${t + r}Q${a},${t} ${a + r},${t}H${b - r}Q${b},${t} ${b},${t + r}V${baseline}Z`
    }
    const t = baseline + h
    return `M${a},${baseline}V${t - r}Q${a},${t} ${a + r},${t}H${b - r}Q${b},${t} ${b},${t - r}V${baseline}Z`
  }

  /** A run of slots' left and right edge, a pixel apart from the next. */
  function edges(first: number, last: number): [number, number] {
    const a = Math.round(x(chart.grid.startMs(first)))
    const b = Math.round(x(chart.grid.endMs(last))) - 1
    return [a, Math.max(a + 1, b)]
  }

  /** A bar's fill: now in full ink, the plan's colour by strength, or ink by third. */
  function fillOf(i: number): { color: string; opacity: number } | null {
    if (chart.minor[i] === null) return null
    if (i === chart.nowIndex) return { color: 'var(--fg)', opacity: 1 }
    const t = chart.thirds[i] ?? 'middle'
    const k = chart.planned[i]
    return k ? { color: HUE[k], opacity: STRENGTH[t] } : { color: 'var(--fg)', opacity: INK[t] }
  }

  /** Equal neighbours with the same fill as one shape, so a flat stretch has no seams. */
  const bars = $derived.by(() => {
    if (width <= 0) return []
    const out: { first: number; last: number; minor: number; color: string; opacity: number }[] = []
    for (let i = 0; i < chart.minor.length; i++) {
      const m = chart.minor[i]
      const f = fillOf(i)
      if (m === null || m === undefined || !f) continue
      const prev = out[out.length - 1]
      if (prev && prev.last === i - 1 && prev.minor === m && prev.color === f.color && prev.opacity === f.opacity) prev.last = i
      else out.push({ first: i, last: i, minor: m, ...f })
    }
    return out.map((b) => {
      const [a, e] = edges(b.first, b.last)
      return { ...b, d: barPath(b.minor, a, e) }
    })
  })

  const avgY = $derived(chart.meanMinor === null ? null : Math.round(y(chart.meanMinor)) + 0.5)

  /** The y axis: a dashed line at each round price, its figure unless the
   *  average's own sits there. */
  const grid = $derived(chart.lines.map((l) => {
    const ly = Math.round(y(l.minor)) + 0.5
    return { y: ly, label: avgY !== null && Math.abs(avgY - ly) < AXIS * 2.4 ? null : l.label }
  }))

  const midnights = $derived(chart.midnights.map((ms) => Math.round(x(ms)) + 0.5))

  /** The dearest and the cheapest price, each over its bar and clear of the
   *  bars beside it, with a tick down to its own bar where they part. */
  const marks = $derived.by(() => {
    const out: { x: number; y: number; text: string; below: boolean; tick: [number, number, number] | null }[] = []
    for (const i of [chart.high, chart.low]) {
      if (i === null) continue
      const v = chart.minor[i]
      if (v === null || v === undefined) continue
      const text = chart.figure[i]!
      const w = textWidth(text)
      const mid = (x(chart.grid.startMs(i)) + x(chart.grid.endMs(i))) / 2
      const cx = Math.min(Math.max(mid, plot.x0 + w / 2), plot.x1 - w / 2)
      const top = y(v)
      if (v < 0) {
        out.push({ x: cx, y: top + 3, text, below: true, tick: null })
        continue
      }
      let clear = top
      for (let j = 0; j < chart.minor.length; j++) {
        const m = chart.minor[j]
        if (m === null || m === undefined || m <= 0) continue
        if (x(chart.grid.endMs(j)) > cx - w / 2 - 2 && x(chart.grid.startMs(j)) < cx + w / 2 + 2) clear = Math.min(clear, y(m))
      }
      const ly = clear - 4
      const tx = Math.round(mid) + 0.5
      out.push({ x: cx, y: ly, text, below: false, tick: top - ly > 7 ? [tx, ly + 2, top - 2] : null })
    }
    return out
  })

  /** Tomorrow's slots still to come: a hatched stub, and its words over it,
   *  smaller where they need to be, never under 70 %. */
  const pending = $derived.by(() => {
    if (!chart.pending) return null
    const a = Math.round(x(chart.grid.startMs(chart.pending[0])))
    const b = Math.round(x(chart.grid.endMs(chart.pending[1])))
    const room = width - a - 2
    const need = textWidth(chart.pendingText)
    const size = need > room && need > 0 ? Math.max(AXIS * 0.7, Math.floor((AXIS * room) / need)) : AXIS
    return { a, b, size }
  })

  const nowX = $derived(chart.nowIndex === null ? null : Math.round(x(chart.nowMs)) + 0.5)

  /** NOW under its rule, then each hour that has room. */
  const axis = $derived.by(() => {
    const taken: [number, number][] = []
    let now: { x: number } | null = null
    if (nowX !== null) {
      const w = textWidth(PRICE_WORDS.now)
      const left = Math.min(Math.max(plot.x0, nowX - w / 2), plot.x1 - w)
      taken.push([left, left + w])
      now = { x: left }
    }
    const hours: { x: number; label: string }[] = []
    for (const h of chart.hours) {
      const w = textWidth(h.label)
      const hx = Math.min(Math.max(x(h.ms), plot.x0 + w / 2), width - w / 2)
      const span: [number, number] = [hx - w / 2 - 4, hx + w / 2 + 4]
      if (taken.some(([a, b]) => a <= span[1] && span[0] <= b)) continue
      taken.push(span)
      hours.push({ x: hx, label: h.label })
    }
    return { now, hours }
  })

  /** └──┘ under the cheapest two hours, and its words. */
  const bracket = $derived.by(() => {
    if (!chart.cheapest) return null
    const a = Math.round(x(chart.grid.startMs(chart.cheapest[0]))) + 0.5
    const b = Math.max(a, Math.round(x(chart.grid.endMs(chart.cheapest[1]))) - 1.5)
    const by = plot.y1 + 6
    const room = width - plot.x0
    const need = textWidth(chart.cheapestText, KICKER)
    const size = need > room && need > 0 ? Math.max(KICKER * 0.7, Math.floor((KICKER * room) / need)) : KICKER
    const w = textWidth(chart.cheapestText, size)
    const tx = Math.min(Math.max(a, plot.x0), Math.max(plot.x0, width - w))
    return { d: `M${a},${by - 3}V${by}H${b}V${by - 3}`, y: by, tx, size }
  })

  // ---- The finger --------------------------------------------------------------

  /** The slots a finger lights, or null. */
  const lit = $derived(span ? [Math.min(...span), Math.max(...span)] as const : index !== null ? [index, index] as const : null)

  const lock = $derived.by(() => {
    if (!lit || width <= 0) return null
    const [first, last] = lit
    const a = Math.round(x(Math.max(chart.grid.startMs(first), chart.grid.firstMs)))
    const b = Math.round(x(Math.min(chart.grid.endMs(last), chart.grid.toMs)))
    const litBars: string[] = []
    for (let i = first; i <= last; i++) {
      const m = chart.minor[i]
      if (m === null || m === undefined || m === 0) continue
      const [ea, eb] = edges(i, i)
      litBars.push(barPath(m, ea, eb))
    }
    const single = span === null
    const rules = single ? [Math.round((a + b) / 2) + 0.5] : [a + 0.5, b - 0.5]
    let text: string
    if (single) text = chart.tag[first] ?? ''
    else {
      const mean = meanOf(chart, first, last)
      text = `${spanWhen(chart, first, last)}  ${mean === null ? '—' : PRICE_WORDS.avgOf.replace('%@', priceFigure(mean, chart.currency))}`
    }
    const w = textWidth(text, TAG) + 10
    const mid = (rules[0]! + rules[rules.length - 1]!) / 2
    const left = Math.min(Math.max(0, mid - w / 2), Math.max(0, width - w))
    return { a, b, litBars, rules, tag: { text, left, w } }
  })

  let el = $state<HTMLDivElement | null>(null)
  const pointers = new Map<number, number>()
  let intent: { x: number; y: number; t: number; state: 'waiting' | 'scrub' | 'pan' } | null = null
  let hold: ReturnType<typeof setTimeout> | null = null

  function fraction(clientX: number): number {
    const left = el?.getBoundingClientRect().left ?? 0
    return plot.w > 0 ? (clientX - left - plot.x0) / plot.w : 0
  }

  function slotAt(clientX: number): number {
    const left = el?.getBoundingClientRect().left ?? 0
    return chart.grid.indexAtX(clientX - left - plot.x0, plot.w)
  }

  /** Read what the fingers rest on: one slot, or the span between two. */
  function read() {
    const xs = [...pointers.values()].sort((a, b) => a - b)
    if (xs.length >= 2) {
      span = [slotAt(xs[0]!), slotAt(xs[xs.length - 1]!)]
      index = null
    } else if (xs.length === 1) {
      span = null
      index = slotAt(xs[0]!)
    }
  }

  function lift() {
    if (hold) clearTimeout(hold)
    hold = null
    const panned = intent?.state === 'pan'
    intent = null
    pointers.clear()
    index = null
    span = null
    if (panned) onpanend?.()
  }

  function down(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pointers.set(e.pointerId, e.clientX)
    try { el?.setPointerCapture(e.pointerId) } catch { /* a pointer the page lost */ }
    if (!intent) {
      intent = { x: e.clientX, y: e.clientY, t: e.timeStamp, state: 'waiting' }
      hold = setTimeout(() => {
        if (intent?.state !== 'waiting') return
        intent.state = 'scrub'
        read()
      }, HOLD_MS)
    } else if (intent.state !== 'pan') {
      // A second finger reads the span at once.
      intent.state = 'scrub'
      read()
    }
  }

  function move(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) {
      // A mouse reads where it hovers.
      if (e.pointerType === 'mouse' && pointers.size === 0) {
        span = null
        index = slotAt(e.clientX)
      }
      return
    }
    pointers.set(e.pointerId, e.clientX)
    if (!intent) return
    if (intent.state === 'waiting') {
      const travel = Math.hypot(e.clientX - intent.x, e.clientY - intent.y)
      if (e.timeStamp - intent.t >= HOLD_MS) intent.state = 'scrub'
      else if (travel >= SLOP) intent.state = onpan ? 'pan' : 'scrub'
      else return
      if (hold) clearTimeout(hold)
      if (intent.state === 'pan') {
        onpan?.(fraction(intent.x), fraction(e.clientX), true)
        return
      }
    }
    if (intent.state === 'pan') onpan?.(fraction(intent.x), fraction(e.clientX), false)
    else read()
  }

  function up(e: PointerEvent) {
    pointers.delete(e.pointerId)
    if (pointers.size === 0) {
      lift()
      // A mouse that let go still hovers.
      if (e.pointerType === 'mouse' && e.type === 'pointerup') index = slotAt(e.clientX)
    } else if (intent?.state === 'scrub') read()
  }

  function leave(e: PointerEvent) {
    if (e.pointerType === 'mouse' && pointers.size === 0) lift()
  }

  function key(e: KeyboardEvent) {
    const last = chart.minor.length - 1
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const from = index ?? chart.nowIndex ?? (e.key === 'ArrowRight' ? -1 : last + 1)
      span = null
      index = Math.min(Math.max(from + (e.key === 'ArrowRight' ? 1 : -1), 0), last)
    } else if (e.key === 'Escape') {
      lift()
    }
  }
</script>

<div
  class="bars"
  bind:this={el}
  bind:clientWidth={width}
  bind:clientHeight={height}
  role="slider"
  tabindex="0"
  aria-label={PRICE_WORDS.title}
  aria-valuemin={0}
  aria-valuemax={Math.max(0, chart.minor.length - 1)}
  aria-valuenow={index ?? chart.nowIndex ?? 0}
  aria-valuetext={index !== null ? `${chart.tag[index]}${chart.doing[index] ? `, ${chart.doing[index]}` : ''}` : chart.cheapestText || undefined}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onpointerleave={leave}
  onkeydown={key}
  onblur={() => lift()}
>
  {#if width > 0 && height > 0}
    <svg {width} {height} aria-hidden="true">
      <defs>
        <pattern id="price-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="1" height="3" fill="var(--fg-muted)" />
        </pattern>
      </defs>

      {#each grid as g (g.y)}
        <line x1={plot.x0} x2={plot.x1} y1={g.y} y2={g.y} class="grid" />
        {#if g.label}
          <text class="axis" x={plot.x1 + 4} y={g.y} dominant-baseline="middle">{g.label}</text>
        {/if}
      {/each}
      {#each midnights as mx (mx)}
        <line x1={mx} x2={mx} y1={plot.y0} y2={plot.y1} class="midnight" />
      {/each}

      {#each bars as b (b.first)}
        <path d={b.d} fill={b.color} opacity={b.opacity} />
      {/each}

      {#each marks as m (m.text + m.x)}
        {#if m.tick}
          <line x1={m.tick[0]} x2={m.tick[0]} y1={m.tick[1]} y2={m.tick[2]} class="tick" />
        {/if}
        <text class="mark" x={m.x} y={m.y} text-anchor="middle" dominant-baseline={m.below ? 'hanging' : 'auto'}>{m.text}</text>
      {/each}

      <line x1={plot.x0} x2={plot.x1} y1={baseline + 0.5} y2={baseline + 0.5} class="zero" />

      {#if pending}
        <rect x={pending.a} y={baseline - STUB} width={Math.max(0, pending.b - pending.a)} height={STUB} fill="url(#price-hatch)" />
        {#if chart.pendingText}
          <text class="axis" x={pending.a + 2} y={baseline - STUB - 4} font-size={pending.size}>{chart.pendingText}</text>
        {/if}
      {/if}

      {#if avgY !== null}
        <line x1={plot.x0} x2={plot.x1} y1={avgY} y2={avgY} class="average" />
        <text class="axis" x={plot.x1 + 4} y={avgY - 2}>{PRICE_WORDS.average}</text>
        <text class="axis dim" x={plot.x1 + 4} y={avgY + 2} dominant-baseline="hanging">{chart.meanText}</text>
      {/if}

      {#if nowX !== null}
        <line x1={nowX} x2={nowX} y1={plot.y0} y2={plot.y1} class="now" />
      {/if}

      {#if bracket}
        <path d={bracket.d} class="bracket" />
        <text class="kicker" x={bracket.tx} y={bracket.y + 3} dominant-baseline="hanging" font-size={bracket.size}>{chart.cheapestText}</text>
      {/if}

      {#if axis.now}
        <text class="axis now-word" x={axis.now.x} y={height - 2}>{PRICE_WORDS.now}</text>
      {/if}
      {#each axis.hours as h (h.label + h.x)}
        <text class="axis" x={h.x} y={height - 2} text-anchor="middle">{h.label}</text>
      {/each}

      {#if lock}
        <rect x={plot.x0} y={plot.y0} width={Math.max(0, lock.a - plot.x0)} height={plot.h} fill="var(--surface)" opacity="0.5" />
        <rect x={lock.b} y={plot.y0} width={Math.max(0, plot.x1 - lock.b)} height={plot.h} fill="var(--surface)" opacity="0.5" />
        <rect x={lock.a} y={plot.y0} width={Math.max(1, lock.b - lock.a - 1)} height={plot.h} fill="var(--fg)" opacity="0.16" />
        {#each lock.litBars as d, i (i)}
          <path {d} fill="var(--fg)" />
        {/each}
        {#each lock.rules as rx (rx)}
          <line x1={rx} x2={rx} y1={plot.y0 - 4} y2={plot.y1} class="rule" />
        {/each}
        <rect x={lock.tag.left} y="0" width={lock.tag.w} height={TAG * 1.35 + 2} rx="3" fill="var(--fg)" />
        <text class="tag" x={lock.tag.left + lock.tag.w / 2} y={(TAG * 1.35 + 2) / 2} text-anchor="middle" dominant-baseline="central">{lock.tag.text}</text>
      {/if}
    </svg>
  {/if}
</div>

<style>
  .bars {
    position: relative;
    width: 100%;
    height: 100%;
    /* Up and down scroll the page; sideways is the chart's. */
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
    outline: none;
  }

  .bars:focus-visible {
    box-shadow: 0 0 0 2px var(--fg-muted);
    border-radius: var(--radius-xs);
  }

  svg {
    position: absolute;
    inset: 0;
    display: block;
    overflow: visible;
  }

  text {
    font-family: var(--mono);
  }

  .axis {
    font-size: 10px;
    fill: var(--fg-muted);
  }

  .axis.dim,
  .mark {
    fill: var(--fg-dim);
  }

  .mark {
    font-size: 10px;
  }

  .now-word {
    font-weight: 600;
    fill: var(--fg-dim);
  }

  .kicker {
    fill: var(--fg-dim);
    letter-spacing: 0.02em;
  }

  .grid {
    stroke: var(--fg);
    stroke-opacity: 0.16;
    stroke-width: 1;
    stroke-dasharray: 3 3;
  }

  .midnight {
    stroke: var(--fg);
    stroke-opacity: 0.22;
    stroke-width: 1;
    stroke-dasharray: 1 2;
  }

  .zero {
    stroke: var(--fg);
    stroke-opacity: 0.35;
    stroke-width: 1;
  }

  .average {
    stroke: var(--fg-dim);
    stroke-width: 1.5;
    stroke-dasharray: 1 3;
  }

  .tick {
    stroke: var(--fg-muted);
    stroke-width: 1;
  }

  .now,
  .rule {
    stroke: var(--fg);
    stroke-width: 1;
  }

  .bracket {
    fill: none;
    stroke: var(--fg);
    stroke-opacity: 0.7;
    stroke-width: 1;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The tag's two spaces between time and price are kept. */
  .tag {
    white-space: pre;
    font-size: 11px;
    font-weight: 500;
    fill: var(--surface);
  }
</style>
