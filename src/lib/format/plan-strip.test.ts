import { describe, expect, it } from 'vitest'
import { PlanKinds, barInk, buildStrip, openingPass, passFigures, runs, stripLayout, third } from './plan-strip'
import { keptMoment, liveMoment, waitingMoment } from './plan-glance'
import { sells } from './plan-entry'
import { at, night, withLevels } from './plan-night.fixture'
import type { PlanEntry } from './plan-entry'

/* The iPhone's PlanStripTests, case for case: the next twelve hours as 48
 * quarters from Monday 20:05, the passes and their figures, and what a
 * finger reads. */

const NBSP = ' '
const strip = (entry: PlanEntry = night(), t = at(12, 20, 5), hasCar = true) => buildStrip(entry, liveMoment(entry, t), hasCar)

describe('the strip', () => {
  it('is 48 quarters from the one running now', () => {
    const s = strip()
    expect(s.grid.count).toBe(48)
    expect(s.grid.firstMs).toBe(at(12, 20))
    expect(s.grid.toMs).toBe(at(13, 8))
    expect(s.nowMs).toBe(at(12, 20, 5))
    expect([s.readouts.length, s.minor.length, s.battery.length, s.car.length]).toEqual([48, 48, 48, 48])
  })

  it('draws its lanes as runs of equal quarters', () => {
    const s = strip()
    expect(s.batteryRuns).toEqual([
      { first: 0, count: 5, value: 'gives' },
      { first: 8, count: 6, value: 'stores' },
      { first: 40, count: 8, value: 'gives' },
    ])
    // 01:00 is quarter 20, and the last quarter before 04:45 is 34.
    expect(s.carRuns).toEqual([{ first: 20, count: 15, value: true }])
    expect([...s.goals]).toEqual([[34, 80]])
    expect(s.hasCar).toBe(true)
  })

  it('marks the car’s goal once, where its last window ends', () => {
    const entry = night()
    entry.charges.unshift({ loadpointId: 'garage', fromMs: at(12, 21), toMs: at(12, 21, 30), energyWh: 5_500, targetPct: 80, goalMs: null })
    const s = strip(entry)
    expect(s.carRuns).toEqual([{ first: 4, count: 2, value: true }, { first: 20, count: 15, value: true }])
    expect([...s.goals]).toEqual([[34, 80]])
  })

  it('stands the price on zero, equal prices one bar', () => {
    const s = strip()
    expect(s.priceRuns.map((r) => r.value)).toEqual([160, 70, 30, 70, 160])
    expect(s.priceRuns.map((r) => r.count)).toEqual([4, 20, 8, 8, 8])
    expect([s.scale.top, s.scale.bottom]).toEqual([200, 0])
    expect(s.scale.lines).toEqual([100, 200])
    expect(s.scale.fraction(160)).toBe(0.8)
    expect(s.scale.fraction(30)).toBe(0.15)
    // The price now carries on as the dashed line.
    expect(s.nowMinor).toBe(160)
    // Strength by thirds of the window's range.
    expect([s.thirds[0], s.thirds[5], s.thirds[24]]).toEqual(['dear', 'cheap', 'cheap'])
    // A flat window is the middle third, not the cheap one.
    expect(third(70, 70, 70)).toBe('middle')
  })

  it('hatches quarters the market has not priced, never a level', () => {
    const entry = night()
    entry.prices = entry.prices.filter((p) => p.startMs < at(13, 4))
    const s = strip(entry)
    // 04:00 is quarter 32; the window runs to 08:00.
    expect(s.pending).toEqual([{ first: 32, count: 16, value: true }])
    expect(s.minor[31]).not.toBeNull()
    expect(s.minor[32]).toBeNull()
    expect(strip().pending).toEqual([])
  })

  it('marks every three hours on the wall clock', () => {
    const s = strip()
    expect(s.hours.map((h) => h.label)).toEqual(['21', '00', '03', '06'])
    expect(s.hours[0]!.ms).toBe(at(12, 21))
  })

  it('dates a kept plan and greys an old one', () => {
    const entry = night()
    expect(strip().kicker).toBe('NEXT 12 H')
    const kept = buildStrip(entry, keptMoment(entry, at(12, 20), at(12, 20, 30)), true)
    expect(kept.kicker).toBe('PLANNED 20:00')
    expect(kept.grey).toBe(false)
    const old = buildStrip(entry, keptMoment(entry, at(12, 20), at(12, 21, 30)), true)
    expect(old.kicker).toBe('OLD PLAN · 20:00')
    expect(old.grey).toBe(true)
    const whole = buildStrip(entry, liveMoment(entry, at(12, 20, 5)), true, 96)
    expect(whole.kicker).toBe('THE WHOLE PLAN')
    expect(whole.grid.count).toBe(96)
    expect(whole.hours.map((h) => h.label)).toEqual(['00', '06', '12', '18'])
  })

  it('draws no lanes before a plan, and never says waits about one', () => {
    const entry = night()
    entry.battery = null
    entry.charges = []
    const s = buildStrip(entry, waitingMoment(entry, at(12, 20, 5)), false)
    expect(s.batteryRuns).toEqual([])
    expect(s.carRuns).toEqual([])
    expect(s.hasCar).toBe(false)
    expect(s.readouts[0]).toBe('20:00 · 160 öre')
    expect(s.grey).toBe(true)
  })

  it('reads a plan made inside the quarter running now', () => {
    const entry = night()
    const made = at(12, 20, 7)
    entry.battery = [
      { startMs: made, durationMs: at(12, 20, 15) - made, batteryW: -1_800, reason: 'expensive_import', levelPct: null, gridW: null },
      ...entry.battery!.slice(1),
    ]
    const s = strip(entry, made)
    expect(s.battery[0]).toBe('gives')
    expect(s.readouts[0]).toBe('20:00 · 160 öre · discharges')
    expect(s.batteryRuns[0]).toEqual({ first: 0, count: 5, value: 'gives' })
  })
})

describe('what a finger reads', () => {
  it('says the quarter’s time, price and what the plan does', () => {
    const s = strip()
    expect(s.readouts[0]).toBe('20:00 · 160 öre · discharges')
    expect(s.readouts[5]).toBe('21:15 · 70 öre · waits')
    expect(s.readouts[8]).toBe('22:00 · 70 öre · charges')
    expect(s.readouts[24]).toBe('02:00 · 30 öre · waits · car charges')
    expect(s.readouts[34]).toBe(`04:30 · 70 öre · waits · car at 80${NBSP}%`)
    expect(s.quarters[0]).toEqual({ time: '20:00', price: '160', doing: 'discharges' })
    expect(s.quarters[24]).toEqual({ time: '02:00', price: '30', doing: 'waits · car charges' })
    s.quarters.forEach((q, i) => expect(s.readouts[i]!.startsWith(`${q.time} · ${q.price ?? ''} öre`)).toBe(true))
  })

  it('reads where the plan leaves the battery', () => {
    const s = strip(withLevels())
    expect(s.readouts[0]).toBe(`20:00 · 160 öre · discharges · 76${NBSP}%`)
    expect(s.readouts[13]).toBe(`23:15 · 70 öre · charges · 100${NBSP}%`)
  })

  it('says a price below zero in words, never with a minus sign', () => {
    const entry = night()
    entry.prices = entry.prices.map((p) => ({ ...p, totalMinor: p.totalMinor - 100 }))
    const s = strip(entry)
    expect(s.readouts[24]).toBe('02:00 · 70 öre below zero · waits · car charges')
    expect(s.scale.bottom).toBeLessThan(0)
  })
})

describe('selling', () => {
  it('is what leaves the home, up to what the battery gives', () => {
    const slot = (battery: number, grid: number | null) => ({ batteryW: battery, gridW: grid })
    expect(sells(slot(-5_000, -3_500))).toBe(true)
    expect(sells(slot(-5_000, -1_000))).toBe(false)
    expect(sells(slot(-5_000, -2_500))).toBe(true)
    expect(sells(slot(3_000, -1_000))).toBe(false)
    expect(sells(slot(-2_000, null))).toBe(false)
  })

  it('is a run of its own, and a finger reads it', () => {
    const entry = night()
    for (let i = 0; i < 3; i++) entry.battery![i]!.gridW = -1_200
    entry.battery![3]!.gridW = -400
    const s = strip(entry)
    expect(s.batteryRuns.slice(0, 2)).toEqual([{ first: 0, count: 3, value: 'sells' }, { first: 3, count: 2, value: 'gives' }])
    expect(s.readouts[0]).toBe('20:00 · 160 öre · discharges and sells')
    expect(s.readouts[3]).toBe('20:45 · 160 öre · discharges')
    expect(s.sells).toBe(true)
    // One run of the battery, one pass.
    expect([s.passes[0]!.kind, s.passes[0]!.first, s.passes[0]!.last]).toEqual(['gives', 0, 4])
    // The bars under it take the grid's magenta where the home sells.
    expect(barInk(s, 0, s.passes[0]!)?.hue).toBe('grid')
    expect(barInk(s, 3, s.passes[0]!)?.hue).toBe('gives')
    expect(strip().sells).toBe(false)
  })
})

describe('the passes', () => {
  it('each battery run and car window is one, with three figures', () => {
    const s = strip()
    expect(s.passes.map((p) => p.kind)).toEqual(['gives', 'stores', 'car', 'gives'])
    const gives = s.passes[0]!
    expect([gives.first, gives.last]).toEqual([0, 4])
    expect(gives.figures.map((f) => f.title)).toEqual(['BATTERY', 'LEVEL', 'TOP PRICE'])
    expect(gives.figures.map((f) => f.value)).toEqual(['Discharges', '—', '160 öre'])
    // From now on: ten minutes of the first quarter and four more at 1.8 kW.
    expect(gives.figures.map((f) => f.sub)).toEqual(['until 21:15', '2.1 kWh in all', 'during the pass'])
    expect(gives.figures[0]!.tint).toBe('gives')
    const stores = s.passes[1]!
    expect(stores.figures.map((f) => f.value)).toEqual(['Charges', '—', '70 öre'])
    expect(stores.figures.map((f) => f.sub)).toEqual(['22:00–23:30', '4.5 kWh in all', 'from the grid'])
    expect(stores.figures[0]!.tint).toBe('stores')
    // 01:00–04:45: an hour at 70, two at 30 and three quarters at 70.
    const car = s.passes[2]!
    expect(car.figures.map((f) => f.title)).toEqual(['CAR', 'GOAL', 'AVG PRICE'])
    expect([car.figures[0]!.value, car.figures[0]!.sub]).toEqual(['Charges', '01:00–04:45'])
    expect(car.figures[1]!.value).toBe(`80${NBSP}%`)
    expect([car.figures[2]!.value, car.figures[2]!.sub]).toEqual(['49 öre', '42 kWh'])
    expect(car.spoken.startsWith('Car charges, 01:00 until 04:45')).toBe(true)
    expect(openingPass(s.passes)).toBe(gives)
  })

  it('run the level figure from where the battery is', () => {
    const entry = night()
    entry.battery!.forEach((slot, i) => { slot.levelPct = 60 - i })
    const s = strip(entry)
    const [gives, stores] = s.passes
    const end = entry.battery!.filter((slot) => slot.startMs < at(12, 21, 15)).at(-1)!.levelPct!
    expect(gives!.figures[1]!.value).toBe(`→ ${end}${NBSP}%`)
    expect(passFigures(gives!, 58.4)[1]!.value).toBe(`58 → ${end}${NBSP}%`)
    expect(passFigures(gives!, null)).toEqual(gives!.figures)
    // A run still to come keeps the plan's level before it.
    expect(stores!.figures[1]!.value).toContain(' → ')
    expect(passFigures(stores!, 12)).toEqual(stores!.figures)
  })

  it('say a run on spare sun buys nothing', () => {
    const entry = night()
    for (const slot of entry.battery!) if (slot.batteryW > 100) slot.reason = 'solar_surplus'
    const third = strip(entry).passes[1]!.figures[2]!
    expect([third.title, third.value, third.sub]).toEqual(['SOURCE', 'The sun', 'nothing bought'])
  })

  it('say a car window on the way to its goal', () => {
    const entry = night()
    entry.charges = [
      { loadpointId: 'garage', fromMs: at(12, 21), toMs: at(12, 21, 30), energyWh: 5_500, targetPct: 80, goalMs: at(13, 7) },
      { loadpointId: 'garage', fromMs: at(13, 1), toMs: at(13, 4, 45), energyWh: 42_000, targetPct: 80, goalMs: at(13, 7) },
    ]
    const cars = strip(entry).passes.filter((p) => p.kind === 'car')
    expect(cars[0]!.figures[1]).toMatchObject({ value: `toward 80${NBSP}%`, sub: 'ready by 07:00' })
    expect(cars[1]!.figures[1]).toMatchObject({ value: `80${NBSP}%`, sub: 'ready by 07:00' })
  })
})

describe('the bars’ ink', () => {
  it('is what the plan does, stronger the dearer, and ink where it does nothing', () => {
    const s = strip()
    // No pass chosen: the battery's runs and the car faintly.
    expect(barInk(s, 0, null)).toEqual({ hue: 'gives', opacity: 0.5 })
    expect(barInk(s, 8, null)).toEqual({ hue: 'stores', opacity: 0.36 })
    expect(barInk(s, 24, null)).toEqual({ hue: 'car', opacity: 0.36 })
    expect(barInk(s, 6, null)).toEqual({ hue: 'ink', opacity: 0.32 })
    // Under the chosen pass, its colour at full strength.
    expect(barInk(s, 9, s.passes[1]!)).toEqual({ hue: 'stores', opacity: 0.7 })
    expect(barInk(s, 0, s.passes[1]!)).toEqual({ hue: 'gives', opacity: 0.5 })
    // An old plan is ink throughout.
    const old = buildStrip(night(), keptMoment(night(), at(12, 18), at(12, 20, 5)), true)
    expect(barInk(old, 0, null)?.hue).toBe('ink')
  })

  it('takes its kind from PlanKinds, the battery before the car', () => {
    const entry = night()
    entry.charges.push({ loadpointId: 'garage', fromMs: at(12, 22), toMs: at(12, 23), energyWh: null, targetPct: null, goalMs: null })
    const kinds = new PlanKinds(entry)
    expect(kinds.kind(at(12, 22), at(12, 22, 15))).toBe('stores')
    expect(kinds.kind(at(13, 1), at(13, 1, 15))).toBe('car')
    expect(kinds.kind(at(12, 21, 30), at(12, 21, 45))).toBeNull()
    expect(kinds.kind(at(12, 22), at(12, 22))).toBeNull()
  })
})

describe('the geometry', () => {
  it('puts zero at the foot and the top at the row’s top, with a gutter for the scale', () => {
    const s = strip()
    const l = stripLayout(s, 400, 100)
    expect(l.plotWidth).toBe(400 - 28)
    expect(l.priceY(0)).toBe(l.priceBottom)
    expect(l.priceY(200)).toBe(l.priceTop)
    expect(l.priceY(160)).toBeCloseTo(l.priceBottom - 80, 6)
    // A run's edges, with a pixel's gap before the next run.
    const a = l.span(0, 4), b = l.span(5, 5)
    expect(a.x1).toBeLessThan(b.x0)
  })

  it('folds equal neighbours, and a null ends a run', () => {
    expect(runs([1, 1, null, 1, 2, 2])).toEqual([
      { first: 0, count: 2, value: 1 },
      { first: 3, count: 1, value: 1 },
      { first: 4, count: 2, value: 2 },
    ])
  })
})
