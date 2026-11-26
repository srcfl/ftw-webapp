/* The iPhone's PlanGlanceTests (the night in one line), PlanStripTests (what
 * a new plan moved) and PlanSavingTests, on wave one's `night()`. */

import { describe, expect, it } from 'vitest'
import { movedLine, range, savedMinor, savingFromMpc, savingLine, styleLine, summaryLine } from './plan-lines'
import { at, night, QUARTER, ZONE } from './plan-night.fixture'
import type { PlanEntry } from './plan-entry'
import { ZoneClock } from './zone-clock'

const H12 = 12 * 3_600_000
const summary = (entry: PlanEntry, t: number) => summaryLine(entry, t, t + H12, true)

describe('the lanes in one line', () => {
  it('says the car and the battery in order, then the cheap hours', () => {
    expect(summary(night(), at(12, 20))).toBe('now–21:15 battery discharges · 01:00–04:45 car charges to 80 % · cheapest 02–04')
    // Half a minute before it starts is now: a screen marks the minute.
    expect(summary(night(), at(12, 20) - 30_000).startsWith('now–21:15')).toBe(true)
    expect(summary(night(), at(12, 23, 45)).startsWith('01:00–04:45 car charges to 80 % · 06–08 battery discharges')).toBe(true)
    // An old plan does not say "now".
    expect(summaryLine(night(), at(12, 20, 5), at(13, 8), false)).not.toMatch(/now/)
  })

  it('names tomorrow only where the clock would mislead', () => {
    const clock = new ZoneClock(ZONE)
    const charge = { startMs: at(13, 21), endMs: at(13, 23) }
    expect(range(charge, at(12, 14), clock, true)).toBe('tomorrow 21–23')
    expect(range(charge, at(12, 22), clock, true)).toBe('21–23')
  })

  it('says two runs of the same kind once', () => {
    const start = at(12, 20)
    const battery = Array.from({ length: 8 }, (_, i) => ({
      startMs: start + i * QUARTER, durationMs: QUARTER, batteryW: i < 3 || i === 4 || i === 5 ? -480 : 0,
      reason: 'expensive_import', levelPct: null, gridW: null,
    }))
    const entry: PlanEntry = { battery, charges: [], prices: [], currency: 'SEK', boxStale: false, timeZone: ZONE }
    expect(summary(entry, start)).toBe('now–20:45 and 21:00–21:30 battery discharges')
    expect(summary(night(), at(12, 21, 30)).startsWith('22:00–23:30 battery charges · 01:00–04:45 car charges')).toBe(true)
  })

  it('says a window on the way toward its goal', () => {
    const entry: PlanEntry = {
      battery: [], prices: [], currency: 'SEK', boxStale: false, timeZone: ZONE,
      charges: [
        { loadpointId: 'garage', fromMs: at(12, 14), toMs: at(12, 14, 15), energyWh: 2_750, targetPct: 100, goalMs: at(13, 17) },
        { loadpointId: 'garage', fromMs: at(13, 1), toMs: at(13, 5), energyWh: 44_000, targetPct: 100, goalMs: at(13, 17) },
      ],
    }
    expect(summary(entry, at(12, 13, 30))).toBe('14:00–14:15 car charges toward 100 %')
  })

  it('says when there is no plan, or nothing in it', () => {
    expect(summary({ ...night(), battery: null, charges: [] }, at(12, 20))).toBe('No plan from your box yet')
    const resting = { ...night(), charges: [], prices: [], battery: night().battery!.map((s) => ({ ...s, batteryW: 0 })) }
    expect(summary(resting, at(12, 20))).toBe('Nothing planned for 12 hours')
  })
})

describe('what a new plan moved', () => {
  /** `night()` with the charging moved from 22:00 to 02:00. */
  function movedCharge(): PlanEntry {
    const entry = night()
    entry.battery = entry.battery!.map((s) => ({
      ...s,
      batteryW: s.startMs >= at(12, 22) && s.startMs < at(12, 23, 30) ? 40 : s.startMs >= at(13, 2) && s.startMs < at(13, 3, 30) ? 3_000 : s.batteryW,
    }))
    return entry
  }

  function discharging(from: number, to: number): PlanEntry {
    const entry = night()
    entry.battery = entry.battery!.map((s) => (s.startMs >= from && s.startMs < to ? { ...s, batteryW: -1_500 } : s))
    return entry
  }

  it('says what moved, what is new and what is gone', () => {
    const old = night()
    expect(movedLine(old, movedCharge(), at(12, 20, 5))).toBe('New plan 20:05: charges 02:00 instead of 22:00.')
    expect(movedLine(old, old, at(12, 20, 5))).toBeNull()
    const none = { ...old, charges: [] }
    expect(movedLine(none, old, at(12, 20, 5))).toBe('New plan 20:05: car charges 01:00.')
    expect(movedLine(old, none, at(12, 20, 5))).toBe('New plan 20:05: no longer car charges 01:00.')
  })

  it('says a later run that moved, past the one under way', () => {
    const old = night()
    const earlier = discharging(at(13, 5, 30), at(13, 6))
    expect(movedLine(old, earlier, at(12, 20, 5))).toBe('New plan 20:05: discharges 05:30 instead of 06:00.')
    expect(movedLine(earlier, old, at(12, 20, 5))).toBe('New plan 20:05: discharges 06:00 instead of 05:30.')
    const added = discharging(at(13, 3), at(13, 3, 30))
    expect(movedLine(old, added, at(12, 20, 5))).toBe('New plan 20:05: discharges 03:00.')
    expect(movedLine(added, old, at(12, 20, 5))).toBe('New plan 20:05: no longer discharges 03:00.')
  })

  it('says a run that ends at another time, inside the twelve hours', () => {
    const old = night()
    const longer = discharging(at(12, 21, 15), at(12, 21, 45))
    expect(movedLine(old, longer, at(12, 20, 5))).toBe('New plan 20:05: discharges until 21:45 instead of 21:15.')
    expect(movedLine(longer, old, at(12, 20, 5))).toBe('New plan 20:05: discharges until 21:15 instead of 21:45.')
    const late = discharging(at(13, 8), at(13, 8, 15))
    const later = discharging(at(13, 8), at(13, 8, 30))
    expect(movedLine(late, later, at(12, 20, 5))).toBeNull()
  })
})

describe('what the plan saves', () => {
  const zone = ZONE
  it("says the home box's 28 kronor, to Thursday 24:00", () => {
    const s = { costMinor: 4_350.49, noBatteryMinor: 7_168.53, startLevel: 1, endLevel: 1, endMs: at(16, 0) }
    expect(Math.round(savedMinor(s)! / 100)).toBe(28)
    expect(savingLine(s, 'SEK', at(14, 16), zone)).toBe('ABOUT 28 KR LESS THAN NO BATTERY · TO THU 24:00')
    // Within the day, no day is named.
    expect(savingLine({ ...s, endMs: at(14, 22) }, 'EUR', at(14, 16), zone)).toBe('ABOUT 28 € LESS THAN NO BATTERY · TO 22:00')
  })

  it('says nothing for a plan that ends emptier', () => {
    expect(savedMinor({ costMinor: 1_954, noBatteryMinor: 7_168, startLevel: 1, endLevel: 0.32, endMs: at(16, 0) })).toBeNull()
    expect(savedMinor({ costMinor: 4_350, noBatteryMinor: 7_168, startLevel: 0.5, endLevel: 0.55, endMs: at(16, 0) })).not.toBeNull()
    expect(savedMinor({ costMinor: 4_350, noBatteryMinor: 7_168, startLevel: 0.5, endLevel: 0.56, endMs: at(16, 0) })).toBeNull()
  })

  it('says nothing with no saving to speak of', () => {
    expect(savedMinor({ costMinor: 7_100, noBatteryMinor: 7_168, startLevel: 1, endLevel: 1, endMs: at(16, 0) })).toBeNull()
    expect(savedMinor({ costMinor: 8_000, noBatteryMinor: 7_168, startLevel: 1, endLevel: 1, endMs: at(16, 0) })).toBeNull()
    expect(savedMinor({ costMinor: Number.NaN, noBatteryMinor: 7_168, startLevel: 1, endLevel: 1, endMs: at(16, 0) })).toBeNull()
  })

  it("reads the planner's own reckoning", () => {
    const wire = { plan: { total_cost_ore: 4_350, initial_soc: 0.9, baselines: { no_battery_ore: 7_168 }, actions: [{ slot_start_ms: at(15, 23, 45), slot_len_min: 15, soc: 0.92 }] } }
    expect(savingFromMpc(wire)).toEqual({ costMinor: 4_350, noBatteryMinor: 7_168, startLevel: 0.9, endLevel: 0.92, endMs: at(16, 0) })
    expect(savingFromMpc({ plan: { actions: [] } })).toBeNull()
  })
})

describe('the style line', () => {
  it('names a style other than balanced', () => {
    expect(styleLine({ key: 'careful', name: 'Careful' })).toBe('CAREFUL WITH THE FORECAST')
    expect(styleLine({ key: 'balanced', name: 'Balanced' })).toBeNull()
    expect(styleLine(null)).toBeNull()
  })
})
