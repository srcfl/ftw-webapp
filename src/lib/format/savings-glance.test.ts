/* What the savings screen says, from the box's rows and totals alone.
 * Cases ported from the iPhone's SavingsGlanceTests (ftw-app,
 * FTWKitTests/SavingsTests.swift), in English. */

import { describe, it, expect } from 'vitest'
import { savingsAnswer, savingsGlance, SAVINGS_PERIODS, type SavingsPeriod } from './savings-glance'

const ZONE = 'Europe/Stockholm'
/** 15 October 2026, 14:32 in Stockholm (summer time, UTC+2). */
const NOW = Date.UTC(2026, 9, 15, 12, 32)

/** One row as Core's ledger path writes it, self-consumption included. */
function row(day: string, saved: number, actual = 3_370, coverage = 1, resolution = 'slot'): Record<string, unknown> {
  return {
    day,
    import_wh: 9_400,
    export_wh: 3_100,
    load_wh: 14_000,
    import_cost_ore: actual + 520,
    export_revenue_ore: 520,
    actual_cost_ore: actual,
    baseline_cost_ore: actual + saved,
    saved_ore: saved,
    self_consumption_cost_ore: actual - 900,
    self_consumption_saved_ore: -900,
    priced_coverage_pct: coverage,
    resolution,
  }
}

function wire(rows: unknown[], saved: number, actual = 20_000) {
  return {
    days: rows,
    totals: {
      import_wh: 60_000,
      export_wh: 20_000,
      actual_cost_ore: actual,
      baseline_cost_ore: actual + saved,
      saved_ore: saved,
      self_consumption_saved_ore: -500,
      priced_coverage_pct: 1,
    },
    tz: ZONE,
    value_scope: 'site_total',
  }
}

const week = () => [9, 10, 11, 12, 13, 14, 15].map((d) => row(`2026-10-${String(d).padStart(2, '0')}`, 1_000))

function glance(period: SavingsPeriod, w: unknown, asOfMs = NOW) {
  return savingsGlance(period, { answer: savingsAnswer(w), asOfMs }, null, NOW, 'SEK', 'UTC')
}

describe('the savings glance', () => {
  it('says a day once it is over', () => {
    const rows = week()
    rows[6] = row('2026-10-15', -912, 2_105)
    rows[5] = row('2026-10-14', 912, 2_105)
    const g = glance('day', wire(rows, 6_912))
    expect(g.reading.figure).toBe('9.12')
    expect(g.reading.unit).toBe('kr')
    expect(g.reading.word).toBe('Saved yesterday')
    expect(g.reading.kicker).toBeNull()
    expect(g.reading.lines).toEqual([
      'Cost 21.05 kr · with no solar or battery 30.17 kr',
      'Bought for 26.25 kr, sold for 5.20 kr',
    ])
    expect(g.footer).toBe('AS OF 14:32')
    // Yesterday stands in full ink among the week; today has no bar.
    expect(g.chart.focus).toBe(5)
    expect(g.chart.today).toBe(6)
    expect(g.chart.values).toHaveLength(7)
    expect(g.chart.values[6]).toBeNull()
    expect(g.chart.tags[6]).toBe('TODAY')
    expect(g.chart.readings[6]!.figure).toBe('—')
    expect(g.chart.readings[6]!.word).toBe('Today')
    expect(g.chart.readings[6]!.lines).toEqual(["Your box counts the day's saving once the day is over."])
    expect(g.chart.readings[2]!.word).toBe('Saved Sun 11 Oct')
    expect(g.chart.labels.map((l) => l.text)).toEqual(['FRI', 'SAT', 'SUN', 'MON', 'TUE', 'WED', 'TODAY'])

    // A box with only today has nothing to say yet.
    const first = glance('day', wire([row('2026-10-15', 500)], 500))
    expect(first.reading.figure).toBe('—')
    expect(first.reading.word).toBe('Today')
    expect(first.chart.focus).toBeNull()
  })

  it('says a day that cost more in words, never with a minus sign', () => {
    const rows = week()
    rows[5] = row('2026-10-14', -420, 900)
    rows[4] = row('2026-10-13', 300, -150)
    const g = glance('day', wire(rows, 5_580))
    expect(g.reading.figure).toBe('4.20')
    expect(g.reading.word).toBe('Cost more yesterday')
    expect(g.reading.lines[0]).toBe('Cost 9.00 kr · with no solar or battery 4.80 kr')
    // Selling more than buying is earning, in words too.
    expect(g.chart.readings[4]!.lines[0]).toBe('Earned 1.50 kr · with no solar or battery 1.50 kr')
    expect(g.chart.values[5]).toBe(-420)
    expect(g.chart.bottom).toBe('5 kr')
    expect(g.chart.top).toBe('15 kr')
    const all = [g.reading.figure, g.reading.word, ...g.reading.lines, ...g.chart.tags, g.chart.top, g.chart.bottom ?? '']
    for (const text of all) expect(text).not.toMatch(/[-−]/)
  })

  it('dates an older answer with its weekday', () => {
    const yesterday = NOW - 15 * 3_600_000
    const rows = [8, 9, 10, 11, 12, 13, 14].map((d) => row(`2026-10-${String(d).padStart(2, '0')}`, 1_100))
    const g = glance('day', wire(rows, 7_700), yesterday)
    expect(g.footer).toBe('AS OF WED 23:32')
    expect(g.reading.word).toBe('Saved yesterday')
    expect(g.chart.today).toBeNull()
  })

  it('says what a box with no price area needs', () => {
    const g = glance('week', { days: [], tz: ZONE, value_scope: 'site_total' })
    expect(g.reading.figure).toBe('—')
    expect(g.reading.lines).toEqual(['Your box counts savings once it knows your price area.'])
    expect(g.chart.values).toEqual([])
  })

  it('holds its shape before any answer, and says what happens on a failure', () => {
    const g = savingsGlance('week', null, null, NOW, 'SEK')
    expect(g.placeholder).toBe(true)
    expect(g.chart.values).toEqual([])
    const failed = savingsGlance('week', null, "Your box didn't answer. Still trying.", NOW, 'SEK')
    expect(failed.placeholder).toBe(false)
    expect(failed.reading.figure).toBe('—')
    expect(failed.reading.lines).toEqual(["Your box didn't answer. Still trying."])
  })

  it('names a week by its days, across two months when it spans them', () => {
    const rows = week()
    rows[5] = row('2026-10-14', 1_840, 3_370, 0.8)
    const g = glance('week', wire(rows, 7_840))
    expect(g.reading.word).toBe('Saved 9–15 Oct')
    // The day priced for 80 % of its time is partial, and says so.
    const day = glance('day', wire(rows, 7_840))
    expect(day.reading.kicker).toBe('PARTIAL')
    expect(day.reading.lines[1]).toBe('The box had prices for 80 % of the time.')
    expect(day.chart.tags[0]).toBe('FRI 9 OCT  10.00 KR')

    const across = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']
    expect(glance('week', wire(across.map((d) => row(d, 800)), 5_600)).reading.word).toBe('Saved 28 Sep–4 Oct')
    expect(SAVINGS_PERIODS.map((p) => p.label)).toEqual(['Day', 'Week', 'Month'])
  })

  // Since srcfl/ftw#2144 the box compares only time with known home use, so
  // a day can be partial with every price in place. The home box, 25 Nov
  // 2026: the charger reported no power for a third of the day.
  it("says when the box did not know the home's use, and shows the bill it compared", () => {
    const rows = week()
    rows[5] = {
      ...row('2026-10-14', -456, 21_206, 0.615),
      compared_actual_cost_ore: 14_768,
      baseline_cost_ore: 14_312,
      history_coverage_pct: 0.621,
    }
    const day = glance('day', wire(rows, 5_544))
    expect(day.reading.kicker).toBe('PARTIAL')
    expect(day.reading.lines).toEqual([
      'Cost 148\u00a0kr · with no solar or battery 143\u00a0kr',
      "The box knew home use for 62\u00a0% of the time.",
    ])
  })

  it('names missing prices only when they reach 5 % of the time', () => {
    const rows = week()
    rows[5] = { ...row('2026-10-14', 1_000, 3_370, 0.594), history_coverage_pct: 0.607 }
    expect(glance('day', wire(rows, 7_000)).reading.lines[1]).toBe("The box knew home use for 61\u00a0% of the time.")
    rows[5] = { ...row('2026-10-14', 1_000, 3_370, 0.6), history_coverage_pct: 0.9 }
    expect(glance('day', wire(rows, 7_000)).reading.lines[1]).toBe(
      "Home use and prices known 60\u00a0% of the time.",
    )
    rows[5] = { ...row('2026-10-14', 1_000, 3_370, 0.99), history_coverage_pct: 1 }
    expect(glance('day', wire(rows, 7_000)).reading.kicker).toBeNull()
  })

  it('counts no money for a day the box had no price for', () => {
    const rows = week()
    rows[5] = row('2026-10-14', 0, 0, 0, 'no_prices')
    const g = glance('day', wire(rows, 6_000))
    expect(g.reading.figure).toBe('—')
    expect(g.reading.word).toBe('Saved yesterday')
    expect(g.reading.lines).toEqual(['The box had no prices then, so it counts no money.'])
    expect(g.chart.values[5]).toBeNull()
    expect(g.chart.tags[5]).toBe('WED 14 OCT  NO PRICES')
  })

  it('names the first of each week in a month', () => {
    const rows = Array.from({ length: 15 }, (_, i) => row(`2026-10-${String(i + 1).padStart(2, '0')}`, 500))
    const g = glance('month', wire(rows, 7_500))
    expect(g.chart.labels.map((l) => l.text)).toEqual(['1', '8', 'TODAY'])
    expect(g.reading.word).toBe('Saved 1–15 Oct')
  })
})
