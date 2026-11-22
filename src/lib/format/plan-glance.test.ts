import { describe, expect, it } from 'vitest'
import {
  STALE_AFTER_MS, ahead, clause, events, keptMoment, liveMoment, offPlanSentence, reach, waitingMoment,
  type PlanEvent,
} from './plan-glance'
import { ZoneClock } from './zone-clock'
import { ZONE, at, night, withLevels } from './plan-night.fixture'
import type { PlanEntry } from './plan-entry'

/* The iPhone's PlanGlanceTests and the sentence half of PlanStripTests,
 * case for case, on the same Monday night. */

const clock = new ZoneClock(ZONE)
const next = (entry: PlanEntry, t: number) => liveMoment(entry, t).nextText
const NBSP = ' '

describe('events', () => {
  it('are the battery’s runs, the car and the cheap hours, in order', () => {
    const list = events(night(), at(12, 20), at(13, 8))
    expect(list.map((e) => e.kind)).toEqual(['discharge', 'charge', 'car', 'cheap', 'discharge'])
    expect(list[0]!.startMs).toBe(at(12, 20))
    expect(list[0]!.endMs).toBe(at(12, 21, 15))
    expect(list[0]!.peakW).toBe(1_800)
    expect(list[0]!.reason).toBe('expensive_import')
    expect([list[1]!.startMs, list[1]!.endMs]).toEqual([at(12, 22), at(12, 23, 30)])
    expect(list[2]!.targetPct).toBe(80)
    expect([list[3]!.startMs, list[3]!.endMs]).toEqual([at(13, 2), at(13, 4)])
    // The battery resting under the idle line is no event.
    expect(list.some((e) => e.startMs === at(12, 21, 15))).toBe(false)
    // A run under way starts now; one past the window keeps the box's end.
    const later = events(night(), at(12, 22, 30), at(13, 7))
    expect(later[0]!.kind).toBe('charge')
    expect(later[0]!.startMs).toBe(at(12, 22, 30))
    expect(later[later.length - 1]!.endMs).toBe(at(13, 8))
  })

  it('name no cheapest hours on a flat day', () => {
    const flat = night()
    flat.prices = flat.prices.map((p) => ({ ...p, spotMinor: 70, totalMinor: 70 }))
    expect(events(flat, at(12, 20), at(13, 8)).some((e) => e.kind === 'cheap')).toBe(false)
  })

  it('know a car window on the way to its goal from the last one', () => {
    const entry = steps(at(13, 17))
    entry.charges.splice(1, 0, { loadpointId: 'drive', fromMs: at(12, 22), toMs: at(12, 23), energyWh: 11_000, targetPct: 80, goalMs: null })
    const cars = events(entry, at(12, 13, 30), at(13, 8)).filter((e) => e.kind === 'car')
    expect(cars.map((e) => e.chargesAgain)).toEqual([true, false, false])
  })
})

describe('the sentence under the strip', () => {
  it('says the next thing, why, and what follows', () => {
    // Under way: until when and why, then the next move and why.
    expect(next(night(), at(12, 20, 5))).toBe('Battery discharges until 21:15, when power costs up to 160 öre. Then charges 22:00 for 70.0 öre.')
    // To come: when it runs; the next subject is named.
    expect(next(night(), at(12, 21, 30))).toBe(`Battery charges 22:00–23:30 for 70.0 öre. Then the car charges 01:00, to 80${NBSP}%.`)
    expect(next(night(), at(12, 23, 45))).toBe(`Car charges 01:00–04:45, to 80${NBSP}%. Then the battery discharges 06:00, when power costs up to 160 öre.`)
    expect(next(night(), at(13, 2))).toBe(`Car charges until 04:45, to 80${NBSP}%. Then the battery discharges 06:00, when power costs up to 160 öre.`)
    // The last thing in the plan stands alone.
    expect(next(night(), at(13, 7))).toBe('Battery discharges until 08:00, when power costs up to 160 öre.')
  })

  it('has shorter forms that drop its later clauses, never ending in …', () => {
    expect(liveMoment(night(), at(12, 20, 5)).nextShorter).toEqual([
      'Battery discharges until 21:15, when power costs up to 160 öre.',
      'Battery discharges until 21:15.',
    ])
    // A level that is news is the second thing to go.
    const last = liveMoment(withLevels(), at(13, 6, 5))
    expect(last.nextText).toBe(`Battery discharges until 08:00, when power costs up to 160 öre, and leaves 52${NBSP}%.`)
    expect(last.nextShorter).toEqual([
      'Battery discharges until 08:00, when power costs up to 160 öre.',
      'Battery discharges until 08:00.',
    ])
    for (let t = at(12, 20); t < at(13, 8); t += 15 * 60_000) {
      const m = liveMoment(night(), t)
      const forms = [m.nextText, ...m.nextShorter]
      for (let i = 1; i < forms.length; i++) expect(forms[i]!.length).toBeLessThan(forms[i - 1]!.length)
      expect(forms.every((f) => !f.endsWith('…'))).toBe(true)
    }
    // A sentence about no plan has nothing to drop.
    expect(waitingMoment(night(), at(12, 20)).nextShorter).toEqual([])
  })

  it('never says until from an old plan', () => {
    const m = keptMoment(night(), at(12, 18), at(12, 20, 5))
    expect(m.state).toBe('old')
    expect(m.nextText).toBe('Battery discharges 20:05–21:15, when power costs up to 160 öre. Then charges 22:00 for 70.0 öre.')
  })

  it('says what drives each move', () => {
    const said = (kind: PlanEvent['kind'], reason: string, from = at(12, 22), to = at(12, 23), entry = night()) =>
      clause({ kind, startMs: from, endMs: to, reason, peakW: null, targetPct: null, energyWh: null, endLevelPct: null, goalMs: null, chargesAgain: false },
        entry, at(12, 20), clock, true).replaceAll('*', '')
    expect(said('charge', 'solar_surplus')).toBe('Battery charges 22:00–23:00 from spare sun.')
    expect(said('discharge', 'export_paid')).toBe('Battery discharges 22:00–23:00, as selling pays.')
    expect(said('discharge', 'peak_shaving')).toBe('Battery discharges 22:00–23:00 to hold the grid limit.')
    expect(said('charge', 'cheap_import', at(13, 2), at(13, 4))).toBe('Battery charges 02:00–04:00 for 30.0 öre.')
    // No price under it: no reason with a number.
    expect(said('discharge', 'expensive_import', at(14, 2), at(14, 3))).toBe('Battery discharges 02:00–03:00.')
    const paid = night()
    paid.prices = paid.prices.map((p) => ({ ...p, spotMinor: -20, totalMinor: -5 }))
    expect(said('charge', 'cheap_import', at(12, 22), at(12, 23), paid)).toBe('Battery charges 22:00–23:00, when you are paid to use power.')
  })

  it('says the level where it is news: the lowest point ahead, or full', () => {
    const entry = withLevels()
    // 62 % is not the lowest ahead (52 % by 08:00), so Now leaves it out.
    expect(next(entry, at(12, 20, 5))).toBe('Battery discharges until 21:15, when power costs up to 160 öre. Then charges 22:00 for 70.0 öre.')
    expect(next(entry, at(12, 22, 5)).startsWith(`Battery charges until 23:30 for 70.0 öre, and reaches 100${NBSP}%.`)).toBe(true)
    expect(next(entry, at(13, 6, 5))).toBe(`Battery discharges until 08:00, when power costs up to 160 öre, and leaves 52${NBSP}%.`)
  })

  it('says so before the box answers, and without a plan', () => {
    const entry = night()
    expect(waitingMoment(entry, at(12, 20)).nextText).toBe('Reading the plan from your box…')
    expect(waitingMoment(entry, at(12, 20)).placeholder).toBe(true)
    expect(waitingMoment(entry, at(12, 20), "Couldn't get the plan from your box. Still trying.").placeholder).toBe(false)
    entry.battery = []
    entry.charges = []
    expect(next(entry, at(12, 20))).toBe('Nothing planned for 12 hours')
    entry.battery = null
    expect(next(entry, at(12, 20))).toBe('No plan from your box yet')
    entry.boxStale = true
    entry.battery = night().battery
    expect(next(entry, at(12, 20))).toBe("Your box couldn't plan ahead · it runs on safe defaults")
  })
})

/** A car that charges in several windows toward one goal (Erik, 31 Oct
 *  2026): a quarter now and the night later, toward 100 % by Tuesday 17:00. */
function steps(goalMs: number | null): PlanEntry {
  return {
    battery: [],
    charges: [
      { loadpointId: 'garage', fromMs: at(12, 14), toMs: at(12, 14, 15), energyWh: 2_750, targetPct: 100, goalMs },
      { loadpointId: 'garage', fromMs: at(13, 1), toMs: at(13, 5), energyWh: 44_000, targetPct: 100, goalMs },
    ],
    prices: [],
    currency: 'SEK',
    boxStale: false,
    timeZone: ZONE,
  }
}

describe('a car charging toward one goal in steps', () => {
  it('says a window on the way does not reach the goal, and when it is', () => {
    const entry = steps(at(13, 17))
    expect(next(entry, at(12, 13, 30))).toBe(`Car charges 14:00–14:15 and later, toward 100${NBSP}% by Tue 17:00. Then the car charges 01:00, to 100${NBSP}%.`)
    expect(next(entry, at(12, 14, 5)).startsWith(`Car charges until 14:15 and later, toward 100${NBSP}% by Tue 17:00.`)).toBe(true)
    expect(next(entry, at(12, 20))).toBe(`Car charges 01:00–05:00, to 100${NBSP}%.`)
  })

  it('says the goal’s time as the clock reads it', () => {
    expect(next(steps(at(12, 23)), at(12, 13, 30)).startsWith(`Car charges 14:00–14:15 and later, toward 100${NBSP}% by 23:00.`)).toBe(true)
    expect(next(steps(null), at(12, 13, 30)).startsWith(`Car charges 14:00–14:15 and later, toward 100${NBSP}%.`)).toBe(true)
    // A deadline already behind the window is not repeated as one ahead.
    expect(next(steps(at(12, 13)), at(12, 13, 30)).startsWith(`Car charges 14:00–14:15 and later, toward 100${NBSP}%.`)).toBe(true)
  })
})

describe('the moment', () => {
  it('goes old at once from a box out of reach, and after an hour', () => {
    const made = at(12, 20)
    const reached = keptMoment(night(), made, at(12, 20, 5))
    expect(reached.state).toBe('plan')
    expect(reached.grey).toBe(false)
    const away = keptMoment(night(), made, at(12, 20, 5), true)
    expect(away.state).toBe('old')
    expect(away.grey).toBe(true)
    expect(keptMoment(night(), made, made + STALE_AFTER_MS).state).toBe('old')
  })

  it('says a plan the box could not make as such', () => {
    const entry = { ...night(), boxStale: true }
    const m = keptMoment(entry, at(12, 20), at(12, 20, 1))
    expect(m.state).toBe('boxStale')
    expect(m.grey).toBe(true)
  })

  it('reads the household’s clock', () => {
    const entry = { ...night(), timeZone: 'Europe/Helsinki' }
    // 21:15 in Stockholm is 22:15 in Helsinki.
    expect(next(entry, at(12, 20)).startsWith('Battery discharges until 22:15')).toBe(true)
  })

  it('names tomorrow only where the clock alone would mislead', () => {
    expect(ahead(at(13, 21), false, at(12, 14), clock)).toBe('tomorrow 21:00')
    expect(ahead(at(13, 1), false, at(12, 14), clock)).toBe('01:00')
  })

  it('reaches the whole plan, at least twelve hours and never past tomorrow', () => {
    expect(reach(night(), at(12, 20))).toBe(at(13, 12))
    const long = night()
    long.charges.push({ loadpointId: 'garage', fromMs: at(15, 1), toMs: at(15, 3), energyWh: null, targetPct: 80, goalMs: null })
    expect(reach(long, at(12, 20))).toBe(at(14, 0))
    expect(reach({ ...night(), battery: [], charges: [] }, at(12, 20))).toBe(at(13, 8))
  })
})

describe('what the box does when it is not the plan', () => {
  it('stands in for the plan’s sentence, with shorter forms', () => {
    const s = offPlanSentence({ now: 'Discharging 1.2 kW', plan: 'The plan said: charge 2.6 kW', why: 'The sun gives 1.4 kW; the forecast said 3.8 kW.' })
    expect(s?.text).toBe('Discharging 1.2 kW. The plan said: charge 2.6 kW. The sun gives 1.4 kW; the forecast said 3.8 kW.')
    expect(s?.shorter).toEqual(['Discharging 1.2 kW. The plan said: charge 2.6 kW.', 'Discharging 1.2 kW, not as planned.'])
    expect(offPlanSentence(null)).toBeNull()
  })
})
