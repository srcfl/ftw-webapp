/* The owner's cars together, from the iPhone's CarsTests and CarTextTests:
 * what a charger says about its car, who is where, "Which car?" in words,
 * the list's ids and lines, and Now's row. */

import { describe, expect, it } from 'vitest'
import { toLoadpoint, type WireLoadpoint } from './ev'
import { toCar, type Car } from './car'
import {
  askingChargers,
  carListLine,
  carsRow,
  chargerLine,
  choiceReceipt,
  choiceText,
  choicesFor,
  editText,
  identified,
  isCarId,
  listRefusal,
  mintCarId,
  orderedCars,
  shownCar,
  sourceChoices,
  unnamed,
  visitorChargers,
} from './cars'
import { receiptLine } from './receipt-log'
import { carRefusal } from './car-command'
import type { CmdResult } from '$lib/protocol/messages'

const MODEL_Y = '6f1d2a3b4c5d6e7f8091a2b3c4d5e6f7'
const ZOE = '0a1b2c3d4e5f60718293a4b5c6d7e8f9'
const T = Date.UTC(2026, 10, 22, 18, 0, 0)

/** The words with their no-break spaces as plain ones, so a test reads as the screen does. */
const plain = <T,>(v: T): T =>
  (typeof v === 'string' ? v.replace(/\u00a0/g, ' ') : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v) as T

const lp = (w: WireLoadpoint) => toLoadpoint({ id: 'easee', driver_name: 'easee', max_charge_w: 11_000, ...w })
const car = (w: Record<string, unknown>): Car => toCar(w)!

const tesla = car({
  id: MODEL_Y, name: 'Model Y', make: 'Tesla', capacity_wh: 76_000, soc_permille: 720, soc_source: 'vehicle', soc_age_s: 3_600,
  goal: { target_permille: 800, ready_by_min: 420, days: 127, finish_at_limit: false }, sources: ['tesla-ha'],
})
const zoe = car({ id: ZOE, name: 'Zoe', make: 'Renault', capacity_wh: 52_000, soc_permille: 450, soc_source: 'manual', soc_age_s: 3 * 3_600 })

describe('what a charger says about its car', () => {
  it('names the plug-in, asks with the cars a tap may pick, and keeps no level for an unnamed car', () => {
    const asking = lp({ plugged_in: true, session: 's9', car_identified_by: 'asking', choose: [MODEL_Y, ZOE], soc_source: 'unknown' })
    expect(asking).toMatchObject({ session: 's9', carIdentifiedBy: 'asking', choose: [MODEL_Y, ZOE] })
    expect(asking.carId).toBeUndefined()
    expect(asking.socPct).toBeNull()
    expect(unnamed(asking)).toBe(true)
    expect(askingChargers([asking])).toEqual([asking])
    expect(visitorChargers([asking])).toEqual([])
    expect(choicesFor(asking, [zoe, tesla]).map((c) => c.name)).toEqual(['Model Y', 'Zoe'])
    // A car this phone has not read is left out until the list is read.
    expect(choicesFor(asking, [zoe]).map((c) => c.name)).toEqual(['Zoe'])
    expect(plain(chargerLine(asking))).toBe('On Easee · 11 kW max')
    expect(chargerLine(lp({ max_charge_w: 0 }))).toBe('On Easee')

    // Nothing plugged in names no car, whatever the fields say.
    const out = lp({ plugged_in: false, car_id: 'x', session: 's1', choose: [ZOE] })
    expect(out.carId).toBeUndefined()
    expect(out.choose).toBeUndefined()
  })

  it('says a correction, never silently', () => {
    const corrected = lp({ plugged_in: true, session: 's2', car_id: ZOE, car_identified_by: 'car', car_corrected: true, car_corrected_from: MODEL_Y })
    expect(identified(corrected, [tesla, zoe])).toBe('FTW first took it for Model Y.')
    expect(identified(lp({ plugged_in: true, session: 's2', car_id: ZOE, car_identified_by: 'car' }), [tesla, zoe])).toBeNull()
  })
})

describe('who is where', () => {
  const on = lp({ plugged_in: true, session: 's1', car_id: ZOE, car_identified_by: 'tap' })
  const empty = lp({ plugged_in: false })

  it('puts the car on a charger first, then the rest as the box lists them', () => {
    expect(orderedCars([tesla, zoe], [on]).map((c) => c.name)).toEqual(['Zoe', 'Model Y'])
    expect(orderedCars([tesla, zoe], [empty]).map((c) => c.name)).toEqual(['Model Y', 'Zoe'])
  })

  it('never shows another car for a visitor, and the first car with every cable out', () => {
    const visitor = lp({ plugged_in: true, session: 's3', car_identified_by: 'none' })
    expect(visitorChargers([visitor])).toEqual([visitor])
    expect(shownCar([tesla, zoe], [visitor])).toBeNull()
    expect(shownCar([tesla, zoe], [empty])?.name).toBe('Model Y')
    expect(shownCar([tesla, zoe], [on])?.name).toBe('Zoe')
  })
})

describe('"Which car?" in words', () => {
  it('says each step, from sending to what the box now plans for', () => {
    expect(choiceText({ carId: ZOE, acked: false, result: null }, [zoe]).text).toBe('Sending your choice…')
    expect(choiceText({ carId: ZOE, acked: true, result: null }, [zoe]).text).toBe('FTW received your choice.')
    expect(choiceText({ carId: ZOE, acked: true, result: { kind: 'applied' } }, [zoe])).toEqual({ text: 'FTW now plans for Zoe.', tone: 'done' })
    expect(choiceText({ carId: '', acked: true, result: { kind: 'applied' } }, [zoe]).text).toBe("FTW now charges it as a visitor's car.")
    expect(choiceText({ carId: ZOE, acked: true, result: { kind: 'unconfirmed' } }, [zoe]).tone).toBe('warning')
    const refused = { carId: ZOE, acked: true, result: { kind: 'refused' as const, why: 'That plug-in has ended.' } }
    expect(choiceText(refused, [zoe])).toEqual({ text: 'That plug-in has ended.', tone: 'failed' })
    expect(receiptLine(choiceReceipt({ carId: ZOE, acked: true, result: { kind: 'applied' } }))).toBe('SENT ▸ ACCEPTED ▸ CONFIRMED')
    expect(choiceReceipt(refused).refused).toBe('That plug-in has ended.')
  })

  /** An old box refuses the car ops it does not know, and the words say what happens now. */
  it('says what a refused car op means', () => {
    const r = (code: string, args: Record<string, unknown> = {}): CmdResult => ({ cmdId: 'c', state: 'rejected', error: { code, args } })
    expect(carRefusal(r('E_PRECONDITION', { reason: 'elsewhere' }))).toBe('That car is on another charger.')
    expect(carRefusal(r('E_PRECONDITION', { reason: 'session' }))).toBe('That plug-in has ended.')
    expect(carRefusal(r('E_DUPLICATE'))).toBe('Another car already has that VIN or tag.')
    expect(carRefusal(r('E_NOT_FOUND', { reason: 'car' }))).toBe('FTW no longer has this car.')
    expect(carRefusal(r('E_CAP_EXCEEDED', { reason: 'cars' }))).toBe('FTW keeps at most 32 cars.')
    expect(listRefusal(r('E_SCOPE_DENIED'))).toBe("Only the home's owner can change the cars.")
  })
})

describe('the list', () => {
  it('mints an id the box takes', () => {
    const id = mintCarId()
    expect(isCarId(id)).toBe(true)
    expect(id).not.toBe(mintCarId())
    expect(isCarId('ABCDEF0123456789abcdef0123456789')).toBe(false)
    expect(mintCarId((b) => b.fill(0xab))).toBe('ab'.repeat(16))
  })

  it("offers the car's sources, then the box's others that no other car or charger has", () => {
    const other = { ...zoe, sources: ['vag'] }
    const chargers = [lp({ plugged_in: false })]
    expect(sourceChoices(tesla, [tesla, other], chargers, ['vag', 'easee', 'meter.p1', 'tesla-ha'])).toEqual(['tesla-ha', 'meter.p1'])
  })

  it("says each car's level, where it comes from and where it is", () => {
    const now = T
    const on = lp({ plugged_in: true, session: 's1', car_id: MODEL_Y, car_identified_by: 'car' })
    expect(plain(carListLine(tesla, [on], now, now))).toBe('72 % · from the car · 1 h ago · On Easee')
    expect(plain(carListLine(zoe, [on], now, now))).toBe('45 % · set by hand · 3 h ago · Not plugged in')
    expect(carListLine(car({ id: ZOE, name: 'New' }), [], now, now)).toBe('Level unknown · Not plugged in')
    expect(editText({ kind: 'saving' })).toBe('Saving…')
    expect(editText({ kind: 'removed' })).toBe('Removed.')
  })
})

describe("Now's car row on a box that keeps cars", () => {
  it('shows the car on the charger, else the first, and opens its own page', () => {
    const on = lp({ plugged_in: true, session: 's1', car_id: MODEL_Y, car_identified_by: 'car' })
    const row = plain(carsRow([zoe, tesla], [on], T, T, 'UTC')!)
    expect(row).toMatchObject({
      title: 'Model Y · 80 % by 07:00 every day',
      detail: '72 % · from the car · 1 h ago',
      guessed: false,
      plugged: true,
      loadpointId: 'easee',
      href: `#/car?car=${MODEL_Y}`,
    })
    const away = plain(carsRow([zoe, tesla], [lp({ plugged_in: false })], T, T, 'UTC')!)
    expect(away).toMatchObject({ title: 'Zoe', detail: '45 % · set by hand · 3 h ago', plugged: false, loadpointId: '', href: `#/car?car=${ZOE}` })
  })

  it('asks which car while a charger asks, and keeps a visitor apart', () => {
    const asking = lp({ plugged_in: true, session: 's9', car_identified_by: 'asking', choose: [MODEL_Y, ZOE] })
    expect(carsRow([tesla, zoe], [asking], T, T)).toMatchObject({ title: 'Which car?', detail: 'On Easee', href: '#/car?charger=easee' })
    const visitor = lp({ plugged_in: true, session: 's3', car_identified_by: 'none', current_power_w: 7_200 })
    expect(plain(carsRow([tesla, zoe], [visitor], T, T))).toMatchObject({ title: "A visitor's car", detail: 'Charging at 7.2 kW', href: '#/car?charger=easee' })
    expect(carsRow([], [lp({ plugged_in: false })], T, T)).toBeNull()
  })
})
