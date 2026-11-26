/* The car page over a real wire: a Session, a SimBox with its car on the
 * cable, the clock held inside the simulated evening. What the iPhone's car
 * view shows, and each command with its receipt. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/svelte'
import Car from './Car.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { SIM_ZOE, twoCars, type SimCar } from '$lib/sim/cars'
import { OP_CAR_GOAL_SET, OP_LOADPOINT_HOLD, OP_LOADPOINT_SOC_SET, OP_SESSION_CAR_SET } from '$lib/protocol/messages'

vi.mock('$lib/identity/stepup', () => ({
  stepUp: vi.fn(async () => 'done'),
  stepUpHelp: () => 'Your passkey did not answer. Nothing was changed.',
}))

const CHARGING_EVENING = Date.UTC(2026, 6, 15, 18, 30, 0)

// jsdom has no ResizeObserver, and the car's timeline measures its own box.
// Nothing here needs it to fire: the chart's size is not what is tested.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

async function open(cars?: SimCar[], hash = ''): Promise<{ site: SiteStore; box: SimBox }> {
  history.replaceState(null, '', `/${hash}`)
  const box = new SimBox({ now: () => Date.now(), ...(cars ? { cars } : {}) })
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 5 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(10)
  render(Car, { props: { site } })
  for (let i = 0; i < 100 && !document.querySelector('[data-testid="car-goal"], [data-testid="car-which"]'); i++) {
    box.tick(50)
    await vi.advanceTimersByTimeAsync(50)
  }
  return { site, box }
}

const text = (sel: string) => document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const button = (name: RegExp) => [...document.querySelectorAll('button')].find((b) => name.test(b.textContent ?? '') || name.test(b.getAttribute('aria-label') ?? ''))!

describe('the car page', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('shows the level in a ring, the goal, and the bar with the plan chosen', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const { site } = await open()

    expect(text('[data-testid="car-level"]')).toBe('≈ 42 %')
    expect(text('[data-testid="car-origin"]')).toBe('estimated')
    expect(text('[data-testid="car-goal"]')).toMatch(/^\d+ % by \d\d:\d\d /)
    expect(document.body.textContent).toContain('Charging at 7.')
    // The bar: one three-way control, the box's choice in ink.
    expect(button(/^\s*Plan\s*$/).getAttribute('aria-pressed')).toBe('true')
    expect(button(/Charge now/).getAttribute('aria-pressed')).toBe('false')
    expect(document.body.textContent).toContain('Runs until you go back to the plan or unplug.')
    // The iPhone's words, shortened.
    const all = document.body.textContent ?? ''
    expect(all).toContain('Charging speed')
    expect(all).toContain('Home battery')
    expect(all).not.toMatch(/Pause charging|Charging current|house battery|Solar timing/)
    site.destroy()
  })

  it('sends a level at once and lights its receipt', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const { site } = await open()
    const sent = vi.spyOn(site, 'command')

    button(/^\s*60\s%\s*$/).click()
    await vi.advanceTimersByTimeAsync(10)
    expect(sent.mock.calls[0]?.[0]).toBe(OP_LOADPOINT_SOC_SET)
    expect(document.querySelector('.log')?.getAttribute('aria-label')).toBe('SENT ▸ ACCEPTED ▸ CONFIRMED')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(document.querySelector('[data-slot="confirmed"]')?.getAttribute('data-state')).toBe('lit')
    expect(document.body.textContent).toMatch(/FTW now plans from 60\s%\./)
    site.destroy()
  })

  it('sends Charge now from the bar, and the box\u2019s choice moves to it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const { site, box } = await open()
    const sent = vi.spyOn(site, 'command')

    button(/Charge now/).click()
    await vi.advanceTimersByTimeAsync(10)
    expect(sent.mock.calls[0]?.[0]).toBe(OP_LOADPOINT_HOLD)
    for (let i = 0; i < 40; i++) {
      box.tick(50)
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(button(/Charge now/).getAttribute('aria-pressed')).toBe('true')
    expect(document.body.textContent).toMatch(/CONFIRMED/)
    site.destroy()
  })

  it('opens the goal from the goal row and saves it with one Save', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const { site } = await open()
    const api = vi.spyOn(site, 'api')

    ;(document.querySelector('[data-testid="car-goal"]')!.closest('button') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(10)
    const sheet = document.querySelector('[role="dialog"][aria-label="Goal"]')!
    expect(sheet).not.toBeNull()
    // Nothing goes to the box before Save.
    ;[...sheet.querySelectorAll('button')].find((b) => /Weekends/.test(b.textContent ?? ''))!.click()
    await vi.advanceTimersByTimeAsync(10)
    expect(api.mock.calls.some(([req]) => req.method === 'PUT')).toBe(false)
    expect(sheet.textContent).toMatch(/on weekends/)

    ;[...sheet.querySelectorAll('button')].find((b) => /^\s*Save\s*$/.test(b.textContent ?? ''))!.click()
    await vi.advanceTimersByTimeAsync(1_000)
    const put = api.mock.calls.find(([req]) => req.method === 'PUT')![0]
    expect(JSON.parse(new TextDecoder().decode(put.body!))).toMatchObject({ recurring: true, days: 0b1100000 })
    expect(document.querySelector('[role="dialog"][aria-label="Goal"]')).toBeNull()
    expect(text('[data-testid="car-goal"]')).toMatch(/on weekends$/)
    site.destroy()
  })

  it('with two cars, the name is a menu of them, and a car that is away is one tap from its goal', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const { site } = await open(twoCars(Date.now()))

    expect(text('[data-testid="car-name"]')).toBe('Model Y')
    expect(text('[data-testid="car-level"]')).toBe('72 %')
    expect(text('[data-testid="car-origin"]')).toBe('from the car · just now')
    // The car on the one timeline, under the goal.
    expect(document.querySelector('[aria-label="Plan"] [role="slider"]')).not.toBeNull()

    ;(document.querySelector('[data-testid="car-name"]') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(10)
    const items = [...document.querySelectorAll('[role="menuitemradio"]')]
    expect(items.map((b) => b.textContent?.trim())).toEqual(['Model Y', 'Zoe'])
    expect(items.map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    ;(items[1] as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(10)

    expect(text('[data-testid="car-name"]')).toBe('Zoe')
    expect(location.hash).toBe(`#/car?car=${SIM_ZOE}`)
    expect(document.body.textContent).toContain('Not plugged in')
    // Away, so no timeline and no bar: its goal and its level are what it has.
    expect(document.querySelector('[aria-label="Plan"] [role="slider"]')).toBeNull()
    const sent = vi.spyOn(site, 'command')
    button(/^\s*Use 80/).click()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent.mock.calls[0]?.[0]).toBe(OP_CAR_GOAL_SET)
    expect(sent.mock.calls[0]?.[1]).toMatchObject({ id: SIM_ZOE, target: 0.8, ready_by_min: 420 })
    expect(text('[data-testid="car-goal"]')).toBe('80 % by 07:00 on weekdays')
    site.destroy()
  })

  it('asks "Which car?" for a plug-in the box cannot name, and one tap names it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(CHARGING_EVENING)
    const { site } = await open(twoCars(Date.now()).map((c) => ({ ...c, sources: [] })), '#/car?charger=carport')

    const which = document.querySelector('[data-testid="car-which"]')!
    expect(which.textContent).toContain('Which car is on Easee?')
    expect([...which.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Model Y', 'Zoe', 'None of these'])
    expect(text('[data-testid="car-level"]')).toBe('—')

    const sent = vi.spyOn(site, 'command')
    ;[...which.querySelectorAll('button')].find((b) => /Model Y/.test(b.textContent ?? ''))!.click()
    await vi.advanceTimersByTimeAsync(10)
    expect(sent.mock.calls[0]?.[0]).toBe(OP_SESSION_CAR_SET)
    await vi.advanceTimersByTimeAsync(1_000)
    // The car named, on its own page, with the tap's receipt under the charger.
    expect(document.querySelector('[data-testid="car-which"]')).toBeNull()
    expect(text('[data-testid="car-name"]')).toBe('Model Y')
    expect(document.body.textContent).toContain('FTW now plans for Model Y.')
    expect(document.querySelector('.named .log')?.getAttribute('aria-label')).toBe('SENT ▸ ACCEPTED ▸ CONFIRMED')
    site.destroy()
  })
})
