/* The price view's chart, worked out once per change of prices, plan, window
 * or minute, so a finger costs a subscript.
 *
 * The iPhone's `PriceChart.build`. A price holds across its slot, so each
 * slot is a bar on a uniform grid that starts at the slot now is in, or at
 * the window a finger moved it to. The bars stand on zero (`PriceScale`).
 * Each is ink by thirds of the window's range, or the colour of what the plan
 * does then, as on Now's strip (Erik and xorath, 21 Nov 2026). It carries the
 * window's dearest and cheapest slot, the average, the cheapest two hours,
 * now, the slots still to be priced, and what a finger reads on each slot.
 */

import { unitFor } from '$vendor/ftw/price-units.js'
import type { PriceSlot } from '$lib/protocol/messages'
import type { PlanEntry } from './plan-entry'
import { cheapestBlock, events, fill, percent, priceText, type PlanEvent } from './plan-glance'
import { PlanKinds, SlotGrid, third, type Planned, type Third, type Tick } from './plan-strip'
import { PriceScale } from './price-scale'
import { ZoneClock } from './zone-clock'

const HOUR_MS = 3_600_000

/** The price view's words. The iPhone's English, word for word. */
export const PRICE_WORDS = {
  title: 'Electricity price',
  cheapest: 'CHEAPEST %@ · %@',
  average: 'AVG',
  now: 'NOW',
  tomorrowAround: 'TOMORROW ~13:00',
  tomorrow: 'TOMORROW',
  noPriceYet: 'No price yet',
  paid: 'Below zero: you are paid to use power',
  stores: 'CHARGES %@ AT %@',
  gives: 'DISCHARGES %@ AT %@',
  nowIn: 'Now · %@',
  nowAlone: 'Now',
  dayAverage: '%@ · average',
  averageOf: 'average %@',
  avgOf: 'avg %@',
  nothingPlanned: 'Nothing planned then',
  reading: 'Reading the prices from your box…',
  noPricesThen: 'No prices for this time.',
  noPricesAhead: 'No prices ahead yet.',
  today: 'Today',
  carTo: 'Car charges to %@',
  carToward: 'Car charges toward %@',
  car: 'Car charges',
  batteryCharging: 'Battery charges',
  batteryGiving: 'Battery discharges',
} as const

/** One run of the plan under the chart, in the colour of the bars it names. */
export interface PlanPart {
  kind: 'stores' | 'gives'
  /** "CHARGES 10:30–15:00 AT 49–68", the unit after it. */
  text: string
}

/** A dashed line across the plot at a round price, with its figure. */
export interface PriceLine {
  minor: number
  label: string
}

export interface PriceChart {
  grid: SlotGrid
  /** Minor units per kWh, per slot; null where no price is published yet. */
  minor: (number | null)[]
  thirds: (Third | null)[]
  /** What the plan does per slot still to come; null where it does neither. */
  planned: (Planned | null)[]
  /** The window's dearest and cheapest slot, the first of equals; null when
   *  its prices are all one. */
  high: number | null
  low: number | null
  /** Zero at the foot and a round top over the dearest. */
  scale: PriceScale
  /** Three to five round prices with their figures. */
  lines: PriceLine[]
  /** Each local midnight inside the window. */
  midnights: number[]
  meanMinor: number | null
  /** "101". */
  meanText: string
  /** The cheapest two whole hours in a row, as slot indices. */
  cheapest: [number, number] | null
  /** "CHEAPEST 00:00–02:00 · 28.5 ÖRE". */
  cheapestText: string
  nowMs: number
  nowIndex: number | null
  /** The slots at the end of the window with no price yet. */
  pending: [number, number] | null
  /** "TOMORROW ~13:00", over them. */
  pendingText: string
  hours: Tick[]
  /** "öre/kWh". */
  unit: string
  /** "öre". */
  unitLabel: string
  /** Per slot: "02:15–02:30". */
  when: string[]
  /** Per slot: "31.0", never with a minus sign. */
  figure: string[]
  /** Per slot, for the tag on the rule: "02:15  31.0 öre". */
  tag: string[]
  /** Per slot: a price below zero in words, and what the plan does then. */
  doing: string[]
  planParts: PlanPart[]
  /** The parts in one line, for a screen reader. */
  planLine: string
  currency: string
  /** The clock at each slot's edge: entry i starts slot i, the last ends the window. */
  edges: string[]
  /** Prefix sums of the known prices and of how many there are. */
  sums: number[]
  counts: number[]
}

export interface BuildOptions {
  currency: string
  nowMs: number
  /** Where the window starts; else at the slot now is in. */
  fromMs?: number | null
  spanMs?: number
  /** How far apart the hour labels are. */
  everyHours?: number
  plan?: PlanEntry | null
  clock: ZoneClock
}

/** Whether any slot has a price. */
export function isEmpty(chart: PriceChart): boolean {
  return !chart.minor.some((m) => m !== null)
}

/** The mean of the known prices from slot `a` to slot `b`, in minor units. */
export function meanOf(chart: PriceChart, a: number, b: number): number | null {
  const lo = Math.max(0, Math.min(a, b)), hi = Math.min(chart.minor.length - 1, Math.max(a, b))
  if (hi < lo || chart.counts[hi + 1]! <= chart.counts[lo]!) return null
  return (chart.sums[hi + 1]! - chart.sums[lo]!) / (chart.counts[hi + 1]! - chart.counts[lo]!)
}

/** "02:00–04:00", for two fingers. */
export function spanWhen(chart: PriceChart, a: number, b: number): string {
  const lo = Math.max(0, Math.min(a, b)), hi = Math.max(a, b)
  return `${chart.edges[lo]}–${chart.edges[Math.min(chart.edges.length - 1, hi + 1)]}`
}

/** "51.9", never with a minus sign. */
export function priceFigure(minor: number, currency: string): string {
  return priceText(Math.abs(minor), currency)
}

/** What the plan does in one event, in a few words. */
export function what(e: PlanEvent): string {
  switch (e.kind) {
    case 'car':
      return e.targetPct === null ? PRICE_WORDS.car : fill(e.chargesAgain ? PRICE_WORDS.carToward : PRICE_WORDS.carTo, percent(e.targetPct))
    case 'charge': return PRICE_WORDS.batteryCharging
    case 'discharge': return PRICE_WORDS.batteryGiving
    default: return ''
  }
}

/**
 * The chart of `slots` across one window `spanMs` long, from `fromMs` where
 * one is given, else from the slot now is in. A window behind now draws the
 * same way, with no now and nothing pending.
 */
export function buildPriceChart(slots: readonly PriceSlot[], o: BuildOptions): PriceChart {
  const { currency, nowMs, clock } = o
  const spanMs = o.spanMs ?? 24 * HOUR_MS
  const plan = o.plan ?? null
  const valid = slots.filter((s) => Number.isFinite(s.totalMinor) && s.durationMs > 0).sort((a, b) => a.startMs - b.startMs)
  const anchor = o.fromMs ?? nowMs
  const inWindow = valid.filter((s) => s.startMs + s.durationMs > anchor && s.startMs < anchor + spanMs)
  // One step for the window: the shortest slot in it, so an hour of quarters
  // and an hourly slot sit on the same grid.
  const stepMs = Math.max(60_000, inWindow.length ? Math.min(...inWindow.map((s) => s.durationMs)) : 900_000)
  const current = inWindow.find((s) => s.startMs <= anchor)
  const fromMs = o.fromMs != null ? clock.alignDown(o.fromMs, stepMs) : current?.startMs ?? clock.alignDown(nowMs, stepMs)
  const count = Math.max(1, Math.ceil(spanMs / stepMs))
  const grid = new SlotGrid(fromMs, stepMs, count)
  const toMs = grid.toMs

  // The price that holds at each slot's start.
  const minor: (number | null)[] = []
  let k = 0
  for (let i = 0; i < count; i++) {
    const ms = grid.startMs(i)
    while (k + 1 < valid.length && valid[k + 1]!.startMs <= ms) k++
    const s = valid[k]
    minor.push(s && s.startMs <= ms && ms < s.startMs + s.durationMs ? s.totalMinor : null)
  }

  const known = minor.filter((m): m is number => m !== null)
  const lo = known.length ? Math.min(...known) : 0
  const hi = known.length ? Math.max(...known) : 0
  const thirds = minor.map((m) => (m === null ? null : third(m, lo, hi)))

  // What the plan does in each slot still to come, by the strip's rules: the
  // part of the slot from now on, the battery before the car.
  const planned: (Planned | null)[] = new Array(count).fill(null)
  if (plan) {
    const kinds = new PlanKinds(plan)
    for (let i = 0; i < count; i++) {
      if (grid.endMs(i) > nowMs) planned[i] = kinds.kind(Math.max(grid.startMs(i), nowMs), grid.endMs(i))
    }
  }
  const high = hi > lo ? minor.indexOf(hi) : null
  const low = hi > lo ? minor.indexOf(lo) : null

  const scale = new PriceScale(known, currency)
  const lines = scale.ticks.map((v) => ({ minor: v, label: scale.label(v) }))
  const meanMinor = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null

  const unit = unitFor(currency)
  const figure = (m: number) => priceFigure(m, currency)
  const span = (a: number, b: number) => `${clock.label(a)}–${clock.label(b)}`

  let cheapest: [number, number] | null = null
  let cheapestText = ''
  const inside = valid.filter((s) => s.startMs + s.durationMs > fromMs && s.startMs < toMs)
  const block = cheapestBlock(inside, 2)
  if (block) {
    cheapest = [grid.index(Math.max(block.startMs, fromMs)), grid.index(Math.min(block.endMs, toMs) - 1)]
    cheapestText = fill(PRICE_WORDS.cheapest, span(block.startMs, block.endMs), `${figure(block.meanMinor)} ${unit.label.toUpperCase()}`)
  }

  const nowIndex = nowMs >= fromMs && nowMs < toMs ? grid.index(nowMs) : null

  // Only a window that reaches past now can be waiting for the market. A day
  // behind with no price at its end is a hole, not a market yet to speak.
  let pending: [number, number] | null = null
  let pendingText = ''
  let lastKnown = -1
  for (let i = count - 1; i >= 0; i--) if (minor[i] !== null) { lastKnown = i; break }
  if (toMs > nowMs && minor[count - 1] === null && lastKnown >= 0) {
    pending = [lastKnown + 1, count - 1]
    if (clock.minuteOfDay(grid.startMs(lastKnown + 1)) === 0) {
      pendingText = clock.minuteOfDay(nowMs) < 14 * 60 ? PRICE_WORDS.tomorrowAround : PRICE_WORDS.tomorrow
    }
  }

  // Whole local hours a few apart, clear of now's label either side and an
  // hour from the right edge. A window with no now has no label to keep
  // clear of. (The iPhone keeps clear only after now, which drops every hour
  // before it once a finger has moved now into the window's middle.)
  const every = Math.max(1, o.everyHours ?? 6)
  const hours: Tick[] = []
  for (let t = clock.alignDown(fromMs, HOUR_MS) + HOUR_MS; t <= toMs - HOUR_MS; t += HOUR_MS) {
    const minute = clock.minuteOfDay(t)
    if (minute % 60 === 0 && (minute / 60) % every === 0 && (nowIndex === null || Math.abs(t - nowMs) >= 1.5 * HOUR_MS)) {
      hours.push({ ms: t, label: clock.label(t).slice(0, 2) })
    }
  }
  const midnights: number[] = []
  for (let t = clock.alignDown(fromMs, HOUR_MS) + HOUR_MS; t < toMs; t += HOUR_MS) {
    if (clock.minuteOfDay(t) === 0) midnights.push(t)
  }

  // One label per edge: each slot ends where the next starts.
  const edges = Array.from({ length: count + 1 }, (_, i) => clock.label(grid.startMs(i)))
  const when: string[] = [], figures: string[] = [], tags: string[] = [], doing: string[] = []
  for (let i = 0; i < count; i++) {
    when.push(`${edges[i]}–${edges[i + 1]}`)
    const m = minor[i]
    if (m === null || m === undefined) {
      figures.push('—')
      tags.push(`${edges[i]}  —`)
      doing.push(PRICE_WORDS.noPriceYet)
      continue
    }
    const f = figure(m)
    figures.push(f)
    tags.push(`${edges[i]}  ${f} ${unit.label}`)
    const parts: string[] = m < 0 ? [PRICE_WORDS.paid] : []
    if (plan) {
      const start = grid.startMs(i)
      parts.push(...events(plan, start, start + stepMs).filter((e) => e.kind !== 'cheap').slice(0, 2).map(what))
    }
    doing.push(parts.join(' · '))
  }

  const planParts = plan ? partsOf(plan, grid, minor, currency, clock) : []
  const planLine = planParts.length ? `${planParts.map((p) => p.text).join(' · ')} ${unit.label.toUpperCase()}` : ''

  const sums = [0], counts = [0]
  for (const m of minor) {
    sums.push(sums[sums.length - 1]! + (m ?? 0))
    counts.push(counts[counts.length - 1]! + (m === null ? 0 : 1))
  }

  return {
    grid, minor, thirds, planned, high, low, scale, lines, midnights,
    meanMinor, meanText: meanMinor === null ? '' : figure(meanMinor),
    cheapest, cheapestText, nowMs, nowIndex, pending, pendingText, hours,
    unit: unit.perKwh, unitLabel: unit.label,
    when, figure: figures, tag: tags, doing, planParts, planLine, currency, edges, sums, counts,
  }
}

/** The plan's first run of charging and of discharging inside the window, in
 *  the order they come, each with the range of prices under it in whole units. */
function partsOf(plan: PlanEntry, grid: SlotGrid, minor: (number | null)[], currency: string, clock: ZoneClock): PlanPart[] {
  const runs = events(plan, grid.firstMs, grid.toMs).filter((e) => e.kind === 'charge' || e.kind === 'discharge')
  const out: { startMs: number; part: PlanPart }[] = []
  const scale = unitFor(currency).scale
  const whole = (m: number) => String(Math.round(Math.max(0, m) * scale))
  for (const kind of ['charge', 'discharge'] as const) {
    const e = runs.find((r) => r.kind === kind)
    if (!e) continue
    const a = Math.max(e.startMs, grid.firstMs), b = Math.min(e.endMs, grid.toMs)
    if (!(b > a)) continue
    const prices: number[] = []
    for (let i = 0; i < grid.count; i++) {
      const m = minor[i]
      if (grid.startMs(i) < b && grid.endMs(i) > a && m !== null && m !== undefined) prices.push(m)
    }
    if (!prices.length) continue
    const lo = whole(Math.min(...prices)), hi = whole(Math.max(...prices))
    const range = lo === hi ? lo : `${lo}–${hi}`
    const onHours = clock.minuteOfDay(a) % 60 === 0 && clock.minuteOfDay(b) % 60 === 0
    const when = onHours ? `${clock.label(a).slice(0, 2)}–${clock.label(b).slice(0, 2)}` : `${clock.label(a)}–${clock.label(b)}`
    const stores = kind === 'charge'
    out.push({ startMs: a, part: { kind: stores ? 'stores' : 'gives', text: fill(stores ? PRICE_WORDS.stores : PRICE_WORDS.gives, when, range) } })
  }
  return out.sort((x, y) => x.startMs - y.startMs).map((x) => x.part)
}
