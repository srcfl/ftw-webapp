/* One day of prices, as History's price row tells it.
 *
 * Ported from the iPhone's PriceDay (ftw-app, FTWShared). What the day
 * averaged, what its cheapest slot cost and when, and the day drawn midnight
 * to midnight beside the nodes' own days. The figure is the slots' total, which
 * the caller fills with the price this device chose to show
 * (`$lib/format/price-shown`), as every other price in the app is.
 *
 * Holes are holes. A slot the box has no price for draws nothing, weighs
 * nothing in the average and is said in words, so a day the box never fetched
 * never reads as a day that cost nothing. No figure carries a minus sign: a
 * day below zero says so beside them.
 */

import type { PriceSlot } from '$lib/protocol/messages'
import { unitFor } from '$vendor/ftw/price-units.js'
import { fixed } from './day'

export type PriceThird = 'cheap' | 'middle' | 'dear'

/** One priced slot, as a share of the day. */
export interface PriceDayBar {
  /** Where the slot starts in the day, 0 to 1. */
  at: number
  /** How much of the day it covers. */
  width: number
  /** Minor units per kWh, the total. */
  minor: number
  /** Which third of this day's own range, for the ink. */
  third: PriceThird
}

export interface PriceDay {
  bars: PriceDayBar[]
  /** Weighted by how long each price held. Null when the day has none. */
  meanMinor: number | null
  lowMinor: number | null
  lowAtMs: number | null
  highMinor: number | null
  /** How much of the day has a price, 0 to 1. */
  covered: number
  /** "Average 94 öre · lowest 31 at 03:00", or why there is nothing. */
  line: string
  /** What the figures cannot say: below zero, and time with no price. */
  note: string | null
}

const PAID = 'Below zero: you are paid to use power'
const NONE = 'No prices for this day'

/** "17.4", in the price's own unit and precision, never signed. */
function figure(minor: number, currency: string): string {
  const unit = unitFor(currency)
  const shownValue = Math.abs(minor) * unit.scale
  return fixed(shownValue, shownValue >= 100 ? 0 : unit.decimals)
}

/** The day from `fromMs` to `toMs` out of every slot held. */
export function priceDay(
  slots: readonly PriceSlot[],
  fromMs: number,
  toMs: number,
  currency: string,
  clock: (ms: number) => string
): PriceDay {
  const length = toMs - fromMs
  // Each slot clipped to the day, so one across midnight weighs only the
  // part inside it.
  const inside = slots
    .filter(
      (s) =>
        Number.isFinite(s.totalMinor) &&
        s.durationMs > 0 &&
        s.startMs < toMs &&
        s.startMs + s.durationMs > fromMs
    )
    .sort((a, b) => a.startMs - b.startMs)
    .map((s) => ({
      startMs: Math.max(s.startMs, fromMs),
      endMs: Math.min(s.startMs + s.durationMs, toMs),
      minor: s.totalMinor,
    }))
  if (length <= 0 || inside.length === 0) {
    return { bars: [], meanMinor: null, lowMinor: null, lowAtMs: null, highMinor: null, covered: 0, line: NONE, note: null }
  }

  const held = inside.reduce((sum, s) => sum + (s.endMs - s.startMs), 0)
  const mean = inside.reduce((sum, s) => sum + s.minor * (s.endMs - s.startMs), 0) / held
  const low = inside.reduce((a, b) => (b.minor < a.minor ? b : a))
  const high = inside.reduce((a, b) => (b.minor > a.minor ? b : a))
  const third = (high.minor - low.minor) / 3
  const bars = inside.map((s) => ({
    at: (s.startMs - fromMs) / length,
    width: (s.endMs - s.startMs) / length,
    minor: s.minor,
    third: (high.minor <= low.minor
      ? 'middle'
      : s.minor < low.minor + third
        ? 'cheap'
        : s.minor >= low.minor + 2 * third
          ? 'dear'
          : 'middle') as PriceThird,
  }))

  const unit = unitFor(currency).label
  const notes: string[] = []
  if (low.minor < 0 || mean < 0) notes.push(PAID)
  const missingMs = length - held
  if (missingMs >= 8_640_000) {
    const minutes = Math.round(missingMs / 60_000)
    notes.push(`${minutes < 120 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`} with no price`)
  }

  return {
    bars,
    meanMinor: mean,
    lowMinor: low.minor,
    lowAtMs: low.startMs,
    highMinor: high.minor,
    covered: Math.min(1, held / length),
    line: `Average ${figure(mean, currency)} ${unit} · lowest ${figure(low.minor, currency)} at ${clock(low.startMs)}`,
    note: notes.length > 0 ? notes.join(' · ') : null,
  }
}

/** The row's words before the box has said anything: its shape, held. */
export function priceDayShape(currency: string): string {
  return `Average 0 ${unitFor(currency).label} · lowest 0 at 00:00`
}
