<!--
  The plan dial: the next twelve hours as one turn of a clock, the time and
  the price in the middle. The iPhone's PlanDialCard and PlanDialFace.

  From the outside in: the whole hours just outside the rim; the rim, a
  hairline with a 2° gap at the seam where the twelve hours end and begin;
  the sun as an area hanging in from it, as deep as the box's forecast, a
  ghost with a dashed edge; a tick per quarter, as long as the battery's
  planned power, cyan where it charges, gold where it discharges, its outer
  end the grid's magenta as far as the home sells; a faint stub where it
  waits; the car's dotted arc with its goal. The turn's last three hours
  fade, sharp at the hand. The pass chosen on the strip stands at full
  strength. A plan is intent, not a reading: nothing glows but the sun's
  area in the dark, held still.

  A finger or the mouse dragged round the ring reads the plan a quarter at
  a time: the hand follows, brackets close on its tick and the middle shows
  that quarter. A finger that runs on past the twelve hours turns the face
  to the next twelve, as far as the plan reaches, and back across the seam.
  On lift the face and the hand go back to now. On a touch screen a move up
  or down scrolls the page; a move along the ring, or a finger that rests a
  tenth of a second, scrubs. The arrow keys step an hour at a time.
-->
<script module lang="ts">
  /** The face is drawn on a square this many units across. */
  const S = 340
  const C = S / 2
  const RIM = C - 13
  const LABEL_R = C - 5.5
  const INNER = RIM * 0.62
  const UNIT = (RIM - INNER) / 8
  const TICK_W = Math.max(0.9, S * 0.0085)
  const CAR_R = INNER - UNIT * 1.6
  const DOT = Math.max(1.4, S * 0.012)
  const LABEL = Math.max(9, Math.round(S * 0.03))
  /** Half the seam's gap: 1° each side of where +12 h meets now. */
  const GAP = Math.PI / 180
  const TURN = 2 * Math.PI
  /** A plan's marks are a ghost of their colour. */
  const PLAN = 0.75
  const PLAN_SUN = 0.9
  /** A finger that rests this long on the ring scrubs. */
  const HOLD_MS = 100
  /** A move this far decides what a touch is. */
  const SLOP = 8

  function point(a: number, r: number): [number, number] {
    return [C + r * Math.sin(a), C - r * Math.cos(a)]
  }

  /** Points along an arc clockwise from `a` to `b`, a degree apart. */
  function arcPoints(a: number, b: number, r: number): [number, number][] {
    if (!(b > a)) return []
    const steps = Math.max(2, Math.floor((b - a) / (Math.PI / 180)))
    return Array.from({ length: steps + 1 }, (_, k) => point(a + ((b - a) * k) / steps, r))
  }

  /** An arc clockwise from `a` to `b`, in short straight steps. */
  function arc(a: number, b: number, r: number): string {
    return arcPoints(a, b, r).map((p, k) => `${k ? 'L' : 'M'}${p.join(',')}`).join('')
  }

  /** A tick along the radius, as a segment stroked at its width. */
  function tick(a: number, r0: number, length: number): string {
    const [x0, y0] = point(a, r0), [x1, y1] = point(a, r0 + length)
    return `M${x0},${y0}L${x1},${y1}`
  }

  /** Through the points with no corners: a curve to each midpoint, the
   *  point between as its control. The first and last legs stay straight. */
  function smooth(p: [number, number][]): string {
    if (p.length === 0) return ''
    let d = `M${p[0]!.join(',')}`
    if (p.length <= 3) return d + p.slice(1).map((q) => `L${q.join(',')}`).join('')
    d += `L${p[1]!.join(',')}`
    for (let k = 1; k < p.length - 2; k++) {
      const mid = [(p[k]![0] + p[k + 1]![0]) / 2, (p[k]![1] + p[k + 1]![1]) / 2]
      d += `Q${p[k]!.join(',')} ${mid.join(',')}`
    }
    return d + `L${p[p.length - 2]!.join(',')}L${p[p.length - 1]!.join(',')}`
  }

  /** Four corners of a square around a point: the lock-on. */
  function brackets(cx: number, cy: number, half: number, arm: number): string {
    const x0 = cx - half, y0 = cy - half, x1 = cx + half, y1 = cy + half
    return `M${x0},${y0 + arm}V${y0}H${x0 + arm}M${x1 - arm},${y0}H${x1}V${y0 + arm}M${x1},${y1 - arm}V${y1}H${x1 - arm}M${x0 + arm},${y1}H${x0}V${y1 - arm}`
  }

  let instances = 0
</script>

<script lang="ts">
  import { blur, fade } from 'svelte/transition'
  import { DIAL_WORDS, TURN_FADE_FLOOR, TURN_FADE_SHARE, type DialBattery, type PlanDial } from '$lib/format/plan-dial'

  interface Props {
    dial: PlanDial
    /** The plan is old or the box could not plan: every mark in ink3. */
    grey?: boolean
    /** The time of the pass chosen on the strip, drawn at full strength. */
    lit?: { startMs: number; endMs: number } | null
  }

  let { dial, grey = false, lit = null }: Props = $props()

  const id = `dial-${++instances}`
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  /** The quarter under the finger, or the one the keys stepped to. */
  let scrub = $state<number | null>(null)
  let stepped = $state<number | null>(null)
  const at = $derived(scrub ?? stepped)
  /** The twelve hours that hold the quarter read. */
  const face = $derived(dial.wound(dial.offsetKeeping(at ?? 0)))
  const shown = $derived(Math.min(at ?? 0, dial.quarters.length - 1))

  // ---- The face ---------------------------------------------------------------

  const quarters = $derived.by(() => {
    const out: number[] = []
    for (let i = face.window.from; i < face.window.to; i++) out.push(i)
    return out
  })
  const isLit = (i: number) => !!lit && lit.startMs <= face.startMs(i) + 450_000 && face.startMs(i) + 450_000 <= lit.endMs

  /** One path per battery action and strength, so each strokes in one go. A
   *  tick whose power the home sells in part is two pieces end to end. */
  function ticks(kind: DialBattery, wantLit: boolean, sold: boolean): string {
    let d = ''
    for (const i of quarters) {
      if (face.quarters[i]!.battery !== kind) continue
      const reach = face.reach(i)
      if (reach === null || isLit(i) !== wantLit) continue
      const length = Math.max(UNIT * 1.2, (RIM - INNER) * reach)
      const kept = length * (1 - face.soldShare(i))
      const [from, piece] = sold ? [INNER + kept, length - kept] : [INNER, kept]
      if (piece > 0) d += tick(face.angleOfQuarter(i), from, piece)
    }
    return d
  }

  const marks = $derived({
    stubs: quarters.filter((i) => face.reach(i) === null && i % 2 === 0).map((i) => tick(face.angleOfQuarter(i), INNER, UNIT * 0.6)).join(''),
    gives: ticks('gives', false, false),
    sold: ticks('gives', false, true),
    stores: ticks('stores', false, false),
    litGives: lit && !grey ? ticks('gives', true, false) : '',
    litSold: lit && !grey ? ticks('gives', true, true) : '',
    litStores: lit && !grey ? ticks('stores', true, false) : '',
    car: quarters.filter((i) => face.quarters[i]!.car && i % 2 === 0).map((i) => point(face.angleOfQuarter(i), CAR_R)),
    goals: quarters.filter((i) => face.quarters[i]!.carGoalPct !== null)
      .map((i) => ({ i, at: point(face.angleOfQuarter(i), CAR_R - LABEL * 1.3), text: `${Math.round(face.quarters[i]!.carGoalPct!)} %` })),
    rim: arc(face.seam + GAP, face.seam + TURN - GAP, RIM),
  })

  /** One area and one edge for each run of sun on the face, clear of the seam. */
  const sun = $derived.by(() => {
    let area = '', edge = ''
    const depth = (RIM - INNER) * 0.5
    const { from, to } = face.window
    let i = from
    while (i < to) {
      if (face.sunReach(i) === null) { i++; continue }
      let j = i
      while (j + 1 < to && face.sunReach(j + 1) !== null) j++
      const a0 = Math.max(face.along(Math.max(face.startMs(i), face.nowMs)), GAP)
      let a1 = face.along(face.endMs(j))
      if (a1 <= a0) a1 = TURN
      a1 = Math.min(a1, TURN - GAP)
      const pt = (a: number, k: number) => point(face.seam + a, RIM - depth * (face.sunReach(k) ?? 0))
      // Sunrise and sunset taper to the rim; a sun already up at the face's
      // start, or still up at its end, stops square.
      const pts: [number, number][] = [point(face.seam + a0, RIM)]
      if (i === from) pts.push(pt(a0, i))
      for (let k = i; k <= j; k++) pts.push(pt(Math.min(Math.max(face.along(face.startMs(k) + 450_000), a0), a1), k))
      if (j === to - 1) pts.push(pt(a1, j))
      pts.push(point(face.seam + a1, RIM))
      const profile = smooth(pts)
      edge += profile
      // Back along the rim to where it began.
      area += profile + arcPoints(face.seam + a0, face.seam + a1, RIM).reverse().map((q) => `L${q.join(',')}`).join('') + 'Z'
      i = j + 1
    }
    return { area, edge }
  })

  /** "TOMORROW" round the rim beside tomorrow's sun; on the lower half the
   *  word runs the other way, or it would stand on its head. */
  const tomorrow = $derived.by(() => {
    const angle = face.sunTomorrowAngle
    if (grey || angle === null) return []
    const word = [...DIAL_WORDS.tomorrow]
    const size = LABEL * 0.8
    const lower = angle > Math.PI / 2 && angle < 1.5 * Math.PI
    const pitch = ((size * 0.68) / LABEL_R) * (lower ? -1 : 1)
    return word.map((ch, k) => {
      const a = angle + (k - (word.length - 1) / 2) * pitch
      const [x, y] = point(a, LABEL_R)
      return { ch, x, y, rot: ((lower ? a + Math.PI : a) * 180) / Math.PI, size }
    })
  })

  /** The fade over the turn's last three hours, from the seam round. */
  const fadeMask = $derived(
    `conic-gradient(from ${face.seam}rad, #000 0turn, #000 ${1 - TURN_FADE_SHARE}turn, rgb(0 0 0 / ${TURN_FADE_FLOOR}) 1turn)`,
  )

  // ---- The hand -----------------------------------------------------------------

  /** The hand's place as a distance round the turn from the seam, so the
   *  return to now runs back along the day, never across the seam. */
  const handAlong = $derived.by(() => {
    let a = face.handAngle(at) - face.seam
    if (a < 0) a += TURN
    return a
  })
  const lockOn = $derived.by(() => {
    if (at === null || at <= 0) return null
    const a = face.angleOfQuarter(at)
    const [bx, by] = point(a, RIM - UNIT)
    return { tick: tick(a, INNER - UNIT * 0.8, RIM - INNER + UNIT * 0.8), brackets: brackets(bx, by, UNIT * 1.6, UNIT * 0.8) }
  })

  // ---- A finger -----------------------------------------------------------------

  let el = $state<HTMLDivElement | null>(null)
  let touch: { id: number; x: number; y: number; t: number; decision: 'scrub' | 'pass' | null; timer: ReturnType<typeof setTimeout> | null } | null = null
  let previous: number | null = null

  function centre(): { x: number; y: number; side: number } {
    const r = el!.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, side: Math.min(r.width, r.height) }
  }

  function onRing(cx: number, cy: number): boolean {
    const c = centre()
    const r = Math.hypot(cx - c.x, cy - c.y)
    return r >= c.side * 0.26 && r <= c.side / 2
  }

  function down(e: PointerEvent) {
    if (e.button !== 0 || !el || e.clientX < 20 || !onRing(e.clientX, e.clientY)) return
    end()
    touch = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), decision: null, timer: null }
    if (e.pointerType === 'mouse') decide('scrub', e)
    else {
      const mine = touch
      mine.timer = setTimeout(() => {
        if (touch === mine && mine.decision === null) decide('scrub', null)
      }, HOLD_MS)
    }
  }

  /** Along the ring and sideways scrubs; up or down is the page's. */
  function intent(e: PointerEvent): 'scrub' | 'pass' | null {
    const t = touch!
    const dx = e.clientX - t.x, dy = e.clientY - t.y
    if (Math.hypot(dx, dy) < SLOP) return null
    const c = centre()
    const rx = t.x - c.x, ry = t.y - c.y
    const r = Math.hypot(rx, ry)
    if (r === 0) return 'pass'
    const along = Math.abs((dx * -ry + dy * rx) / r)
    const across = Math.abs((dx * rx + dy * ry) / r)
    return along >= across && Math.abs(dx) >= Math.abs(dy) ? 'scrub' : 'pass'
  }

  function decide(d: 'scrub' | 'pass', e: PointerEvent | null) {
    const t = touch
    if (!t) return
    t.decision = d
    if (t.timer) clearTimeout(t.timer)
    if (d !== 'scrub') return
    try { el?.setPointerCapture(t.id) } catch { /* a finger the page lost */ }
    follow(e?.clientX ?? t.x, e?.clientY ?? t.y)
  }

  function move(e: PointerEvent) {
    const t = touch
    if (!t || e.pointerId !== t.id) return
    if (t.decision === null) {
      const d = intent(e)
      if (d) decide(d, e)
      return
    }
    if (t.decision === 'scrub') follow(e.clientX, e.clientY)
  }

  /** One lookup per event; only a change of quarter draws. */
  function follow(x: number, y: number) {
    const c = centre()
    const base = dial.wound(dial.offsetKeeping(previous ?? 0))
    const i = base.indexAt(x - c.x, y - c.y, previous)
    previous = i
    if (i !== scrub) scrub = i
  }

  function up(e: PointerEvent) {
    if (touch && e.pointerId === touch.id) end()
  }

  /** On lift the face and the hand go back to now. */
  function end() {
    if (touch?.timer) clearTimeout(touch.timer)
    touch = null
    previous = null
    scrub = null
  }

  // A scrub holds the page still: the touch's moves are the dial's. Not
  // passive, or the page would scroll under the finger.
  $effect(() => {
    const node = el
    if (!node) return
    const hold = (e: TouchEvent) => {
      if (touch?.decision === 'scrub' && e.cancelable) e.preventDefault()
    }
    node.addEventListener('touchmove', hold, { passive: false })
    return () => node.removeEventListener('touchmove', hold)
  })

  /** The arrow keys step an hour, from now to the end of the plan and back. */
  function key(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 4 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -4 : 0
    if (!step) return
    e.preventDefault()
    stepped = Math.min(dial.quarters.length - 1, Math.max(0, (stepped ?? 0) + step))
  }

  const spoken = $derived(`${dial.when(shown)}, ${dial.price(shown)}, ${dial.what(shown)}`)
  /** Under a chosen pass the rest stand back. */
  const ghost = $derived(lit ? PLAN * 0.6 : PLAN)
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="dial"
  class:scrubbing={scrub !== null}
  bind:this={el}
  role="slider"
  tabindex="0"
  aria-label={DIAL_WORDS.title}
  aria-valuemin={0}
  aria-valuemax={dial.quarters.length - 1}
  aria-valuenow={shown}
  aria-valuetext={spoken}
  data-testid="plan-dial"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onkeydown={key}
  onblur={() => (stepped = null)}
>
  {#key face.offset}
    <div class="face" in:blur={{ duration: reduceMotion ? 0 : 260, amount: 6 }} out:fade={{ duration: reduceMotion ? 120 : 200 }}>
      <svg viewBox="0 0 {S} {S}" aria-hidden="true">
        <path d={marks.rim} fill="none" stroke="var(--fg)" stroke-opacity="0.18" stroke-width="0.5" />
        {#each face.hours as h (h.label)}
          {@const [x, y] = point(h.angle, LABEL_R)}
          {@const onQuarter = Math.abs(h.angle / (Math.PI / 2) - Math.round(h.angle / (Math.PI / 2))) < 0.01}
          <text class="hour" class:strong={onQuarter} {x} {y} font-size={LABEL} text-anchor="middle" dominant-baseline="central">{h.label}</text>
        {/each}
        {#each tomorrow as l, k (k)}
          <text class="tomorrow" x={l.x} y={l.y} font-size={l.size} text-anchor="middle" dominant-baseline="central"
            transform="rotate({l.rot} {l.x} {l.y})" fill-opacity={PLAN_SUN}>{l.ch}</text>
        {/each}
      </svg>
      <!-- What the plan and the forecast say, fading together over the turn's last three hours. -->
      <div class="marks" style:mask-image={fadeMask} style:-webkit-mask-image={fadeMask}>
        <svg viewBox="0 0 {S} {S}" aria-hidden="true">
          <defs>
            <filter id="{id}-glow" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3" /></filter>
          </defs>
          {#if sun.area}
            {#if !grey}<path class="glow" d={sun.area} fill="var(--energy-generation)" fill-opacity="0.3" filter="url(#{id}-glow)" />{/if}
            <path d={sun.area} fill={grey ? 'var(--fg-muted)' : 'var(--energy-generation)'} fill-opacity={grey ? 0.2 : 0.2 * PLAN_SUN} />
            <path d={sun.edge} fill="none" stroke={grey ? 'var(--fg-muted)' : 'var(--energy-generation)'} stroke-opacity={grey ? 1 : PLAN_SUN}
              stroke-width="1.5" stroke-dasharray="4 3" stroke-linecap="round" stroke-linejoin="round" />
          {/if}
          <path d={marks.stubs} stroke="var(--fg-muted)" stroke-opacity={grey ? 0.45 : 0.6} stroke-width={TICK_W * 0.8} />
          <path d={marks.gives} stroke={grey ? 'var(--fg-muted)' : 'var(--energy-gives)'} stroke-opacity={grey ? 0.45 : ghost} stroke-width={TICK_W} />
          <path d={marks.sold} stroke={grey ? 'var(--fg-muted)' : 'var(--energy-export)'} stroke-opacity={grey ? 0.45 : ghost} stroke-width={TICK_W} />
          <path d={marks.stores} stroke={grey ? 'var(--fg-muted)' : 'var(--energy-storage)'} stroke-opacity={grey ? 0.45 : ghost} stroke-width={TICK_W} />
          {#each marks.car as [x, y], k (k)}
            <circle cx={x} cy={y} r={DOT / 2} fill={grey ? 'var(--fg-muted)' : 'var(--energy-mobility)'} fill-opacity={grey ? 1 : PLAN} />
          {/each}
          {#each marks.goals as g (g.i)}
            <text class="goal" x={g.at[0]} y={g.at[1]} font-size={LABEL * 0.9} text-anchor="middle" dominant-baseline="central"
              fill={grey ? 'var(--fg-muted)' : 'var(--energy-mobility)'}>{g.text}</text>
          {/each}
        </svg>
      </div>
      {#if marks.litGives || marks.litStores}
        <svg viewBox="0 0 {S} {S}" aria-hidden="true">
          <path d={marks.litGives} stroke="var(--energy-gives)" stroke-width={TICK_W} />
          <path d={marks.litSold} stroke="var(--energy-export)" stroke-width={TICK_W} />
          <path d={marks.litStores} stroke="var(--energy-storage)" stroke-width={TICK_W} />
        </svg>
      {/if}
    </div>
  {/key}

  <!-- The hand and the lock-on, the only marks that move with a finger. -->
  <svg class="hand" viewBox="0 0 {S} {S}" aria-hidden="true">
    {#if lockOn}
      <path d={lockOn.tick} stroke="var(--fg)" stroke-width={TICK_W * 1.6} />
      <path d={lockOn.brackets} fill="none" stroke="var(--fg)" stroke-width="1" stroke-linecap="round" />
    {/if}
    <g class="needle" style:transform="rotate({face.seam + handAlong}rad)">
      <line x1={C} y1={C - (INNER - UNIT * 1.2)} x2={C} y2={C - (RIM + 3)} stroke="var(--fg)" stroke-width="1.5" stroke-linecap="round" />
    </g>
  </svg>

  <!-- The time and the price, and two lines kept for the day over the time
       and what the plan does under a finger, so nothing moves. -->
  <div class="middle" aria-hidden="true">
    <span class="mono day">{dial.day(shown) ?? ' '}</span>
    <span class="time">{dial.times[shown]}</span>
    <span class="mono price">{dial.prices[shown]}</span>
    <span class="mono doing" class:long={(dial.doing[shown] ?? '').length > 24}>{at === null ? ' ' : dial.doing[shown]}</span>
  </div>
</div>

<style>
  .dial {
    position: relative;
    width: 100%;
    max-width: 340px;
    aspect-ratio: 1;
    margin-inline: auto;
    container-type: inline-size;
    /* Up and down scroll the page; along the ring reads the plan. */
    touch-action: pan-y;
    outline: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .dial:focus-visible {
    outline: 2px solid var(--line);
    outline-offset: 4px;
    border-radius: 50%;
  }

  .face,
  .marks,
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  svg {
    overflow: visible;
    stroke-linecap: butt;
  }

  .hour {
    font-family: var(--mono);
    fill: var(--fg-muted);
  }

  .hour.strong {
    font-weight: 600;
    fill: var(--fg-dim);
  }

  .tomorrow {
    font-family: var(--mono);
    font-weight: 600;
    fill: var(--energy-generation);
  }

  .goal {
    font-family: var(--mono);
    font-weight: 500;
  }

  /* The sun's warmth in the dark: a still blur of its own colour, never
     motion, so it never reads as live. Light and less transparency have none. */
  :global(html[data-theme='light']) .glow {
    display: none;
  }

  @media (prefers-reduced-transparency: reduce) {
    .glow {
      display: none;
    }
  }

  .needle {
    transform-origin: 170px 170px;
    transition: transform var(--motion-slow) var(--ease);
  }

  .scrubbing .needle {
    transition: none;
  }

  .middle {
    position: absolute;
    left: 22%;
    right: 22%;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.8cqw;
    text-align: center;
    pointer-events: none;
  }

  .middle > span {
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mono {
    font-family: var(--mono);
    font-size: max(9px, 3.1cqw);
    font-weight: 500;
    letter-spacing: 0.05em;
    color: var(--fg-dim);
  }

  .time {
    font-size: 11.8cqw;
    font-weight: 500;
    line-height: 1.05;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }

  .mono.doing {
    font-weight: 600;
    color: var(--fg);
  }

  /* A long line steps down rather than lose its end. */
  .mono.doing.long {
    font-size: max(8px, 2.5cqw);
    letter-spacing: 0.02em;
  }
</style>
