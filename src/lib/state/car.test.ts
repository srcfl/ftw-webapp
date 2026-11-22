/* The car page's store, against the simulator playing the box: each command
 * followed from tap to outcome, the receipt lit on its evidence. The iPhone's
 * CarFlowTests, and its CarsFlowTests for a box that keeps cars. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CarStore, DONE_SHOWN_MS } from './car.svelte'
import { SiteStore } from './site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { wireBytes } from '$lib/protocol/frame'
import { marks, receiptLine } from '$lib/format/receipt-log'
import { stepReceipt } from '$lib/format/car-command'
import { OP_CAR_GOAL_SET, OP_CAR_SOC_SET, OP_LOADPOINT_HOLD, OP_LOADPOINT_SOC_SET, type CmdResult } from '$lib/protocol/messages'

/** Half past six in the evening UTC: the sim car is plugged in and drawing. */
const CHARGING_EVENING = Date.UTC(2026, 6, 15, 18, 30, 0)
/** Ten in the morning UTC: the sim car is away. */
const MORNING = Date.UTC(2026, 6, 15, 10, 0, 0)

async function streamingSite(box: SimBox): Promise<SiteStore> {
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 5 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(10)
  expect(site.session.phase).toBe('streaming')
  return site
}

async function settle<T>(p: Promise<T>, ms = 1_000): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms)
  return p
}

describe('a box without cars: the charger is the car', () => {
  afterEach(() => vi.useRealTimers())

  it('sends a level with loadpoint.soc.set and lights SENT, ACCEPTED, CONFIRMED', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const site = await streamingSite(new SimBox({ now: () => Date.now() }))
    const store = new CarStore(site)
    await settle(store.load())
    const lp = store.loadpoints.points[0]!
    expect(store.keepsCars).toBe(false)

    const sent = vi.spyOn(site, 'command')
    const done = store.setLevel(lp, null, 60)
    // The tap shows at once, before the box has said anything.
    expect(store.levelWanted).toBe(60)
    expect(marks(stepReceipt(store.steps.level!.step, lp)).map((m) => m.state)).toEqual(['lit', 'waiting', 'waiting'])
    await settle(done)
    expect(sent.mock.calls[0]?.[0]).toBe(OP_LOADPOINT_SOC_SET)
    expect(sent.mock.calls[0]?.[1]).toEqual({ id: 'carport', soc: 0.6 })
    expect(receiptLine(stepReceipt(store.steps.level!.step, lp))).toBe('SENT ▸ ACCEPTED ▸ CONFIRMED')
    expect(store.level(store.loadpoints.points[0]!, null, Date.now())?.pct).toBe(60)
    expect(store.levelWanted).toBeNull()

    // A success leaves on its own.
    await vi.advanceTimersByTimeAsync(DONE_SHOWN_MS + 1_000)
    expect(store.steps.level).toBeUndefined()
    store.destroy()
  })

  it('walks Charge now to MEASURED on lane 0, only once the box has it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const site = await streamingSite(new SimBox({ now: () => Date.now() }))
    const store = new CarStore(site)
    await settle(store.load())
    const lp = store.loadpoints.points[0]!

    // Lane 0 says the car draws, but the box has not taken the command yet.
    const done = store.hold(lp, 'chargeNow')
    store.notice(7_400, true, Date.now())
    expect(store.steps.hold!.step.measured).toBe(false)
    await settle(done)
    expect(store.steps.hold!.step.result?.kind).toBe('applied')
    store.notice(7_400, true, Date.now())
    expect(receiptLine(stepReceipt(store.steps.hold!.step, lp))).toBe('SENT ▸ ACCEPTED ▸ MEASURED ▸ CONFIRMED')
    store.destroy()
  })

  it('takes the box’s refusal into the last slot', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(MORNING)
    const site = await streamingSite(new SimBox({ now: () => Date.now() }))
    const store = new CarStore(site)
    await settle(store.load())
    const away = store.loadpoints.points[0]!
    expect(away.pluggedIn).toBe(false)
    await settle(store.setLevel(away, null, 60))
    const log = stepReceipt(store.steps.level!.step, away)
    expect(receiptLine(log)).toBe('SENT ▸ ACCEPTED ▸ REFUSED')
    expect(log.refused).toBe('Plug the car in first. FTW takes a level only while the car is plugged in.')
    store.destroy()
  })

  it('runs Charge now at the speed chosen here, and moves a running one at once', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const site = await streamingSite(new SimBox({ now: () => Date.now() }))
    const store = new CarStore(site)
    await settle(store.load())
    const lp = store.loadpoints.points[0]!
    const sent = vi.spyOn(site, 'command')

    // Not holding: the speed waits for the next Charge now.
    await settle(store.setSpeed(lp, 10))
    expect(sent).not.toHaveBeenCalled()
    expect(store.speed(lp)).toBe(10)
    await settle(store.hold(lp, 'chargeNow'))
    expect(sent.mock.calls[0]?.[0]).toBe(OP_LOADPOINT_HOLD)
    expect(sent.mock.calls[0]?.[1]).toMatchObject({ id: 'carport', power_w: 6_900, hold_s: 0, phase_mode: '3p' })

    // Holding: letting go sends the same hold at the new power.
    const holding = store.loadpoints.points[0]!
    await settle(store.setSpeed(holding, 12))
    expect(sent.mock.calls[1]?.[1]).toMatchObject({ id: 'carport', power_w: 8_280 })
    store.destroy()
  })

  it('saves the goal with one PUT, the household clock beside the UTC minute', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const site = await streamingSite(new SimBox({ now: () => Date.now() }))
    const store = new CarStore(site)
    await settle(store.load())
    const lp = store.loadpoints.points[0]!
    const api = vi.spyOn(site, 'api')
    await settle(store.saveGoal(lp, null, 80, 7 * 60, true, 0b0011111))
    const put = api.mock.calls.find(([req]) => req.method === 'PUT')![0]
    expect(put.path).toBe('/api/loadpoints/carport/schedule')
    expect(JSON.parse(new TextDecoder().decode(put.body!))).toMatchObject({ soc: 0.8, time_of_day_min: 420, recurring: true, days: 31 })
    expect(store.goalSave).toEqual({ kind: 'saved' })
    expect(store.schedule(store.loadpoints.points[0]!, null)).toMatchObject({ socPct: 80, timeOfDayMin: 420, days: 31 })

    // Checked before anything is sent.
    await store.saveGoal(lp, null, 80, 7 * 60, true, 0)
    expect(store.goalSave).toEqual({ kind: 'failed', help: 'Choose at least one day.' })
    store.destroy()
  })
})

describe('a box that keeps cars (der.car)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const CAR = {
    id: '0123456789abcdef0123456789abcdef',
    name: 'Model Y',
    capacity_wh: 75_000,
    soc_permille: 200,
    soc_source: 'assumed',
    energy_since_wh: 0,
    soc_estimate: true,
    goal: { target_permille: 800, ready_by_min: 420, days: 31, finish_at_limit: false },
    surplus_only: false,
  }

  /** The sim as a box that keeps one car, on its charger. */
  async function carBox(): Promise<{ site: SiteStore; store: CarStore; sent: ReturnType<typeof vi.fn> }> {
    const box = new SimBox({ now: () => Date.now() })
    const serve = box.api.serve.bind(box.api)
    vi.spyOn(box.api, 'serve').mockImplementation((req) => {
      if (req.path === '/api/cars') {
        return { status: 200, contentType: 'application/json', body: wireBytes(new TextEncoder().encode(JSON.stringify({ cars: [CAR], removed: [] }))) }
      }
      const answer = serve(req)
      if (req.path === '/api/loadpoints' && 'body' in answer) {
        const wire = JSON.parse(new TextDecoder().decode(answer.body))
        wire.loadpoints[0].car_id = CAR.id
        wire.loadpoints[0].session = 's1'
        wire.loadpoints[0].car_identified_by = 'only'
        return { ...answer, body: wireBytes(new TextEncoder().encode(JSON.stringify(wire))) }
      }
      return answer
    })
    const site = await streamingSite(box)
    vi.spyOn(CarStore.prototype, 'keepsCars', 'get').mockReturnValue(true)
    const sent = vi.fn()
    vi.spyOn(site, 'command').mockImplementation(async (op: string, args: Record<string, unknown>, _g, onAck?: () => void): Promise<CmdResult> => {
      sent(op, args)
      onAck?.()
      return { cmdId: 'c', state: 'applied', observed: { value: 1, src: 'core', uptimeMs: 0 } }
    })
    const store = new CarStore(site)
    await settle(store.load())
    return { site, store, sent }
  }

  it('draws the car before the charger: its name, its level and its goal', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const { store } = await carBox()
    const lp = store.loadpoints.points[0]!
    const car = store.carOn(lp)!
    expect(car.name).toBe('Model Y')
    expect(store.chargerOf(car)?.id).toBe('carport')
    expect(store.level(lp, car, Date.now())).toMatchObject({ pct: 20, origin: 'assumed' })
    expect(store.schedule(lp, car)).toMatchObject({ socPct: 80, timeOfDayMin: 420, days: 31, recurring: true })
    store.destroy()
  })

  it('sends car.soc.set and car.goal.set, with surplus_only alone for the switch', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const { store, sent } = await carBox()
    const lp = store.loadpoints.points[0]!
    const car = store.carOn(lp)!

    await settle(store.setLevel(lp, car, 60))
    expect(sent).toHaveBeenCalledWith(OP_CAR_SOC_SET, { id: car.id, soc: 0.6 })
    expect(receiptLine(stepReceipt(store.steps.level!.step, lp))).toBe('SENT ▸ ACCEPTED ▸ CONFIRMED')

    await settle(store.setSurplusOnly(lp, car, true))
    expect(sent).toHaveBeenCalledWith(OP_CAR_GOAL_SET, { id: car.id, surplus_only: true })

    await settle(store.saveGoal(lp, car, 90, 6 * 60 + 30, true, 0x7f))
    expect(sent).toHaveBeenCalledWith(OP_CAR_GOAL_SET, { id: car.id, target: 0.9, ready_by_min: 390, days: 127, finish_at_limit: false })
    expect(store.goalSave).toEqual({ kind: 'saved' })

    await settle(store.saveGoal(lp, car, 80, 7 * 60, false, 0x7f))
    expect(sent).toHaveBeenLastCalledWith(OP_CAR_GOAL_SET, { id: car.id, target: 0.8, ready_by_min: 420, days: 0, finish_at_limit: false })

    await settle(store.removeGoal(lp, car))
    expect(sent).toHaveBeenLastCalledWith(OP_CAR_GOAL_SET, { id: car.id, clear: true })
    expect(store.goalSave).toEqual({ kind: 'removed' })
    store.destroy()
  })
})
