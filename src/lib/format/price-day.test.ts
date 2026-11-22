/* History's price row. Cases ported from the iPhone's PriceDayTests
 * (ftw-app, FTWSharedTests/PriceDayTests.swift). */

import { describe, it, expect } from 'vitest'
import type { PriceSlot } from '$lib/protocol/messages'
import { priceDay, priceDayShape } from './price-day'
import { clock } from './day'

/** Stockholm in October before the clocks go back: UTC+2. */
const local = (day: number, hour: number, minute = 0) => Date.UTC(2026, 9, day, hour - 2, minute)
const stockholm = (ms: number) => clock(ms, 'Europe/Stockholm')

/** Quarter hours across one day, as the Nordic market has priced since
 *  October 2025. `total` is what the household pays. */
function quarters(day: number, total: (hour: number) => number, from = 0, to = 24): PriceSlot[] {
  const out: PriceSlot[] = []
  for (let hour = from; hour < to; hour++) {
    for (let q = 0; q < 4; q++) {
      out.push({
        startMs: local(day, hour) + q * 900_000,
        durationMs: 900_000,
        spotMinor: total(hour) * 0.6,
        totalMinor: total(hour),
      })
    }
  }
  return out
}

const day = (slots: PriceSlot[], d = 20) => priceDay(slots, local(d, 0), local(d + 1, 0), 'SEK', stockholm)

describe('a day of prices', () => {
  it('averages by how long each price held', () => {
    const d = day(quarters(20, (h) => (h < 6 ? 50 : 150)))
    expect(d.meanMinor).toBe(125)
    expect(d.lowMinor).toBe(50)
    expect(d.lowAtMs).toBe(local(20, 0))
    expect(d.highMinor).toBe(150)
    expect(d.covered).toBe(1)
    expect(d.note).toBeNull()
    expect(d.bars).toHaveLength(96)
    expect(d.bars[0]!.at).toBeCloseTo(0, 9)
    expect(d.bars[0]!.width).toBeCloseTo(1 / 96, 9)
    expect(d.bars[95]!.at + d.bars[95]!.width).toBeCloseTo(1, 9)
    expect(d.bars[0]!.third).toBe('cheap')
    expect(d.bars[95]!.third).toBe('dear')
  })

  it('gives the average and the cheapest slot with its time', () => {
    expect(day(quarters(20, (h) => (h === 3 ? 11 : 100))).line).toBe('Average 96.3 öre · lowest 11.0 at 03:00')
  })

  it('keeps holes as holes, never zero', () => {
    const d = day([...quarters(20, () => 40, 0, 6), ...quarters(20, () => 100, 12, 24)])
    expect(d.meanMinor).toBe(80)
    expect(d.bars).toHaveLength(72)
    expect(d.bars.some((b) => b.at > 6 / 24 && b.at < 11.9 / 24)).toBe(false)
    expect(d.covered).toBeCloseTo(0.75, 9)
    expect(d.note).toBe('6 h with no price')
  })

  it('says when the box has no price for the day', () => {
    const d = day([])
    expect(d.meanMinor).toBeNull()
    expect(d.bars).toEqual([])
    expect(d.line).toBe('No prices for this day')
    expect(d.note).toBeNull()
    expect(priceDayShape('SEK')).toBe('Average 0 öre · lowest 0 at 00:00')
  })

  it('weighs only the part of a slot inside the day', () => {
    const d = day([
      { startMs: local(19, 23, 30), durationMs: 3_600_000, spotMinor: 0, totalMinor: 0 },
      { startMs: local(20, 0, 30), durationMs: 23 * 3_600_000, spotMinor: 60, totalMinor: 100 },
      { startMs: local(20, 23, 30), durationMs: 3_600_000, spotMinor: 120, totalMinor: 200 },
    ])
    expect(d.meanMinor).toBe(100)
    expect(d.covered).toBe(1)
    expect(d.bars[0]!.width).toBeCloseTo(0.5 / 24, 9)
  })

  it('says below zero in words beside unsigned figures', () => {
    const d = day(quarters(20, (h) => (h === 2 ? -13 : 90)))
    expect(d.line).toBe('Average 85.7 öre · lowest 13.0 at 02:00')
    expect(d.bars.find((b) => b.minor < 0)?.third).toBe('cheap')
    expect(d.note).toBe('Below zero: you are paid to use power')
    expect(day(quarters(20, () => -4)).note).toBe('Below zero: you are paid to use power')
    expect(day(quarters(20, () => 90)).note).toBeNull()
    expect(day(quarters(20, (h) => (h === 2 ? -13 : 90), 0, 12)).note).toBe(
      'Below zero: you are paid to use power · 12 h with no price'
    )
  })
})
