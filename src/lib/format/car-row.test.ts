import { describe, it, expect } from 'vitest'
import { carActions, carRowLine, dayPhrase } from './car-row'
import { toLoadpoint, type WireLoadpoint } from './ev'

const lp = (w: WireLoadpoint) => toLoadpoint({ id: 'garage', ...w })
const goal = { soc: 0.8, time_of_day_min: 7 * 60, time_of_day_min_utc: 6 * 60, recurring: true, days: 0b0011111 }

describe('the car under the ring', () => {
  it("says the goal and the level FTW assumes, as the iPhone's demo does", () => {
    const line = carRowLine([lp({ plugged_in: true, current_soc: 0.2, soc_source: 'assumed', schedule: goal })])
    expect(line).toEqual({
      title: 'Car · 80 % by 07:00 on weekdays',
      detail: '≈ 20 % · assumed at plug-in',
      guessed: true,
      plugged: true,
      loadpointId: 'garage',
    })
  })

  it("says the car's own reading plainly, and an estimate with ≈", () => {
    expect(carRowLine([lp({ plugged_in: true, current_soc: 0.64, soc_source: 'vehicle' })])?.detail).toBe('64 % · from the car')
    expect(carRowLine([lp({ plugged_in: true, current_soc: 0.64, soc_source: 'vehicle' })])?.guessed).toBe(false)
    expect(carRowLine([lp({ plugged_in: true, current_soc: 0.5, soc_source: 'inferred' })])?.detail).toBe('≈ 50 % · estimated')
    expect(carRowLine([lp({ plugged_in: true, current_soc: 0.9, soc_source: 'completed' })])?.detail).toBe('≈ 90 % · not confirmed')
  })

  it('says what it does not know rather than inventing a level', () => {
    expect(carRowLine([lp({ plugged_in: true, soc_source: 'vehicle' })])?.detail).toBe('Level unknown')
    expect(carRowLine([lp({ plugged_in: false })])).toMatchObject({ title: 'Car · No goal', detail: 'Not plugged in', plugged: false })
    // An assumed level the box did not number is the iPhone's 20 %.
    expect(carRowLine([lp({ plugged_in: true, soc_source: 'assumed' })])?.detail).toBe('≈ 20 % · assumed at plug-in')
    expect(carRowLine([])).toBeNull()
  })

  it('takes the charger with a car in it', () => {
    const empty = toLoadpoint({ id: 'drive', plugged_in: false })
    const full = toLoadpoint({ id: 'garage', plugged_in: true, current_soc: 0.4, soc_source: 'vehicle' })
    expect(carRowLine([empty, full])?.loadpointId).toBe('garage')
    expect(carRowLine([empty])?.loadpointId).toBe('drive')
  })

  it('says the days as a person does', () => {
    expect(dayPhrase(0, true)).toBe('every day')
    expect(dayPhrase(0x7f, true)).toBe('every day')
    expect(dayPhrase(0b1100000, true)).toBe('on weekends')
    expect(dayPhrase(0b0000101, true)).toBe('on Mon, Wed')
    expect(dayPhrase(0b0011111, false)).toBe('once')
  })
})

describe("the car's long-press menu", () => {
  it('offers only what would change something', () => {
    expect(carActions(lp({ plugged_in: false }))).toBeNull()
    expect(carActions(undefined)).toBeNull()
    // On the plan: charge now or pause; nothing to go back to.
    expect(carActions(lp({ plugged_in: true }))).toEqual({ chargeNow: true, pause: true, backToPlan: false })
    // Charging now: pause or back to the plan.
    expect(carActions(lp({ plugged_in: true, manual_active: true, manual_charge_w: 7_000 }))).toEqual({ chargeNow: false, pause: true, backToPlan: true })
    // Paused: charge now or back to the plan.
    expect(carActions(lp({ plugged_in: true, manual_active: true, manual_charge_w: 0 }))).toEqual({ chargeNow: true, pause: false, backToPlan: true })
  })
})
