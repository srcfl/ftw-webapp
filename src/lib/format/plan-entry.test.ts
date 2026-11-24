import { describe, expect, it } from 'vitest'
import { carPlans, chargesAgain, daylightFrom, forecastFromMpc, livePlanEntry, mpcActions } from './plan-entry'
import type { Plan } from '$lib/protocol/messages'

/* The plan as the strip draws it, assembled as the iPhone's PlanShare does:
 * the battery from the session's plan, its level from the plan or else the
 * planner's document, each car's windows with its goal, and the prices. */

const T0 = Date.UTC(2026, 9, 12, 18, 0)
const Q = 900_000

function plan(slots: Partial<Plan['slots'][number]>[], extra: Partial<Plan> = {}): Plan {
  return {
    rev: 1,
    uptimeMs: 0,
    stale: false,
    ceilingW: null,
    slots: slots.map((s, i) => ({ startMs: T0 + i * Q, durationMs: Q, batteryW: 0, gridW: 0, priceMinor: null, reason: 'idle', ...s })),
    ...extra,
  }
}

const action = (i: number, extra: Record<string, unknown> = {}) => ({ slot_start_ms: T0 + i * Q, slot_len_min: 15, ...extra })

describe('the planner’s document', () => {
  it('gives the sun, the home and the level per slot', () => {
    const f = forecastFromMpc(mpcActions({ plan: { actions: [
      action(0, { execution_start_ms: T0 + 120_000, forecast_pv_w: -1_200, forecast_load_w: 640, soc: 0.62, price_ore: 93 }),
      action(1, { pv_w: 800, load_w: -5, soc: 1.4 }),
      { slot_len_min: 15 },
    ] } }))
    expect(f).toEqual([
      { startMs: T0 + 120_000, durationMs: Q - 120_000, pvW: 1_200, loadW: 640, priceMinor: 93, levelPct: 62 },
      { startMs: T0 + Q, durationMs: Q, pvW: 800, loadW: 0, priceMinor: null, levelPct: null },
    ])
    expect(mpcActions(null)).toEqual([])
    expect(mpcActions({ plan: {} })).toEqual([])
  })

  it('draws the sun only where the forecast expects it, as one run', () => {
    const f = forecastFromMpc([action(0, { forecast_pv_w: 0 }), action(1, { forecast_pv_w: 400 }), action(2, { forecast_pv_w: 900 }), action(3, { forecast_pv_w: 5 })])
    const d = daylightFrom(f)!
    expect(d.covered).toEqual({ fromMs: T0, toMs: T0 + 4 * Q })
    expect(d.sun).toEqual([{ fromMs: T0 + Q, toMs: T0 + 3 * Q }])
    expect(d.power.map((p) => p.w)).toEqual([400, 900])
    expect(daylightFrom([])).toBeNull()
  })
})

describe('the cars', () => {
  const lp = (extra: Record<string, unknown>) => ({ id: 'carport', plugged_in: true, target_soc: 0.8, ...extra })

  it('take the windows the charger reports, with its goal and deadline', () => {
    const [car] = carPlans([lp({
      plan_windows: [{ start_ms: T0 + Q, end_ms: T0 + 3 * Q, wh: 4_000 }, { start_ms: 1, end_ms: 0, wh: 1 }],
      target_time: '2026-10-13T05:00:00Z',
    })], [])
    expect(car).toEqual({
      id: 'carport',
      windows: [{ fromMs: T0 + Q, toMs: T0 + 3 * Q, energyWh: 4_000 }],
      targetPct: 80,
      goalMs: Date.UTC(2026, 9, 13, 5, 0),
    })
  })

  it('take the planner’s slots from a box older than inline windows', () => {
    const actions = [action(0), action(1, { loadpoint_power_w: { carport: 7_200 } }), action(2, { loadpoint_power_w: { carport: 7_200 } })]
    const [car] = carPlans([lp({ target_soc: 0, schedule: { soc: 0.9, time_of_day_min_utc: 300 } })], actions)
    expect(car!.windows).toEqual([{ fromMs: T0 + Q, toMs: T0 + 3 * Q, energyWh: null }])
    // The schedule's goal stands in when the charger names none.
    expect(car!.targetPct).toBe(90)
    expect(car!.goalMs).toBeNull()
  })

  it('show no windows while the box is making a new plan', () => {
    const actions = [action(0, { loadpoint_power_w: { carport: 7_200 } })]
    expect(carPlans([lp({ plan_pending: true, plan_outdated: true, plan_windows: [{ start_ms: T0, end_ms: T0 + Q, wh: 1 }] })], actions)[0]!.windows).toEqual([])
    expect(carPlans([lp({ plan_outdated: true })], actions)[0]!.windows).toEqual([])
  })
})

describe('the plan as the strip holds it', () => {
  it('takes the level from the plan, else from the planner’s document', () => {
    const p = plan([{ batteryW: -2_000, gridW: -1_500, socPermille: 615 }, { batteryW: -2_000 }, { batteryW: 50 }])
    const forecast = forecastFromMpc([action(1, { soc: 0.5 })])
    const entry = livePlanEntry({ plan: p, forecast })
    expect(entry.battery!.map((s) => s.levelPct)).toEqual([61.5, 50, null])
    expect(entry.battery![0]!.gridW).toBe(-1_500)
    expect(entry.boxStale).toBe(false)
  })

  it('takes the prices from the price window, else from the plan', () => {
    const p = plan([{ priceMinor: 93 }, { priceMinor: null }])
    expect(livePlanEntry({ plan: p }).prices).toEqual([{ startMs: T0, durationMs: Q, spotMinor: 93, totalMinor: 93 }])
    const window = [{ startMs: T0, durationMs: 3_600_000, spotMinor: 40, totalMinor: 120 }]
    expect(livePlanEntry({ plan: p, prices: window, currency: 'EUR' })).toMatchObject({ prices: window, currency: 'EUR' })
  })

  it('gives each car window its goal, the last one where the car gets there', () => {
    const entry = livePlanEntry({
      plan: null,
      cars: [{ id: 'carport', targetPct: 80, goalMs: T0 + 40 * Q, windows: [
        { fromMs: T0, toMs: T0 + Q, energyWh: 2_000 },
        { fromMs: T0 + 8 * Q, toMs: T0 + 12 * Q, energyWh: 8_000 },
      ] }],
    })
    expect(entry.battery).toBeNull()
    expect(entry.charges.map((c) => [c.targetPct, c.goalMs])).toEqual([[80, T0 + 40 * Q], [80, T0 + 40 * Q]])
    expect(entry.charges.map((c) => chargesAgain(entry, c))).toEqual([true, false])
  })

  it('says a plan the box could not make', () => {
    expect(livePlanEntry({ plan: plan([], { stale: true }) }).boxStale).toBe(true)
  })
})
