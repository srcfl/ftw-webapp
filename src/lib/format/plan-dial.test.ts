/* The iPhone's PlanDialTests: the twelve hours from now, a finger round the
 * ring that winds the face on, the sun from the box's forecast and the
 * words a finger reads. The plan and prices are the iPhone's WatchTests':
 * from Wednesday 14 October 12:00 the battery discharges 17–19 and charges
 * 22:00–23:30, the car charges 01:00–04:45 toward 80 %, and power costs
 * 30 öre 02–04, 160 öre 17–21 and 70 öre otherwise. */

import { describe, expect, it } from 'vitest'
import { PlanDial } from './plan-dial'
import { at, QUARTER, ZONE } from './plan-night.fixture'
import type { Daylight, EntryCharge, EntrySlot, PlanEntry } from './plan-entry'
import { ZoneClock } from './zone-clock'

const clock = new ZoneClock(ZONE)
const hourOf = (t: number) => clock.wall(t).hour
const minuteOf = (t: number) => clock.wall(t).minute

function prices(days = 2): PlanEntry['prices'] {
  const start = at(14, 0)
  return Array.from({ length: 96 * days }, (_, i) => {
    const t = start + i * QUARTER
    const h = hourOf(t)
    const p = h === 2 || h === 3 ? 30 : h >= 17 && h < 21 ? 160 : 70
    return { startMs: t, durationMs: QUARTER, spotMinor: p - 20, totalMinor: p }
  })
}

function plan(days = 2): PlanEntry {
  const start = at(14, 12)
  const battery: EntrySlot[] = Array.from({ length: 96 }, (_, i) => {
    const t = start + i * QUARTER
    const h = hourOf(t), m = minuteOf(t)
    const w = h === 22 || (h === 23 && m < 30) ? 3_000 : h >= 17 && h < 19 ? -2_000 : 40
    return { startMs: t, durationMs: QUARTER, batteryW: w, reason: 'test', levelPct: null, gridW: null }
  })
  const charges: EntryCharge[] = [{ loadpointId: 'lp1', fromMs: at(15, 1), toMs: at(15, 4, 45), energyWh: 20_000, targetPct: 80, goalMs: null }]
  return { battery, charges, prices: prices(days), currency: 'SEK', boxStale: false, timeZone: ZONE }
}

function dial(t = at(14, 12, 7), daylight: Daylight | null = null, untilMs?: number): PlanDial {
  return PlanDial.build({ ...plan(), daylight }, t, untilMs)
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9 || Math.abs(Math.abs(a - b) - 2 * Math.PI) < 1e-9

/** Where a finger at quarter `i`'s middle sits, `r` from the centre. */
function finger(d: PlanDial, i: number, r = 120): [number, number] {
  const a = d.angleOfQuarter(i)
  return [r * Math.sin(a), -r * Math.cos(a)]
}

const idx = (d: PlanDial, ms: number) => d.index(ms)!

describe('the plan dial', () => {
  it("names tomorrow's sun on the rim, between two hours", () => {
    const steps = [14, 15].flatMap((d) => Array.from({ length: 10 }, (_, k) => ({ fromMs: at(d, 7 + k), toMs: at(d, 8 + k), w: 3_000 })))
    const day: Daylight = {
      covered: { fromMs: at(14, 0), toMs: at(16, 0) },
      sun: [{ fromMs: at(14, 7), toMs: at(14, 17) }, { fromMs: at(15, 7), toMs: at(15, 17) }],
      power: steps,
    }
    // 23:20: the face ends at 11:15 tomorrow, so the run's middle is 09:07.
    const night = dial(at(14, 23, 20), day)
    expect(near(night.sunTomorrowAngle!, night.angle(at(15, 9, 30)))).toBe(true)
    // By day the sun on the face is today's; past midnight today's again.
    expect(dial(at(14, 12), day).sunTomorrowAngle).toBeNull()
    expect(dial(at(15, 1), day).sunTomorrowAngle).toBeNull()
    // A run at the very end of the turn: the word stays clear of the hand.
    const late = dial(at(14, 19, 30), day)
    expect(near(late.sunTomorrowAngle!, late.angle(at(15, 6, 30)))).toBe(true)
    // No forecast of the sun's power, no area and no word.
    expect(dial(at(14, 23, 20), { ...day, power: [] }).sunTomorrowAngle).toBeNull()
  })

  it('opens on the next twelve hours, its seam at now', () => {
    const d = dial()
    expect(near(d.seam, d.angle(at(14, 12)))).toBe(true)
    expect(d.offset).toBe(0)
    expect(d.window).toEqual({ from: 0, to: 48 })
    expect(d.times[0]).toBe('12:07')
    // The hand at now sits just past the seam, inside the first quarter.
    expect(d.handAngle(null)).toBeGreaterThan(d.seam)
    expect(d.handAngle(null) - d.seam).toBeLessThan((2 * Math.PI) / 48)
  })

  it('puts the hours where a clock has them, none on the hand or the seam', () => {
    const d = dial()
    expect(near(d.angle(at(14, 18)), Math.PI)).toBe(true)
    expect(near(d.angle(at(14, 15)), Math.PI / 2)).toBe(true)
    expect(near(d.angle(at(14, 21)), 1.5 * Math.PI)).toBe(true)
    expect(near(d.angle(at(15, 0)), 0)).toBe(true)
    expect(d.hours.map((h) => h.label)).toEqual(['13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23'])
    expect(near(d.hours.find((h) => h.label === '18')!.angle, Math.PI)).toBe(true)
    // At 20:07, 06 sits at the foot, the next morning's.
    expect(dial(at(14, 20, 7)).hours.some((h) => h.label === '06' && near(h.angle, Math.PI))).toBe(true)
    const evening = dial(at(14, 17, 34))
    expect(evening.hours[0]!.label).toBe('18')
    expect(evening.hours[evening.hours.length - 1]!.label).toBe('05')
    expect(evening.hours).toHaveLength(12)
  })

  it('turns the face on past the twelve hours, whole at once, and back across the seam', () => {
    const d = dial(at(14, 17, 34), null, at(16, 0))
    expect(d.quarters).toHaveLength(26 + 96)
    expect(d.maxOffset).toBe(96)
    const [sx, sy] = finger(d, 0)
    expect(d.indexAt(sx, sy, 47)).toBe(48)
    expect([d.offsetKeeping(47), d.offsetKeeping(48), d.offsetKeeping(95)]).toEqual([0, 48, 48])
    const next = d.wound(48)
    expect(next.window).toEqual({ from: 48, to: 96 })
    expect(near(next.seam, d.seam)).toBe(true)
    const [ox, oy] = finger(next, 49)
    expect(next.indexAt(ox, oy, 48)).toBe(49)
    expect(next.times[49]).toBe('05:45')
    expect(next.day(49)).toBe('TOMORROW')
    expect(next.hours[0]!.label).toBe('06')
    expect(next.hours[next.hours.length - 1]!.label).toBe('17')
    const [bx, by] = finger(next, 95)
    expect(next.indexAt(bx, by, 48)).toBe(47)
    expect(d.wound(96).window).toEqual({ from: 96, to: 122 })
    expect(d.offsetKeeping(500)).toBe(96)
    expect(d.wound(500).offset).toBe(96)
    const [ex, ey] = finger(d, 47)
    expect(d.indexAt(ex, ey, 0)).toBe(0)
  })

  it("draws a tick as long as the battery's power, and none while it waits", () => {
    const d = dial()
    expect(d.fullW).toBe(3_000)
    expect(d.reach(idx(d, at(14, 22)))).toBe(1)
    expect(d.reach(idx(d, at(14, 18)))).toBeCloseTo(2 / 3, 9)
    expect(d.reach(idx(d, at(14, 13)))).toBeNull()
    expect(PlanDial.build({ ...plan(), battery: null }, at(14, 12)).reach(3)).toBeNull()
  })

  it('finds the quarter under a finger', () => {
    const d = dial()
    for (const i of [0, 1, 17, 24, 40, 47]) {
      const [x, y] = finger(d, i)
      expect(d.indexAt(x, y, null)).toBe(i)
      expect(d.indexAt(x, y, Math.max(0, i - 1))).toBe(i)
    }
  })

  it('stops a finger at the seam with no more plan to wind into', () => {
    const d = dial()
    const [sx, sy] = finger(d, 0), [ex, ey] = finger(d, 47)
    expect(d.indexAt(sx, sy, 47)).toBe(47)
    expect(d.indexAt(sx, sy, 42)).toBe(47)
    expect(d.indexAt(ex, ey, 0)).toBe(0)
    expect(d.indexAt(ex, ey, 3)).toBe(0)
    const [hx, hy] = finger(d, 23)
    expect(d.indexAt(hx, hy, 1)).toBe(23)
  })

  it("takes the sun from the box's forecast inside the turn, never astronomy", () => {
    const day: Daylight = {
      covered: { fromMs: at(14, 0), toMs: at(16, 0) },
      sun: [{ fromMs: at(14, 7, 30), toMs: at(14, 17, 30) }, { fromMs: at(15, 7, 45), toMs: at(15, 17, 15) }],
      power: [],
    }
    const quarter = (2 * Math.PI) / 48
    const d = dial(at(14, 12, 7), day)
    expect(d.sun).toEqual([{ fromMs: at(14, 12, 7), toMs: at(14, 17, 30) }])
    expect(d.sunAlong).toHaveLength(1)
    expect(d.sunAlong[0]![0]).toBeCloseTo((7 / 15) * quarter, 9)
    expect(d.sunAlong[0]![1]).toBeCloseTo(22 * quarter, 9)
    const night = dial(at(15, 2, 7), day)
    expect(night.sunAlong[0]![0]).toBeCloseTo(23 * quarter, 9)
    expect(night.sunAlong[0]![1]).toBeCloseTo(2 * Math.PI, 9)
    expect(dial(at(14, 18, 7), day).sunAlong).toEqual([])
    const morning = dial(at(14, 18, 7), day, at(16, 0)).wound(48)
    expect(morning.sunAlong).toHaveLength(1)
    expect(morning.sunAlong[0]![0]).toBeCloseTo(7 * quarter, 9)
    expect(morning.sunAlong[0]![1]).toBeCloseTo(45 * quarter, 9)
    const polar = dial(at(14, 18, 7), { covered: day.covered, sun: [{ fromMs: at(14, 0), toMs: at(16, 0) }], power: [] }).sunAlong
    expect(polar).toHaveLength(1)
    expect(polar[0]![0]).toBeCloseTo((7 / 15) * quarter, 9)
    expect(polar[0]![1]).toBeCloseTo(2 * Math.PI, 9)
    expect(dial().sun).toEqual([])
    // A forecast that has run out draws none either.
    expect(dial(at(14, 12, 7), { covered: { fromMs: at(12, 0), toMs: at(13, 0) }, sun: [{ fromMs: at(12, 7), toMs: at(12, 17) }], power: [] }).sun).toEqual([])
  })

  it("makes the sun an area as deep as the forecast's watts", () => {
    const steps = Array.from({ length: 96 }, (_, i) => at(14, 0) + i * QUARTER)
      .filter((t) => hourOf(t) >= 8 && hourOf(t) < 16)
      .map((t) => ({ fromMs: t, toMs: t + QUARTER, w: hourOf(t) < 10 ? 1_000 : 4_000 }))
    const day: Daylight = { covered: { fromMs: at(14, 0), toMs: at(15, 0) }, sun: [{ fromMs: at(14, 8), toMs: at(14, 16) }], power: steps }
    const morning = dial(at(14, 7, 10), day)
    expect(morning.sunFullW).toBe(4_000)
    expect(morning.sunReach(idx(morning, at(14, 9)))).toBe(0.25)
    expect(morning.sunReach(idx(morning, at(14, 11)))).toBe(1)
    expect(morning.sunReach(idx(morning, at(14, 7, 30)))).toBeNull()
    expect(dial(at(14, 12, 7), day).sunReach(0)).toBe(1)
    expect(dial(at(14, 12, 7), { ...day, power: [] }).quarters.every((q) => q.sunW === null)).toBe(true)
  })

  it('makes the middle and the finger line once', () => {
    const d = dial(at(14, 17, 7))
    const six = idx(d, at(14, 18)), ten = idx(d, at(14, 22)), goal = idx(d, at(15, 4, 30))
    expect(d.times[0]).toBe('17:07')
    expect(d.times[six]).toBe('18:00')
    expect(d.times[goal]).toBe('04:30')
    expect(d.day(goal)).toBe('TOMORROW')
    expect(d.when(goal)).toBe('TOMORROW 04:30')
    expect(d.when(six)).toBe('18:00')
    expect(d.day(six)).toBeNull()
    expect(d.day(d.tomorrowFrom - 1)).toBeNull()
    expect(d.times[d.tomorrowFrom]).toBe('00:00')
    expect(d.prices[six]).toBe('160 ÖRE/KWH')
    expect(d.doing[six]).toBe('DISCHARGES · 2.0 KW')
    expect(d.doing[ten]).toBe('CHARGES · 3.0 KW')
    expect(d.doing[goal]).toBe('WAITS · CAR TO 80 %')
    expect(d.doing[idx(d, at(15, 2))]).toBe('WAITS · CAR')
    expect(d.cheapestText).toBe('CHEAPEST 02:00–04:00 · 30.0 ÖRE')
    // Without a plan, nothing is claimed about the battery.
    expect(PlanDial.build({ ...plan(), battery: null }, at(14, 12)).doing[0]).toBe('NO PLAN')
    // Before the market prices a quarter, the middle says so.
    const short = PlanDial.build({ ...plan(), prices: prices(1) }, at(14, 17))
    expect(short.prices[idx(short, at(15, 3))]).toBe('NO PRICE YET')
    expect(short.price(idx(short, at(15, 3)))).toBe('—')
  })

  it('reads a plan made inside the quarter running now', () => {
    const p = plan()
    const made = at(14, 17, 7)
    p.battery = [{ startMs: made, durationMs: at(14, 17, 15) - made, batteryW: -2_000, reason: 'test', levelPct: null, gridW: null },
      ...p.battery!.filter((s) => s.startMs >= at(14, 17, 15))]
    const d = PlanDial.build(p, at(14, 17, 8))
    expect(d.quarters[0]!.battery).toBe('gives')
    expect(d.doing[0]).toBe('DISCHARGES · 2.0 KW')
    expect(d.quarters[0]!.minor).toBe(160)
  })

  it('says where the plan leaves the battery', () => {
    const p = plan()
    p.battery = p.battery!.map((s, i) => ({ ...s, levelPct: 50 + (i % 40) }))
    const d = PlanDial.build(p, at(14, 12, 7))
    const ten = idx(d, at(14, 22))
    expect(d.quarters[ten]!.levelPct).toBe(50 + (ten % 40))
    expect(d.doing[ten]).toBe(`CHARGES · 3.0 KW · ${50 + (ten % 40)} %`)
    expect(d.what(ten)).toBe(`Battery charges 3.0 kW · ${50 + (ten % 40)} %`)
  })

  it('says when the box planned', () => {
    expect(PlanDial.planned(at(14, 16, 51), false, ZONE)).toBe('PLANNED 16:51')
    expect(PlanDial.planned(at(14, 14, 5), true, ZONE)).toBe('PLAN FROM 14:05 · OLD')
  })

  it("puts a car's goal on the dial once, where its last window ends", () => {
    const p = plan()
    p.charges = [{ loadpointId: 'lp1', fromMs: at(14, 17, 15), toMs: at(14, 17, 30), energyWh: 2_750, targetPct: 80, goalMs: null }, ...p.charges]
    const d = PlanDial.build(p, at(14, 17, 7))
    const step = idx(d, at(14, 17, 15)), goal = idx(d, at(15, 4, 30))
    expect(d.quarters.flatMap((q, i) => (q.carGoalPct !== null ? [i] : []))).toEqual([goal])
    expect(d.quarters[step]!.car).toBe(true)
    expect(d.doing[step]!.endsWith(' · CAR')).toBe(true)
    expect(d.doing[goal]).toBe('WAITS · CAR TO 80 %')
  })

  it('ends a tick in the grid colour as far as the home sells', () => {
    const p = plan()
    p.battery = p.battery!.map((s) => (s.batteryW < 0 ? { ...s, gridW: s.startMs < at(14, 18) ? -1_500 : -500 } : s))
    const d = PlanDial.build(p, at(14, 12, 7))
    const five = idx(d, at(14, 17)), six = idx(d, at(14, 18)), ten = idx(d, at(14, 22))
    expect(d.quarters[five]!.soldW).toBe(1_500)
    expect(d.soldShare(five)).toBe(0.75)
    expect(d.soldShare(six)).toBe(0.25)
    expect(d.soldShare(ten)).toBe(0)
    expect(d.soldShare(idx(d, at(14, 13)))).toBe(0)
    expect(d.reach(five)).toBeCloseTo(2 / 3, 9)
    expect(d.doing[five]).toBe('DISCHARGES · SELLS 1.5 KW')
    expect(d.doing[six]).toBe('DISCHARGES · SELLS 500 W')
    expect(d.what(five).startsWith('Battery discharges 2.0 kW, selling 1.5 kW')).toBe(true)
    const bare = dial()
    expect(bare.soldShare(five)).toBe(0)
    expect(bare.doing[five]).toBe('DISCHARGES · 2.0 KW')
  })

  it('never shows a minus sign', () => {
    const p = plan()
    p.prices = p.prices.map((s) => ({ ...s, totalMinor: -s.totalMinor }))
    const d = PlanDial.build(p, at(14, 12, 7))
    expect([...d.prices, ...d.doing, d.cheapestText ?? ''].join(' ')).not.toMatch(/[-−]/)
  })
})
