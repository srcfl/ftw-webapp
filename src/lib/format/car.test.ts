/* The car page's rules, from the iPhone's CarTextTests and CarWireTests:
 * where a level comes from and how old it is, the ready time the box really
 * uses, whether the car makes it, and the plan's charging ahead. */

import { describe, expect, it } from 'vitest'
import { toLoadpoint, type WireLoadpoint } from './ev'
import {
  carLevel,
  carLimit,
  carName,
  carOrigin,
  carSchedule,
  chargerLevel,
  chargerStatus,
  dayAndTime,
  goalDays,
  goalLine,
  goalPct,
  levelFigure,
  levelOrigin,
  nextDeadlineMs,
  planLine,
  readiness,
  readinessText,
  ringOrigin,
  stepped,
  toCar,
  unpluggedLine,
  type Level,
} from './car'

const UTC = 'UTC'
const STOCKHOLM = 'Europe/Stockholm'
/** 2026-10-12 10:00:00 UTC. */
const T = Date.UTC(2026, 9, 12, 10, 0, 0)
const lp = (w: WireLoadpoint) => toLoadpoint({ id: 'a', ...w })
/** Saturday 24 October 2026, noon in Stockholm: summer time ends the next night. */
const SATURDAY_NOON = Date.parse('2026-10-24T12:00:00+02:00')

describe('the level says who said it', () => {
  it('names an assumption, an estimate, a level set here and an unconfirmed one', () => {
    const assumed = chargerLevel(lp({ plugged_in: true, current_soc: 0.2, soc_source: 'assumed' }), T, T)!
    expect(assumed.origin).toBe('assumed')
    expect(assumed.pct).toBe(20)
    expect(levelOrigin(assumed, UTC)).toBe('FTW assumes 20 %.')
    expect(ringOrigin(assumed, T, UTC)).toBe('assumed at plug-in')

    const estimated = lp({ plugged_in: true, current_soc: 0.46, soc_source: 'inferred' })
    expect(chargerLevel(estimated, T, T)?.origin).toBe('estimated')

    // Set from this phone: said as such, and once the box has added what
    // charged since, both numbers are honest.
    const set = { pct: 40, atMs: T - 600_000 }
    const you = chargerLevel(estimated, T, T, set)!
    expect(you.origin).toBe('you')
    expect(you.pct).toBe(46)
    expect(levelOrigin(you, UTC)).toBe('Set to 40 % at 09:50, plus what has charged since.')
    expect(levelFigure(you)).toBe('≈ 46 %')
    const same = chargerLevel(lp({ plugged_in: true, current_soc: 0.4, soc_source: 'inferred' }), T, T, set)!
    expect(levelOrigin(same, UTC)).toBe('You set 40 % at 09:50')
    expect(levelFigure(same)).toBe('40 %')

    expect(chargerLevel(lp({ plugged_in: true, current_soc: 0.8, soc_source: 'completed' }), T, T)?.origin).toBe('unconfirmed')
    // No car on the cable: no level, and none offered.
    expect(chargerLevel(lp({ plugged_in: false, current_soc: 0.6 }), T, T)).toBeNull()
  })

  it('dates a car’s level older than five minutes', () => {
    const fresh = lp({ plugged_in: true, current_soc: 0.6, soc_source: 'vehicle', vehicle_driver: 'vag', vehicle_soc: 0.64, vehicle_soc_age_s: 300 })
    const f = chargerLevel(fresh, T, T)!
    expect(f.origin).toBe('car')
    expect(f.pct).toBe(64)
    expect(levelOrigin(f, UTC)).toBe('From the car')
    expect(ringOrigin(f, T, UTC)).toBe('from the car · 5 min ago')

    const old = lp({ plugged_in: true, current_soc: 0.6, soc_source: 'inferred', vehicle_driver: 'vag', vehicle_soc: 0.64, vehicle_soc_age_s: 301 })
    const o = chargerLevel(old, T, T)!
    expect(o.origin).toBe('carEarlier')
    expect(o.atMs).toBe(T - 301_000)
    expect(levelOrigin(o, UTC)).toBe('From the car, last reported 09:54')
    expect(ringOrigin(o, T, UTC)).toBe('reported 09:54')

    // The same answer ages on screen: two minutes later it is dated.
    expect(chargerLevel(fresh, T, T + 120_000)?.origin).toBe('carEarlier')
    // The box's own stale flag dates it whatever the age.
    expect(chargerLevel(lp({ plugged_in: true, soc_source: 'inferred', vehicle_driver: 'vag', vehicle_soc: 0.5, vehicle_soc_age_s: 10, vehicle_stale: true }), T, T)?.origin).toBe('carEarlier')
    // A box without vehicle_soc still dates a vehicle level by its age.
    expect(chargerLevel(lp({ plugged_in: true, current_soc: 0.6, soc_source: 'vehicle', vehicle_soc_age_s: 900 }), T, T)?.origin).toBe('carEarlier')
    // A level set here after the car's last report wins; one before it does not.
    expect(chargerLevel(old, T, T, { pct: 70, atMs: T - 60_000 })?.origin).toBe('you')
    expect(chargerLevel(old, T, T, { pct: 70, atMs: T - 900_000 })?.origin).toBe('carEarlier')
  })

  it('moves by five with plus and minus', () => {
    expect(stepped(41, true)).toBe(45)
    expect(stepped(41, false)).toBe(40)
    expect(stepped(40, true)).toBe(45)
    expect(stepped(40, false)).toBe(35)
    expect(stepped(100, true)).toBe(100)
    expect(stepped(0, false)).toBe(0)
  })
})

describe('a car the box keeps', () => {
  const at = T - 2 * 3_600_000
  const wire = {
    id: 'c1',
    name: '',
    make: 'Tesla',
    capacity_wh: 75_000,
    soc_permille: 220,
    soc_source: 'vehicle',
    soc_age_s: (T - at) / 1000,
    energy_since_wh: 6_000,
    soc_estimate: true,
    charge_limit_permille: 700,
    goal: { target_permille: 800, ready_by_min: 420, days: 31, finish_at_limit: false },
    surplus_only: true,
  }

  it('reads GET /api/cars in the box’s snake_case and says what flowed since the reading', () => {
    const car = toCar(wire)!
    expect(carName(car)).toBe('Tesla')
    expect(car.surplusOnly).toBe(true)
    const level = carLevel(car, T, T)!
    expect(levelFigure(level)).toBe('≈ 22 %')
    expect(carOrigin(car, level, T, STOCKHOLM)).toBe('from the car 10:00 + 6.0 kWh')

    const assumed = { ...car, socSource: 'assumed', socAgeS: null }
    const a = carLevel(assumed, T, T)!
    expect(a.origin).toBe('assumed')
    expect(carOrigin(assumed, a, T, STOCKHOLM)).toBe('assumed at plug-in')

    const manual = { ...car, socSource: 'manual', socEstimate: false, socAgeS: 20 * 60, energySinceWh: 0 }
    const m = carLevel(manual, T, T)!
    expect(m.origin).toBe('you')
    expect(carOrigin(manual, m, T, STOCKHOLM)).toBe('set by hand · 20 min ago')

    expect(carLevel({ ...car, socPermille: null }, T, T)).toBeNull()
    expect(toCar({ name: 'no id' })).toBeNull()
  })

  it('holds the goal as a schedule on the household clock, and says a limit under it', () => {
    const car = toCar(wire)!
    const s = carSchedule(car.goal!)
    expect(goalLine(s)).toBe('80 % by 07:00 on weekdays')
    expect(goalPct(s)).toBe(80)
    expect(carLimit(car, goalPct(s))).toBe('The car stops at 70 %, under its goal.')
    expect(carLimit(car, 60)).toBeNull()
    // Every day and once, as a goal's days say them.
    expect(goalLine(carSchedule({ ...car.goal!, days: 127 }))).toBe('80 % by 07:00 every day')
    expect(goalLine(carSchedule({ ...car.goal!, days: 0 }))).toBe('80 % by 07:00 once')
    const limit = carSchedule({ ...car.goal!, finishAtLimit: true })
    expect(goalLine(limit)).toBe("Charge to the car's limit by 07:00 on weekdays")
    expect(goalPct(limit)).toBeNull()
    expect(goalDays(false, 31)).toBe(0)
    expect(goalDays(true, 0x7f)).toBe(0x7f)
    expect(goalDays(true, 31)).toBe(31)
  })

  it('says when a car away from home is ready', () => {
    const s = carSchedule({ targetPermille: 800, readyByMin: 420, days: 0x7f, finishAtLimit: false })
    expect(unpluggedLine(s, 40, SATURDAY_NOON, STOCKHOLM)).toBe('Plug it in, and it is charged by tomorrow 07:00.')
    expect(unpluggedLine(s, 85, SATURDAY_NOON, STOCKHOLM)).toBe('It has reached its goal.')
    expect(unpluggedLine(null, 40, SATURDAY_NOON, STOCKHOLM)).toBeNull()
  })
})

describe('the ready time the box uses', () => {
  const before = lp({ plugged_in: true, schedule: { soc: 0.8, time_of_day_min_utc: 300, recurring: true, days: 31 } }).schedule!

  it('reads a UTC minute on the household clock and finds the next allowed day across 25 October', () => {
    // From Saturday noon the next weekday 07:00 is Monday, in winter time.
    expect(nextDeadlineMs(before, SATURDAY_NOON, STOCKHOLM)).toBe(Date.parse('2026-10-26T06:00:00Z'))
    const daily = { ...before, days: 0 }
    expect(nextDeadlineMs(daily, SATURDAY_NOON, STOCKHOLM)).toBe(Date.parse('2026-10-25T06:00:00Z'))
    // A box that sends the household clock is read as it says.
    const clocked = lp({ plugged_in: true, schedule: { soc: 0.8, time_of_day_min_utc: 300, time_of_day_min: 420, recurring: true, days: 31 } }).schedule!
    expect(goalLine(clocked)).toBe('80 % by 07:00 on weekdays')
  })

  it('says a day and a time the way a person does', () => {
    const now = SATURDAY_NOON
    expect(dayAndTime(now + 3_600_000, now, STOCKHOLM)).toBe('today 13:00')
    expect(dayAndTime(Date.parse('2026-10-25T06:00:00Z'), now, STOCKHOLM)).toBe('tomorrow 07:00')
    expect(dayAndTime(Date.parse('2026-10-27T06:00:00Z'), now, STOCKHOLM)).toBe('Tue 07:00')
    expect(dayAndTime(Date.parse('2026-11-12T06:00:00Z'), now, STOCKHOLM)).toBe('12 Nov 07:00')
  })
})

describe('whether the car will be ready', () => {
  const wire: WireLoadpoint = {
    plugged_in: true,
    current_soc: 0.35,
    soc_source: 'inferred',
    vehicle_capacity_wh: 64_000,
    target_time: '2026-10-25T06:00:00Z',
    schedule: { soc: 0.8, time_of_day_min_utc: 360, recurring: true, days: 0 },
  }
  const now = SATURDAY_NOON
  const by = Date.parse('2026-10-25T06:00:00Z')

  it('comes from the plan’s own shortfall', () => {
    const car = lp(wire)
    const level = chargerLevel(car, now, now)
    expect(readiness(car, car.schedule, level, 0, now, STOCKHOLM)).toEqual({ kind: 'onTrack', targetPct: 80, byMs: by })
    const short = readiness(car, car.schedule, level, 18_200, now, STOCKHOLM)!
    expect(short).toEqual({ kind: 'short', reachPct: 51, targetPct: 80, byMs: by })
    expect(readinessText(short, level, now, STOCKHOLM)).toBe('Will not make it: about 51 % by tomorrow 07:00, not 80 %.')
    expect(readinessText({ kind: 'onTrack', targetPct: 80, byMs: now + 3_600_000 }, level, now, STOCKHOLM)).toBe('On track: 80 % by today 13:00.')

    // From a guess, it says so.
    const guessed: Level = { pct: 20, origin: 'assumed', atMs: null, setPct: null }
    expect(readinessText({ kind: 'onTrack', targetPct: 80, byMs: now + 3_600_000 }, guessed, now, STOCKHOLM)).toMatch(/Counted from FTW's guess of 20 %\.$/)
  })

  it('claims nothing without the box’s word', () => {
    const car = lp(wire)
    const level = chargerLevel(car, now, now)
    expect(readiness(car, car.schedule, level, null, now, STOCKHOLM)).toBeNull()
    const pending = lp({ ...wire, plan_pending: true })
    expect(readiness(pending, pending.schedule, level, 0, now, STOCKHOLM)).toBeNull()
    const holding = lp({ ...wire, manual_active: true })
    expect(readiness(holding, holding.schedule, level, 0, now, STOCKHOLM)).toBeNull()
    const done = lp({ ...wire, goal_complete: true })
    expect(readiness(done, done.schedule, level, null, now, STOCKHOLM)).toEqual({ kind: 'reached' })
  })
})

describe('what the charger does and the plan ahead', () => {
  it('says the charger in a few words, power first', () => {
    expect(chargerStatus(lp({ plugged_in: false }), [], UTC)).toBe('Not plugged in')
    expect(chargerStatus(lp({ plugged_in: true, current_power_w: 7200 }), [], UTC)).toBe('Charging at 7.2 kW')
    expect(chargerStatus(lp({ plugged_in: true }), [{ fromMs: Date.parse('2026-10-12T01:00:00Z'), toMs: Date.parse('2026-10-12T03:00:00Z'), peakW: 7000 }], UTC)).toBe('Plugged in · charges at 01:00')
    expect(chargerStatus(lp({ plugged_in: true }), [], UTC)).toBe('Plugged in, not charging now')
    expect(chargerStatus(lp({ plugged_in: true, manual_active: true, manual_charge_w: 0 }), [], UTC)).toBe('Paused by you')
    expect(chargerStatus(lp({ plugged_in: true, manual_active: true, manual_charge_w: 11000, manual: { state: 'not_drawing' } }), [], UTC))
      .toBe("The car is not taking power. Check the car's charge limit.")
    // Load balancing that holds the start says so, in the words of #131.
    expect(chargerStatus(lp({ plugged_in: true, manual_active: true, manual_charge_w: 11000, manual: { state: 'accepted', commanded_a: 16, load_balancer_a: 4 } }), [], UTC))
      .toMatch(/load balancing allows 4 A/)
  })

  it('tells when the car charges in the next twelve hours, and how much', () => {
    const now = T
    expect(planLine([], now, UTC)).toBe('No charging planned in the next 12 hours.')
    const windows = [
      { fromMs: now + 3_600_000, toMs: now + 5_400_000, peakW: null, energyWh: 10_000 },
      { fromMs: now + 7_200_000, toMs: now + 9_000_000, peakW: 7_000 },
      { fromMs: now + 20 * 3_600_000, toMs: now + 21 * 3_600_000, peakW: 7_000 },
    ]
    expect(planLine(windows, now, UTC)).toBe('Charges 11:00–12:30, 14\u00a0kWh in all.')
  })
})
