/* The iPhone's `PlanGlanceTests.night()`, for the plan's tests here.
 *
 * Stockholm's clock; 12 October 2026 is a Monday, two hours ahead of UTC.
 * From Monday 20:00 the battery discharges until 21:15, charges 22:00 to
 * 23:30 and discharges 06:00 to 08:00; the car charges 01:00 to 04:45 toward
 * 80 %; power costs 30 öre 02–04, 160 öre 17–21 and 06–09, 70 öre otherwise.
 */

import type { PlanEntry, EntrySlot } from './plan-entry'

export const QUARTER = 900_000
export const HOUR = 3_600_000
export const ZONE = 'Europe/Stockholm'

/** Stockholm's wall time on a day of October 2026. */
export function at(day: number, hour: number, minute = 0): number {
  return Date.UTC(2026, 9, day, hour - 2, minute)
}

export function night(): PlanEntry {
  const start = at(12, 20)
  const battery: EntrySlot[] = Array.from({ length: 64 }, (_, i) => {
    const w = i < 5 ? -1_800 : i >= 8 && i < 14 ? 3_000 : i >= 40 && i < 48 ? -1_500 : 40
    return {
      startMs: start + i * QUARTER,
      durationMs: QUARTER,
      batteryW: w,
      reason: w > 0 ? 'cheap_import' : w < -100 ? 'expensive_import' : 'idle',
      levelPct: null,
      gridW: null,
    }
  })
  const prices = Array.from({ length: 16 }, (_, i) => {
    const t = start + i * HOUR
    const h = (20 + i) % 24
    const p = h === 2 || h === 3 ? 30 : (h >= 6 && h < 9) || (h < 21 && h >= 17) ? 160 : 70
    return { startMs: t, durationMs: HOUR, spotMinor: p, totalMinor: p }
  })
  return {
    battery,
    charges: [{ loadpointId: 'garage', fromMs: at(13, 1), toMs: at(13, 4, 45), energyWh: 42_000, targetPct: 80, goalMs: null }],
    prices,
    currency: 'SEK',
    boxStale: false,
    timeZone: ZONE,
  }
}

/** `night()` with levels: 80 % falling to 62 % by 21:15, rising to 100 % by
 *  23:30, waiting, then falling to 52 % by 08:00. */
export function withLevels(): PlanEntry {
  const entry = night()
  let level = 80
  entry.battery = entry.battery!.map((s) => {
    level = s.batteryW > 100 ? Math.min(100, level + 7) : s.batteryW < -100 ? Math.max(20, level - (s.startMs >= at(13, 6) ? 6 : 3.6)) : level
    return { ...s, levelPct: level }
  })
  return entry
}
