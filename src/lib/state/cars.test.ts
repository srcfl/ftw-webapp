/* Several cars against the simulator playing a box that keeps them: "Which
 * car?" and its receipt, a visitor, each car's own goal and level, and the
 * owner's list. The iPhone's CarsTests, against the demo box's cars. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CarStore } from './car.svelte'
import { SiteStore } from './site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { SIM_MODEL_Y, SIM_ZOE, twoCars, type SimCar } from '$lib/sim/cars'
import { carLevel, carName, carOrigin } from '$lib/format/car'
import { NEW_CAR, choiceReceipt, choiceText, choicesFor, isCarId, shownCar, sourceChoices } from '$lib/format/cars'
import { receiptLine } from '$lib/format/receipt-log'
import { OP_CAR_GOAL_SET, OP_CAR_REMOVE, OP_CAR_SOC_SET, OP_SESSION_CAR_SET } from '$lib/protocol/messages'
import { ROLE_VIEWER } from '$lib/protocol/messages'

/** Half past six in the evening UTC: the sim's cable is in. */
const EVENING = Date.UTC(2026, 10, 22, 18, 30, 0)
/** Ten in the morning UTC: the cable is out. */
const MORNING = Date.UTC(2026, 10, 22, 10, 0, 0)

async function open(cars: SimCar[], role?: typeof ROLE_VIEWER): Promise<{ box: SimBox; site: SiteStore; store: CarStore }> {
  const box = new SimBox({ now: () => Date.now(), cars, ...(role ? { role } : {}) })
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 5 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(10)
  expect(site.session.phase).toBe('streaming')
  const store = new CarStore(site)
  await settle(store.load())
  return { box, site, store }
}

async function settle<T>(p: Promise<T>, ms = 1_000): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms)
  return p
}

/** Two cars without a source of their own: the carport asks which one it has. */
const asking = (now: number): SimCar[] => twoCars(now).map((c) => ({ ...c, sources: [] }))

describe('a box that keeps several cars', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('names the car that says it is plugged in, and keeps the other away', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { store } = await open(twoCars(Date.now()))
    expect(store.keepsCars).toBe(true)
    const lp = store.loadpoints.points[0]!
    expect(lp.carIdentifiedBy).toBe('car')
    expect(store.carOn(lp)?.id).toBe(SIM_MODEL_Y)
    // The car on a charger first, then the rest as the box lists them.
    expect(store.ordered.map(carName)).toEqual(['Model Y', 'Zoe'])
    const zoe = store.car(SIM_ZOE)!
    expect(store.chargerOf(zoe)).toBeNull()
    expect(carOrigin(zoe, carLevel(zoe, Date.now(), Date.now())!, Date.now())).toBe('set by hand · 3 h ago')
    expect(shownCar(store.cars, store.loadpoints.points)?.id).toBe(SIM_MODEL_Y)
    store.destroy()
  })

  it('with every cable out, shows the first car with its last level', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(MORNING)
    const { store } = await open(twoCars(Date.now()))
    expect(store.loadpoints.points[0]!.pluggedIn).toBe(false)
    expect(store.asking).toEqual([])
    const first = shownCar(store.cars, store.loadpoints.points)!
    expect(first.id).toBe(SIM_MODEL_Y)
    expect(carOrigin(first, carLevel(first, Date.now(), Date.now())!, Date.now())).toBe('from the car · 1 h ago')
    store.destroy()
  })

  /** Two cars and no answer: the charger asks, and one tap names the car. */
  it('asks which car, and one tap names it with session.car.set', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { site, store } = await open(asking(Date.now()))
    const lp = store.asking[0]!
    expect(lp.id).toBe('carport')
    expect(choicesFor(lp, store.cars).map(carName)).toEqual(['Model Y', 'Zoe'])
    // An unnamed car's level is never a number, and never another car's.
    expect(store.level(lp, null, Date.now())).toBeNull()
    expect(shownCar(store.cars, store.loadpoints.points)).toBeNull()

    const sent = vi.spyOn(site, 'command')
    const tap = store.choose(lp, SIM_ZOE)
    expect(store.choice['carport']).toEqual({ carId: SIM_ZOE, acked: false, result: null })
    expect(choiceText(store.choice['carport']!, store.cars).text).toBe('Sending your choice…')
    await settle(tap)
    expect(sent.mock.calls[0]?.[0]).toBe(OP_SESSION_CAR_SET)
    expect(sent.mock.calls[0]?.[1]).toEqual({ id: 'carport', session: lp.session, car_id: SIM_ZOE })
    const c = store.choice['carport']!
    expect(c.result).toEqual({ kind: 'applied' })
    expect(choiceText(c, store.cars).text).toBe('FTW now plans for Zoe.')
    expect(receiptLine(choiceReceipt(c))).toBe('SENT ▸ ACCEPTED ▸ CONFIRMED')
    const named = store.loadpoints.points[0]!
    expect(named.carId).toBe(SIM_ZOE)
    expect(named.carIdentifiedBy).toBe('tap')
    expect(store.asking).toEqual([])
    expect(store.carOn(named)?.name).toBe('Zoe')
    expect(store.level(named, store.carOn(named), Date.now())?.pct).toBe(45)
    // The car on the charger now comes first.
    expect(store.ordered.map(carName)).toEqual(['Zoe', 'Model Y'])
    store.destroy()
  })

  it('makes a visitor of "None of these", and refuses a tap for a plug-in that ended', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { box, store } = await open(asking(Date.now()))
    const lp = store.asking[0]!
    // The car leaves and another plugs in before the tap lands.
    box.cars!.cable(false, Date.now())
    box.cars!.cable(true, Date.now())
    await settle(store.choose(lp, SIM_MODEL_Y))
    expect(store.choice['carport']?.result).toEqual({ kind: 'refused', why: 'That plug-in has ended.' })

    const again = store.asking[0]!
    expect(again.session).not.toBe(lp.session)
    await settle(store.choose(again, null))
    const c = store.choice['carport']!
    expect(c.result).toEqual({ kind: 'applied' })
    expect(choiceText(c, store.cars).text).toBe("FTW now charges it as a visitor's car.")
    expect(store.loadpoints.points[0]!.carIdentifiedBy).toBe('none')
    expect(store.visitors.map((x) => x.id)).toEqual(['carport'])
    expect(shownCar(store.cars, store.loadpoints.points)).toBeNull()
    store.destroy()
  })

  it("keeps each car's goal and level as its own, away or plugged in", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { box, site, store } = await open(twoCars(Date.now()))
    const sent = vi.spyOn(site, 'command')
    const zoe = store.car(SIM_ZOE)!
    const tesla = store.car(SIM_MODEL_Y)!

    // A goal for the car that is away: kept on the car.
    await settle(store.saveGoal(null, zoe, 60, 6 * 60 + 30, true, 0b0011111))
    expect(sent.mock.calls.at(-1)?.[0]).toBe(OP_CAR_GOAL_SET)
    expect(store.goalSaveOf(zoe.id)).toEqual({ kind: 'saved' })
    expect(store.goalSaveOf(tesla.id)).toBeNull()
    expect(store.car(SIM_ZOE)!.goal).toEqual({ targetPermille: 600, readyByMin: 390, days: 0b0011111, finishAtLimit: false })

    // A goal for the car on the charger plans that charger.
    await settle(store.saveGoal(store.chargerOf(tesla), tesla, 90, 7 * 60, false, 0))
    expect(store.car(SIM_MODEL_Y)!.goal).toEqual({ targetPermille: 900, readyByMin: 420, days: 0, finishAtLimit: false })
    expect(store.loadpoints.points[0]!.schedule).toMatchObject({ socPct: 90, timeOfDayMin: 420, recurring: false })

    await settle(store.removeGoal(null, zoe))
    expect(store.goalSaveOf(zoe.id)).toEqual({ kind: 'removed' })
    expect(store.car(SIM_ZOE)!.goal).toBeNull()

    // The level, as the car's own: set by hand, now.
    await settle(store.setLevel(null, store.car(SIM_ZOE), 55))
    expect(sent.mock.calls.at(-1)?.[0]).toBe(OP_CAR_SOC_SET)
    const after = store.car(SIM_ZOE)!
    expect(carOrigin(after, carLevel(after, store.carsReadAt!, Date.now())!, Date.now())).toBe('set by hand · just now')
    expect(box.cars!.list.find((c) => c.id === SIM_ZOE)!.socPermille).toBe(550)
    store.destroy()
  })

  it('lets the owner keep the list: add, rename, size, sources, remove', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { box, site, store } = await open([twoCars(Date.now())[0]!])
    expect(store.canEdit).toBe(true)
    const tesla = store.car(SIM_MODEL_Y)!

    await settle(store.update(tesla, { name: '  Teslan ', capacityWh: 75_000 }))
    expect(store.edit[tesla.id]).toEqual({ kind: 'saved' })
    expect(store.car(tesla.id)).toMatchObject({ name: 'Teslan', capacityWh: 75_000 })

    // The sources this box could bind: the car's, then the box's others.
    const choices = sourceChoices(tesla, store.cars, store.loadpoints.points, site.session.sources.keys())
    expect(choices[0]).toBe('tesla-ha')
    expect(choices).not.toContain('easee')
    await settle(store.update(store.car(tesla.id)!, { sources: [] }))
    expect(store.car(tesla.id)!.sources).toEqual([])

    await settle(store.add('Zoe', 52_000))
    expect(store.edit[NEW_CAR]).toEqual({ kind: 'saved' })
    const zoe = store.cars.find((c) => c.name === 'Zoe')!
    expect(isCarId(zoe.id)).toBe(true)
    expect(zoe.capacityWh).toBe(52_000)

    const sent = vi.spyOn(site, 'command')
    await settle(store.remove(zoe))
    expect(sent.mock.calls.at(-1)?.[0]).toBe(OP_CAR_REMOVE)
    expect(store.edit[zoe.id]).toEqual({ kind: 'removed' })
    expect(store.car(zoe.id)).toBeNull()
    expect(box.cars!.removed).toEqual([zoe.id])
    store.destroy()
  })

  it('keeps the id of an add the box never confirmed, so the next try is the same car', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { box, store } = await open([twoCars(Date.now())[0]!])
    box.faults = { ...box.faults, neverConfirm: true }
    await settle(store.add('Zoe', 52_000), 40_000)
    expect(store.edit[NEW_CAR]?.kind).toBe('failed')
    box.faults = { ...box.faults, neverConfirm: false }
    await settle(store.add('Zoe', 52_000))
    expect(store.cars.filter((c) => c.name === 'Zoe')).toHaveLength(1)
    expect(box.cars!.list.filter((c) => c.name === 'Zoe')).toHaveLength(1)
    store.destroy()
  })

  it("refuses a viewer's change to the list, and shows a viewer no sources", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { store } = await open(twoCars(Date.now()), ROLE_VIEWER)
    expect(store.canEdit).toBe(false)
    expect(store.car(SIM_MODEL_Y)!.sources).toEqual([])
    await settle(store.remove(store.car(SIM_ZOE)!))
    expect(store.edit[SIM_ZOE]).toEqual({ kind: 'failed', help: "Only the home's owner can change the cars." })
    expect(store.car(SIM_ZOE)).not.toBeNull()
    store.destroy()
  })
})
