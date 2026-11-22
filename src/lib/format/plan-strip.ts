/* Now's plan strip: the next twelve hours as 48 quarters from the one
 * running now, or the whole plan for the plan's own view.
 *
 * The iPhone's `PlanStrip`, `PlanPass`, `PriceChart.PlanKinds` and
 * `PlanStripLayout`. Per quarter: what the battery does, whether a car
 * charges, the price on a scale from zero and what a finger reads. Each
 * battery run and car window is a pass a tap chooses, with three figures:
 * when it runs, what it does to the level and the price it meets. Worked out
 * once per minute or per plan, so a finger costs a subscript; the view only
 * maps it to its size.
 */

import { unitFor } from '$vendor/ftw/price-units.js'
import { energyLabel } from './energy'
import { IDLE_W, chargesAgain, sells, type EntryCharge, type EntrySlot, type PlanEntry } from './plan-entry'
import { GRACE_MS, HOUR_MS, events, fill, percent, priceWhole, pricesIn, type PlanMoment } from './plan-glance'
import { PriceScale } from './price-scale'
import { STRIP_PARTS, plotHeight } from './strip-place'
import { ZoneClock } from './zone-clock'

export const QUARTER_MS = 15 * 60_000
/** Twelve hours of quarters. */
export const STRIP_QUARTERS = 48

/** What the battery does in a quarter. `sells`: most of what it gives leaves the home. */
export type Battery = 'stores' | 'gives' | 'sells'
/** What the plan does in a stretch: the battery first, else the car. */
export type Planned = Battery | 'car'
/** Which third of the window's range a price falls in. No red and no green. */
export type Third = 'cheap' | 'middle' | 'dear'

/** Equal neighbours, drawn as one shape so a flat stretch has no seams. */
export interface Run<V> {
  first: number
  count: number
  value: V
}

export interface Tick {
  ms: number
  label: string
}

/** What the header over the strip says under a finger. */
export interface Quarter {
  time: string
  /** Whole öre, as the readout says it; null before the market priced it. */
  price: string | null
  /** Empty where the plan says nothing. */
  doing: string
}

/** The quarters and where they sit across the plot. */
export class SlotGrid {
  constructor(readonly firstMs: number, readonly stepMs: number, readonly count: number) {}
  get toMs(): number { return this.firstMs + this.count * this.stepMs }
  startMs(i: number): number { return this.firstMs + i * this.stepMs }
  endMs(i: number): number { return this.firstMs + (i + 1) * this.stepMs }
  /** The quarter that holds `ms`, clamped to the first and last. */
  index(ms: number): number {
    const raw = Math.floor((ms - this.firstMs) / this.stepMs)
    return Math.min(Math.max(raw, 0), this.count - 1)
  }
  x(ms: number, width: number): number {
    return ((ms - this.firstMs) / (this.toMs - this.firstMs)) * width
  }
  /** The quarter under a finger at `x` on a plot `width` wide, clamped. */
  indexAtX(x: number, width: number): number {
    if (width <= 0) return 0
    return this.index(this.firstMs + (Math.min(Math.max(x, 0), width) / width) * (this.toMs - this.firstMs))
  }
}

// ---- What the plan does when ------------------------------------------------

/** The item that holds in `a..<b`: the one running at `a`, else the first to
 *  start before `b`. The box starts its plan the moment it makes it, so the
 *  first slot often begins inside the quarter running now. */
export function covering<T extends { startMs: number; durationMs: number }>(items: readonly T[], a: number, b: number): T | null {
  if (items.length === 0) return null
  let lo = 0, hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (items[mid]!.startMs <= a) lo = mid + 1
    else hi = mid
  }
  const i = Math.max(lo - 1, 0)
  const item = items[i]!
  if (item.startMs <= a && a < item.startMs + item.durationMs) return item
  const next = item.startMs > a ? i : i + 1
  return next < items.length && items[next]!.startMs < b ? items[next]! : null
}

function batteryOf(s: EntrySlot | null): Battery | null {
  if (!s) return null
  if (s.batteryW > IDLE_W) return 'stores'
  if (s.batteryW < -IDLE_W) return sells(s) ? 'sells' : 'gives'
  return null
}

/**
 * What a plan does in a stretch of time: the battery stores, gives or sells,
 * else the car charges. The strip's bars and the price view's take their
 * colour from it, so they never differ.
 */
export class PlanKinds {
  readonly #battery: EntrySlot[]
  readonly #charges: readonly EntryCharge[]

  constructor(plan: PlanEntry) {
    this.#battery = [...(plan.battery ?? [])].sort((a, b) => a.startMs - b.startMs)
    this.#charges = plan.charges
  }

  kind(a: number, b: number): Planned | null {
    if (!(b > a)) return null
    const battery = batteryOf(covering(this.#battery, a, b))
    if (battery) return battery
    return this.#charges.some((c) => c.fromMs < b && c.toMs > a) ? 'car' : null
  }
}

// ---- The passes ----------------------------------------------------------------

export type PassKind = 'gives' | 'stores' | 'car'

/** One of the three figures: a mono title, a figure and a line under it. */
export interface Figure {
  title: string
  /** The title's ink: the pass's colour for the first, ink after. */
  tint: PassKind | 'ink'
  value: string
  sub: string
}

/** A battery run or a car window on the strip, with what a tap on it shows. */
export interface PlanPass {
  id: string
  kind: PassKind
  startMs: number
  endMs: number
  /** The strip's quarters it covers, cut to the strip. */
  first: number
  last: number
  figures: Figure[]
  /** The pass in one line, for a screen reader. */
  spoken: string
  /** For a battery run under way, the level the plan leads it to: the level
   *  figure starts from the battery's reading. */
  underWayToPct: number | null
}

export const PASS_WORDS = {
  battery: 'BATTERY',
  car: 'CAR',
  level: 'LEVEL',
  goal: 'GOAL',
  topPrice: 'TOP PRICE',
  meanPrice: 'AVG PRICE',
  source: 'SOURCE',
  during: 'during the pass',
  fromGrid: 'from the grid',
  sun: 'The sun',
  noPurchase: 'nothing bought',
  discharges: 'Discharges',
  charges: 'Charges',
  inAll: '%@ in all',
  readyBy: 'ready by %@',
  toward: 'toward %@',
  againLater: 'charges again later',
  now: 'Now',
  until: 'until %@',
  batteryGiving: 'Battery discharges',
  batteryCharging: 'Battery charges',
  carCharges: 'Car charges',
} as const

/** "58 → 10 %". */
function levelRange(a: number, b: number): string {
  return `${Math.round(a)} → ${percent(b)}`
}

/** The pass's figures, with a run under way starting from the battery's
 *  level now: "58 → 10 %" where the plan alone says "→ 10 %". */
export function passFigures(pass: PlanPass, levelNow: number | null): Figure[] {
  const to = pass.underWayToPct
  if (to === null || levelNow === null || !Number.isFinite(levelNow) || pass.figures.length < 2) return pass.figures
  const out = [...pass.figures]
  out[1] = { ...out[1]!, value: levelRange(levelNow, to) }
  return out
}

/** The pass a strip opens on: the battery's run under way or next, else the
 *  first car window. */
export function openingPass(passes: readonly PlanPass[]): PlanPass | null {
  return passes.find((p) => p.kind !== 'car') ?? passes[0] ?? null
}

function passes(entry: PlanEntry, grid: SlotGrid, nowMs: number, minor: (number | null)[], clock: ZoneClock): PlanPass[] {
  const unit = unitFor(entry.currency).label
  const slots = [...(entry.battery ?? [])].sort((a, b) => a.startMs - b.startMs)
  const price = (m: number) => `${priceWhole(m, entry.currency)} ${unit}`
  const out: PlanPass[] = []
  for (const e of events(entry, nowMs, grid.toMs)) {
    if (e.kind === 'cheap') continue
    const kind: PassKind = e.kind === 'discharge' ? 'gives' : e.kind === 'charge' ? 'stores' : 'car'
    // Only what overlaps the window: the grid clamps an index.
    if (!(e.endMs > grid.firstMs && e.startMs < grid.toMs)) continue
    const first = grid.index(Math.max(e.startMs, grid.firstMs))
    const last = grid.index(Math.min(e.endMs, grid.toMs) - 1)
    if (last < first) continue
    const prices: number[] = []
    for (let i = first; i <= last; i++) if (minor[i] !== null) prices.push(minor[i]!)
    const underWay = e.startMs <= nowMs + GRACE_MS
    const start = underWay ? PASS_WORDS.now : clock.label(e.startMs)
    const until = fill(PASS_WORDS.until, clock.label(e.endMs))
    const when = underWay ? until : `${clock.label(e.startMs)}–${clock.label(e.endMs)}`
    const top = prices.length ? price(Math.max(...prices)) : '—'
    const mean = prices.length ? price(prices.reduce((s, v) => s + v, 0) / prices.length) : '—'

    let figures: Figure[]
    let spoken: string
    if (kind === 'car') {
      let goal: Figure = { title: PASS_WORDS.goal, tint: 'ink', value: '—', sub: '' }
      if (e.targetPct !== null) {
        const by = e.goalMs !== null ? fill(PASS_WORDS.readyBy, clock.label(e.goalMs)) : e.chargesAgain ? PASS_WORDS.againLater : ''
        goal = { title: PASS_WORDS.goal, tint: 'ink', value: e.chargesAgain ? fill(PASS_WORDS.toward, percent(e.targetPct)) : percent(e.targetPct), sub: by }
      }
      figures = [
        { title: PASS_WORDS.car, tint: 'car', value: PASS_WORDS.charges, sub: when },
        goal,
        { title: PASS_WORDS.meanPrice, tint: 'ink', value: mean, sub: e.energyWh === null ? '' : energyLabel(e.energyWh) },
      ]
      spoken = `${PASS_WORDS.carCharges}, ${start.toLowerCase()} ${until}, ${goal.title.toLowerCase()} ${goal.value}`
    } else {
      // The energy the run moves from now on, and the level it starts at
      // where the plan says one: the slot that ends as it starts.
      let wh = 0
      for (const s of slots) {
        if (!(s.startMs < e.endMs && s.startMs + s.durationMs > Math.max(e.startMs, nowMs))) continue
        const overlap = Math.min(e.endMs, s.startMs + s.durationMs) - Math.max(s.startMs, e.startMs, nowMs)
        wh += (Math.abs(s.batteryW) * Math.max(0, overlap)) / HOUR_MS
      }
      let before: number | null = null
      if (!underWay) {
        for (let i = slots.length - 1; i >= 0; i--) {
          if (Math.abs(slots[i]!.startMs + slots[i]!.durationMs - e.startMs) < 1) { before = slots[i]!.levelPct; break }
        }
      }
      const level = before !== null && e.endLevelPct !== null
        ? levelRange(before, e.endLevelPct)
        : e.endLevelPct !== null ? `→ ${percent(e.endLevelPct)}` : '—'
      const gives = kind === 'gives'
      const third: Figure = gives
        ? { title: PASS_WORDS.topPrice, tint: 'ink', value: top, sub: PASS_WORDS.during }
        : e.reason === 'solar_surplus'
          ? { title: PASS_WORDS.source, tint: 'ink', value: PASS_WORDS.sun, sub: PASS_WORDS.noPurchase }
          : { title: PASS_WORDS.meanPrice, tint: 'ink', value: mean, sub: PASS_WORDS.fromGrid }
      figures = [
        { title: PASS_WORDS.battery, tint: kind, value: gives ? PASS_WORDS.discharges : PASS_WORDS.charges, sub: when },
        { title: PASS_WORDS.level, tint: 'ink', value: level, sub: fill(PASS_WORDS.inAll, energyLabel(wh)) },
        third,
      ]
      spoken = `${gives ? PASS_WORDS.batteryGiving : PASS_WORDS.batteryCharging}, ${start.toLowerCase()} ${until}, ${third.title.toLowerCase()} ${third.value}`
    }
    out.push({
      id: `${kind}-${e.startMs}`, kind, startMs: e.startMs, endMs: e.endMs, first, last, figures, spoken,
      underWayToPct: kind !== 'car' && underWay ? e.endLevelPct : null,
    })
  }
  return out
}

// ---- The strip -------------------------------------------------------------------

export const STRIP_WORDS = {
  next12h: 'NEXT 12 H',
  wholePlan: 'THE WHOLE PLAN',
  plannedAt: 'PLANNED %@',
  oldPlan: 'OLD PLAN · %@',
  now: 'NOW',
  stores: 'charges',
  gives: 'discharges',
  givesSells: 'discharges and sells',
  waits: 'waits',
  carCharges: 'car charges',
  carGoal: 'car at %@',
  belowZero: 'below zero',
  noPrice: 'no price yet',
} as const

export interface PlanStrip {
  grid: SlotGrid
  nowMs: number
  /** What the battery does per quarter; null while it waits or without a plan. */
  battery: (Battery | null)[]
  car: boolean[]
  /** The quarter in which a car's charge ends, and the level it charges toward. */
  goals: Map<number, number>
  /** The price per quarter in minor units; null before the market priced it. */
  minor: (number | null)[]
  /** Its strength, by thirds of the window's range: the dearer, the stronger. */
  thirds: (Third | null)[]
  /** What the plan does per quarter, for the bar's colour. */
  planned: (Planned | null)[]
  /** The bars stand on zero and reach a round top. */
  scale: PriceScale
  /** The price of the quarter running now, for the dashed line. */
  nowMinor: number | null
  /** Where the plan leaves the battery by each quarter's end, in percent. */
  levelPct: (number | null)[]
  batteryRuns: Run<Battery>[]
  carRuns: Run<true>[]
  priceRuns: Run<number>[]
  passes: PlanPass[]
  /** Stretches the market has not priced yet: hatched stubs, never a level. */
  pending: Run<true>[]
  /** Local three-hour marks: "18", "21", "00". */
  hours: Tick[]
  /** What a finger reads per quarter: "02:15 · 31 öre · charges · 58 %". */
  readouts: string[]
  quarters: Quarter[]
  /** "NEXT 12 H", "PLANNED 14:05", "OLD PLAN · 14:05". */
  kicker: string
  /** Old, unmade or unanswered: every mark in ink3. */
  grey: boolean
  /** The home has a charger, so the car's lane keeps its idle line. */
  hasCar: boolean
  /** The plan sells what the battery gives, so the legend names it. */
  sells: boolean
  currency: string
}

/** Which third of the window's range a price falls in. A flat window is the
 *  middle, not the cheap end. */
export function third(v: number, lo: number, hi: number): Third {
  if (hi - lo < 0.5) return 'middle'
  const t = (hi - lo) / 3
  return v < lo + t ? 'cheap' : v >= lo + 2 * t ? 'dear' : 'middle'
}

/** Stretches of equal values; null ends a stretch and starts none. */
export function runs<V>(values: readonly (V | null)[]): Run<V>[] {
  const out: Run<V>[] = []
  let i = 0
  while (i < values.length) {
    const v = values[i]
    if (v === null || v === undefined) { i++; continue }
    let j = i + 1
    while (j < values.length && values[j] === v) j++
    out.push({ first: i, count: j - i, value: v })
    i = j
  }
  return out
}

/**
 * The strip at the moment's minute: the next twelve hours, or `quarters`
 * of them for a strip over the whole plan, its hours every six once it runs
 * past a day's half.
 */
export function buildStrip(entry: PlanEntry | null, moment: PlanMoment, hasCar: boolean, quarters = STRIP_QUARTERS): PlanStrip {
  const clock = new ZoneClock(entry?.timeZone ?? moment.timeZone)
  const nowMs = moment.atMs
  const first = clock.alignDown(nowMs, QUARTER_MS)
  const count = Math.max(STRIP_QUARTERS, quarters)
  const grid = new SlotGrid(first, QUARTER_MS, count)
  const currency = entry?.currency || 'SEK'
  const prices = entry ? pricesIn(entry, first, grid.toMs) : []
  const slots = [...(entry?.battery ?? [])].sort((a, b) => a.startMs - b.startMs)
  const charges = entry?.charges ?? []
  const kinds = entry ? new PlanKinds(entry) : null

  const minor: (number | null)[] = []
  const planned: (EntrySlot | null)[] = []
  const battery: (Battery | null)[] = []
  const car: boolean[] = []
  const kind: (Planned | null)[] = []
  for (let i = 0; i < count; i++) {
    const start = grid.startMs(i), end = grid.endMs(i), from = Math.max(start, nowMs)
    minor.push(covering(prices, from, end)?.totalMinor ?? null)
    const slot = covering(slots, from, end)
    planned.push(slot)
    battery.push(batteryOf(slot))
    car.push(charges.some((c) => c.fromMs < end && c.toMs > start))
    kind.push(kinds?.kind(from, end) ?? null)
  }

  const goals = new Map<number, number>()
  // Once per car, where its last window ends at the goal.
  for (const c of charges) {
    if (!(c.toMs > first && c.toMs <= grid.toMs) || (entry && chargesAgain(entry, c)) || c.targetPct === null) continue
    goals.set(grid.index(c.toMs - 1), c.targetPct)
  }

  const known = minor.filter((m): m is number => m !== null)
  const lo = known.length ? Math.min(...known) : 0
  const hi = known.length ? Math.max(...known) : 0

  // Whole local hours every three, or six on a long strip, by the wall clock.
  const hours: Tick[] = []
  const every = count > 64 ? 360 : 180
  for (let t = clock.alignDown(first, HOUR_MS) + HOUR_MS; t < grid.toMs - QUARTER_MS; t += HOUR_MS) {
    if (clock.minuteOfDay(t) % every === 0) hours.push({ ms: t, label: clock.label(t).slice(0, 2) })
  }

  const unit = unitFor(currency).label
  const doing = planned.map((slot, i) => {
    const parts: string[] = []
    if (slot) {
      const b = battery[i]
      parts.push(b === 'stores' ? STRIP_WORDS.stores : b === 'gives' ? STRIP_WORDS.gives : b === 'sells' ? STRIP_WORDS.givesSells : STRIP_WORDS.waits)
      if (slot.levelPct !== null) parts.push(percent(slot.levelPct))
    }
    const goal = goals.get(i)
    if (goal !== undefined) parts.push(fill(STRIP_WORDS.carGoal, percent(goal)))
    else if (car[i]) parts.push(STRIP_WORDS.carCharges)
    return parts.join(' · ')
  })
  const readouts = minor.map((m, i) => {
    const parts = [clock.label(grid.startMs(i))]
    if (m === null) parts.push(STRIP_WORDS.noPrice)
    else {
      const figure = `${priceWhole(Math.abs(m), currency)} ${unit}`
      parts.push(m < 0 ? `${figure} ${STRIP_WORDS.belowZero}` : figure)
    }
    if (doing[i]) parts.push(doing[i]!)
    return parts.join(' · ')
  })

  let kicker: string
  if (moment.state === 'plan' && moment.readAtMs !== null) kicker = fill(STRIP_WORDS.plannedAt, clock.label(moment.readAtMs))
  else if (moment.state === 'old' && moment.readAtMs !== null) kicker = fill(STRIP_WORDS.oldPlan, clock.label(moment.readAtMs))
  else kicker = count > STRIP_QUARTERS ? STRIP_WORDS.wholePlan : STRIP_WORDS.next12h

  return {
    grid,
    nowMs,
    battery,
    car,
    goals,
    minor,
    thirds: minor.map((m) => (m === null ? null : third(m, lo, hi))),
    planned: kind,
    scale: new PriceScale(known, currency),
    nowMinor: minor[0] ?? null,
    levelPct: planned.map((s) => s?.levelPct ?? null),
    batteryRuns: runs(battery),
    carRuns: runs(car.map((c) => (c ? (true as const) : null))),
    priceRuns: runs(minor),
    passes: entry ? passes(entry, grid, nowMs, minor, clock) : [],
    pending: runs(minor.map((m) => (m === null ? (true as const) : null))),
    hours,
    readouts,
    quarters: minor.map((m, i) => ({
      time: clock.label(grid.startMs(i)),
      price: m === null ? null : priceWhole(m, currency),
      doing: doing[i]!,
    })),
    kicker,
    grey: moment.grey,
    hasCar: hasCar || charges.length > 0,
    sells: battery.includes('sells'),
    currency,
  }
}

// ---- The bars' ink ----------------------------------------------------------

/** A bar's fill: an energy hue or ink, at a strength. */
export interface BarInk {
  hue: 'stores' | 'gives' | 'grid' | 'car' | 'ink'
  opacity: number
}

/** The design's thirds: the dearer, the stronger. */
const INK: Record<Third, number> = { cheap: 0.32, middle: 0.5, dear: 0.8 }

/**
 * What quarter `i`'s bar is filled with: the colour of the chosen pass over
 * it at full strength, the colour of what the plan does there faintly, or
 * ink by its third. Dearer is stronger. The grid's magenta where the home
 * sells what the battery gives. An old plan is ink3 throughout.
 */
export function barInk(strip: PlanStrip, i: number, chosen: PlanPass | null): BarInk | null {
  if (strip.minor[i] === null) return null
  const t = strip.thirds[i] ?? 'middle'
  if (strip.grey) return { hue: 'ink', opacity: 0.3 }
  const dear = t === 'dear'
  if (chosen && i >= chosen.first && i <= chosen.last && (chosen.kind === 'car' || strip.battery[i] !== null)) {
    const hue = chosen.kind !== 'car' && strip.battery[i] === 'sells' ? 'grid' : chosen.kind
    return { hue, opacity: dear ? 0.9 : 0.7 }
  }
  const k = strip.planned[i]
  if (k) return { hue: k === 'sells' ? 'grid' : k, opacity: dear ? 0.5 : 0.36 }
  return { hue: 'ink', opacity: INK[t] }
}

// ---- Where the parts sit -----------------------------------------------------

/**
 * Where the parts of the strip sit, from the top of its drawing, in CSS
 * pixels: two 6 px lanes 4 px apart (battery, then car), the price bars from
 * zero, and the hours under them. The price's scale takes a gutter on the
 * right, so the quarters run across the rest.
 */
export const LANE = 6
export const BATTERY_Y = 3
export const CAR_Y = 13
export const LANES_BOTTOM = STRIP_PARTS.lanes

export interface StripLayout {
  width: number
  plotWidth: number
  /** The battery level's row, between the lanes and the price: none on Now. */
  levelHeight: number
  /** Where a level sits in its row, 100 % at the top. */
  levelY(pct: number): number
  priceTop: number
  priceHeight: number
  priceBottom: number
  hoursTop: number
  height: number
  /** Where a price sits in the row. */
  priceY(minor: number): number
  /** A run of quarters' left and right edge, with a 1 px gap before the next. */
  span(first: number, last: number): { x0: number; x1: number }
}

export function stripLayout(strip: PlanStrip, width: number, priceHeight: number, axis = 10, levelHeight = 0): StripLayout {
  // Room for "600", or for "100 %" beside a level row.
  const gutter = Math.ceil(axis * (levelHeight > 0 ? 3.4 : 2.4)) + 4
  const plotWidth = Math.max(0, width - gutter)
  const priceTop = LANES_BOTTOM + levelHeight
  const priceBottom = priceTop + priceHeight
  const hoursTop = priceBottom + 3
  // 100 % and 0 % clear of the lanes, and 0 %'s figure clear of the price's top figure.
  const levelTop = LANES_BOTTOM + 5
  const levelBottom = priceTop - Math.max(14, Math.ceil(axis * 1.2))
  return {
    width,
    plotWidth,
    levelHeight,
    levelY: (pct) => levelBottom - (Math.min(100, Math.max(0, pct)) / 100) * (levelBottom - levelTop),
    priceTop,
    priceHeight,
    priceBottom,
    hoursTop,
    height: plotHeight(priceHeight, levelHeight, axis),
    priceY: (minor) => priceBottom - strip.scale.fraction(minor) * priceHeight,
    span(first, last) {
      const x0 = Math.round(Math.max(0, strip.grid.x(strip.grid.startMs(first), plotWidth)))
      const x1 = Math.round(Math.min(plotWidth, strip.grid.x(strip.grid.endMs(last), plotWidth))) - 1
      return { x0, x1: Math.max(x0, x1) }
    },
  }
}
