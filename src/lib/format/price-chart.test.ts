import { describe, expect, it } from 'vitest'
import type { PriceSlot } from '$lib/protocol/messages'
import type { EntrySlot, PlanEntry } from './plan-entry'
import { PRICE_WORDS, buildPriceChart, isEmpty, meanOf, spanWhen } from './price-chart'
import { ZoneClock } from './zone-clock'
import { at } from './plan-night.fixture'

/* The iPhone's ChartRecipeTests for the price, case for case, on Stockholm's
 * clock in October 2026. */

const clock = new ZoneClock('Europe/Stockholm')
const HOUR = 3_600_000
const QUARTER = 900_000

function quarters(from: number, count: number, price: (i: number) => number): PriceSlot[] {
  return Array.from({ length: count }, (_, i) => ({ startMs: from + i * QUARTER, durationMs: QUARTER, spotMinor: price(i), totalMinor: price(i) }))
}

function slot(startMs: number, durationMs: number, batteryW: number, gridW: number | null = null): EntrySlot {
  return { startMs, durationMs, batteryW, reason: '', levelPct: null, gridW }
}

function plan(battery: EntrySlot[], charges: PlanEntry['charges'] = []): PlanEntry {
  return { battery, charges, prices: [], currency: 'SEK', boxStale: false }
}

const build = (slots: PriceSlot[], nowMs: number, extra: Partial<Parameters<typeof buildPriceChart>[1]> = {}) =>
  buildPriceChart(slots, { currency: 'SEK', nowMs, clock, ...extra })

describe('the price chart', () => {
  it('starts at the slot now is in and covers a day', () => {
    const midnight = at(14, 0)
    // Today only: tomorrow is not published yet.
    const chart = build(quarters(midnight, 96, (i) => 20 + i), at(14, 10, 7))
    expect(chart.grid.count).toBe(96)
    expect(chart.grid.stepMs).toBe(QUARTER)
    expect(chart.grid.firstMs).toBe(at(14, 10))
    expect(chart.nowIndex).toBe(0)
    // From midnight on nothing is published: hatched, with its hint.
    expect(chart.pending).toEqual([56, 95])
    expect(chart.pendingText).toBe(PRICE_WORDS.tomorrowAround)
    expect(chart.minor[55]).toBe(115)
    expect(chart.minor[56]).toBeNull()
    // Hour labels at 12 and 18, never within 1.5 h of now or an hour of the
    // right edge.
    expect(chart.hours.map((h) => h.label)).toEqual(['12', '18', '00', '06'])
    expect(chart.when[0]).toBe('10:00–10:15')
    expect(chart.tag[0]).toBe('10:00  60.0 öre')
    expect(chart.midnights).toEqual([at(15, 0)])
  })

  it('puts hourly prices on an hourly grid', () => {
    const from = at(14, 0)
    const slots = Array.from({ length: 48 }, (_, i) => ({ startMs: from + i * HOUR, durationMs: HOUR, spotMinor: 50, totalMinor: 40 + (i % 5) }))
    const chart = build(slots, at(14, 9, 30))
    expect(chart.grid.count).toBe(24)
    expect(chart.grid.stepMs).toBe(HOUR)
    expect(chart.grid.firstMs).toBe(at(14, 9))
  })

  it('inks its bars by thirds of the range and stands them on zero', () => {
    const from = at(14, 0)
    const chart = build(quarters(from, 96, (i) => [10, 39, 40, 69, 70, 100][i % 6]!), from)
    expect(chart.thirds.slice(0, 6)).toEqual(['cheap', 'cheap', 'middle', 'middle', 'dear', 'dear'])
    expect(chart.scale.top).toBeGreaterThanOrEqual(100)
    expect(chart.scale.bottom).toBe(0)
    expect(chart.meanMinor).toBeCloseTo(54.666666666666664, 9)
    expect(chart.lines.map((l) => l.label)).toEqual(['25', '50', '75', '100'])
  })

  it('hangs a price below zero under the line and says it in words', () => {
    const from = at(14, 0)
    const chart = build(quarters(from, 96, (i) => (i === 8 ? -12.5 : 40)), from)
    expect(chart.scale.bottom).toBeLessThan(-12.5)
    for (const s of [...chart.figure, ...chart.tag]) expect(s).not.toMatch(/[-−]/)
    expect(chart.doing[8]!.startsWith(PRICE_WORDS.paid)).toBe(true)
    expect(chart.doing[9]).toBe('')
  })

  it('fills the quarter grid with hourly prices and finds the cheapest two hours', () => {
    const from = at(14, 0)
    // Quarters today, hours tomorrow, as some markets publish.
    const today = quarters(from, 96, (i) => (i >= 80 && i < 88 ? 5 : 50))
    const tomorrow = Array.from({ length: 24 }, (_, i) => ({ startMs: from + 24 * HOUR + i * HOUR, durationMs: HOUR, spotMinor: 60, totalMinor: 60 }))
    const chart = build([...today, ...tomorrow], at(14, 18))
    expect(chart.grid.stepMs).toBe(QUARTER)
    expect(chart.pending).toBeNull()
    expect(chart.minor[95]).toBe(60)
    const [a, b] = chart.cheapest!
    expect(chart.when[a]!.startsWith('20:00')).toBe(true)
    expect(chart.when[b]!.endsWith('22:00')).toBe(true)
    expect(chart.cheapestText).toBe('CHEAPEST 20:00–22:00 · 5.0 ÖRE')
  })

  it('says what the plan does in each slot', () => {
    const from = at(14, 0)
    const chart = build(quarters(from, 96, () => 40), from, { plan: plan([slot(from + HOUR, QUARTER, 3_000)]) })
    expect(chart.doing[4]).toBe('Battery charges')
    expect(chart.doing[3]).toBe('')
    expect(chart.doing[5]).toBe('')
  })

  /* Erik and xorath, 21 Nov 2026: the chart Now's price opens was grey where
   * Now's strip showed the plan. The battery's run first, then the car;
   * nothing for a slot gone by. */
  it('colours the bars the plan acts in', () => {
    const from = at(14, 0)
    const slots = quarters(from - HOUR, 100, () => 40)
    const entry = plan(
      [
        slot(from - HOUR, HOUR, 3_000),
        slot(from + HOUR, QUARTER, 3_000),
        slot(from + 2 * HOUR, QUARTER, -3_000),
        slot(from + 3 * HOUR, QUARTER, -3_000, -2_500),
        slot(from + 4 * HOUR, QUARTER, 0),
        slot(from + 5 * HOUR, QUARTER, 3_000),
      ],
      [
        { loadpointId: 'lp', fromMs: from + 4 * HOUR, toMs: from + 4 * HOUR + QUARTER, energyWh: null, targetPct: null, goalMs: null },
        { loadpointId: 'lp', fromMs: from + 5 * HOUR, toMs: from + 5 * HOUR + QUARTER, energyWh: null, targetPct: null, goalMs: null },
      ],
    )
    const chart = build(slots, from, { fromMs: from - HOUR, spanMs: 8 * HOUR, plan: entry })
    // The hour before now charged, but it has gone by.
    expect(chart.planned.slice(0, 5)).toEqual([null, null, null, null, null])
    expect(chart.planned[8]).toBe('stores')
    expect(chart.planned[12]).toBe('gives')
    expect(chart.planned[16]).toBe('sells')
    // An idle battery leaves the slot to the car; a running one keeps it.
    expect(chart.planned[20]).toBe('car')
    expect(chart.planned[24]).toBe('stores')
    expect(chart.planned[9]).toBeNull()
    expect(chart.planned[21]).toBeNull()
    // Without a plan nothing is coloured.
    expect(build(slots, from).planned.every((p) => p === null)).toBe(true)
    // The line names each run with its kind, so its words take the bars' colours.
    expect(chart.planParts.map((p) => p.kind)).toEqual(['stores', 'gives'])
    // The first run of each in the window, the hour gone by included.
    expect(chart.planParts.map((p) => p.text)).toEqual(['CHARGES 23–00 AT 40', 'DISCHARGES 02:00–02:15 AT 40'])
    expect(chart.planLine).toBe('CHARGES 23–00 AT 40 · DISCHARGES 02:00–02:15 AT 40 ÖRE')
  })

  it('names a run on whole hours by its hours, and the prices it meets', () => {
    const from = at(14, 0)
    const slots = quarters(from, 96, (i) => 40 + i)
    const entry = plan(Array.from({ length: 8 }, (_, i) => slot(from + 2 * HOUR + i * QUARTER, QUARTER, 3_000)))
    const chart = build(slots, from, { plan: entry })
    expect(chart.planParts).toEqual([{ kind: 'stores', text: 'CHARGES 02–04 AT 48–55' }])
  })

  /* xorath, 21 Nov 2026, from elklocka: the day's high and low, each marked by
   * its bar. A flat day has neither. */
  it('marks the dearest and the cheapest slot', () => {
    const from = at(14, 0)
    const chart = build(quarters(from, 96, (i) => (i === 30 ? 290 : i === 70 ? 150 : i === 80 ? 290 : 200)), from)
    expect(chart.high).toBe(30)
    expect(chart.low).toBe(70)
    const flat = build(quarters(from, 96, () => 90), from)
    expect(flat.high).toBeNull()
    expect(flat.low).toBeNull()
  })

  /* Past either edge the finger keeps the edge's slot; a hole keeps its own
   * slot and says it has no price. */
  it('gives a finger a price slot everywhere', () => {
    const from = at(14, 0)
    const slots = quarters(from, 96, (i) => 50 + i)
    slots.splice(2, 1)
    const chart = build(slots, from)
    expect(chart.grid.indexAtX(-40, 300)).toBe(0)
    expect(chart.grid.indexAtX(340, 300)).toBe(95)
    expect(chart.minor[2]).toBeNull()
    expect(chart.minor[1]).toBe(51)
    expect(chart.minor[3]).toBe(53)
    expect(chart.figure[2]).toBe('—')
    expect(chart.doing[2]).toBe(PRICE_WORDS.noPriceYet)
    expect(chart.pending).toBeNull()
    // Two fingers over the hole average the prices that exist.
    expect(meanOf(chart, 1, 3)).toBe(52)
    expect(meanOf(chart, 2, 2)).toBeNull()
    expect(spanWhen(chart, 0, 7)).toBe('00:00–02:00')
  })

  it('labels the hours before now too, clear of its label', () => {
    const from = at(14, 0)
    const chart = build(quarters(from, 96, () => 40), at(14, 10, 7), { fromMs: from })
    expect(chart.hours.map((h) => h.label)).toEqual(['06', '12', '18'])
  })

  it('draws a day behind with no now and nothing pending', () => {
    const from = at(14, 0)
    const chart = build(quarters(from, 80, () => 40), at(15, 10), { fromMs: from })
    expect(chart.nowIndex).toBeNull()
    expect(chart.pending).toBeNull()
    expect(chart.hours.map((h) => h.label)).toEqual(['06', '12', '18'])
    expect(isEmpty(build([], at(15, 10), { fromMs: from }))).toBe(true)
  })
})
