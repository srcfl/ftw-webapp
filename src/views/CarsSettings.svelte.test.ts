/* Settings › Cars over a real wire: the list, a car's page with its goal,
 * name, size and sources, adding and removing with the iPhone's words, and
 * what someone who is not the owner sees. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/svelte'
import CarsSettings from './CarsSettings.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { SIM_ZOE, twoCars } from '$lib/sim/cars'
import { OP_CAR_ADD, OP_CAR_REMOVE, OP_CAR_UPDATE, ROLE_VIEWER, type Role } from '$lib/protocol/messages'

const EVENING = Date.UTC(2026, 10, 22, 18, 30, 0)

async function open(hash: string, role?: Role): Promise<{ site: SiteStore; box: SimBox; back: ReturnType<typeof vi.fn> }> {
  history.replaceState(null, '', `/${hash}`)
  const box = new SimBox({ now: () => Date.now(), cars: twoCars(Date.now()), ...(role ? { role } : {}) })
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 5 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(10)
  const back = vi.fn()
  render(CarsSettings, { props: { site, back } })
  await vi.advanceTimersByTimeAsync(500)
  return { site, box, back }
}

const words = () => document.body.textContent?.replace(/\s+/g, ' ') ?? ''
const row = (name: RegExp) =>
  [...document.querySelectorAll<HTMLElement>('a, button, label')].find((b) => name.test(b.textContent ?? ''))!

async function go(hash: string): Promise<void> {
  location.hash = hash
  await vi.advanceTimersByTimeAsync(500)
}

describe('Settings › Cars', () => {
  afterEach(() => {
    document.body.replaceChildren()
    history.replaceState(null, '', '/')
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("lists the owner's cars, each with its level and where it is, and adds one", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { site } = await open('#/settings/cars')
    expect(words()).toMatch(/Model Y 72 % · from the car · just now · On Easee/)
    expect(words()).toMatch(/Zoe 45 % · set by hand · 3 h ago · Not plugged in/)
    // The owner reads no sentence about who may change them.
    expect(words()).not.toContain("Only the home's owner")
    expect(row(/Add a car/).getAttribute('href')).toBe('#/settings/cars/new')

    await go('#/settings/cars/new')
    const name = document.querySelector<HTMLInputElement>('[data-testid="car-add-name"]')!
    name.value = 'ID.4'
    name.dispatchEvent(new Event('input'))
    await vi.advanceTimersByTimeAsync(10)
    const sent = vi.spyOn(site, 'command')
    row(/^\s*Add\s*$/).click()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent.mock.calls[0]?.[0]).toBe(OP_CAR_ADD)
    expect(sent.mock.calls[0]?.[1]).toMatchObject({ name: 'ID.4', capacity_wh: 60_000 })
    expect(location.hash).toBe('#/settings/cars')
    expect(words()).toMatch(/ID\.4 Level unknown · Not plugged in/)
    site.destroy()
  })

  it("opens a car's page with its goal, renames it, binds a source, and removes it after asking", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { site, box } = await open(`#/settings/cars/${SIM_ZOE}`)
    expect(words()).toContain('No goal yet. Without one, FTW only charges from spare solar.')
    expect(document.querySelector<HTMLInputElement>('[data-testid="car-settings-name"]')!.value).toBe('Zoe')
    expect(document.querySelector<HTMLInputElement>('[data-testid="car-settings-kwh"]')!.value).toBe('52')

    // The goal opens the same sheet as the car page, for a car that is away.
    ;(document.querySelector('[data-testid="car-settings-goal"]') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(10)
    expect(document.querySelector('[role="dialog"][aria-label="Goal"]')).not.toBeNull()
    ;[...document.querySelectorAll('[role="dialog"] button')].find((b) => /^\s*Cancel\s*$/.test(b.textContent ?? ''))!.dispatchEvent(new MouseEvent('click'))
    await vi.advanceTimersByTimeAsync(10)

    const sent = vi.spyOn(site, 'command')
    const name = document.querySelector<HTMLInputElement>('[data-testid="car-settings-name"]')!
    name.value = 'Zoe E-Tech'
    name.dispatchEvent(new Event('input'))
    await vi.advanceTimersByTimeAsync(10)
    ;(document.querySelector('[data-testid="car-settings-save"]') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(1_000)
    // Only what changed goes to the box.
    expect(sent.mock.calls[0]).toEqual([OP_CAR_UPDATE, { id: SIM_ZOE, name: 'Zoe E-Tech' }])
    expect(words()).toContain('Saved.')

    row(/^\s*meter\.p1\s*$/).querySelector('input')!.click()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent.mock.calls[1]).toEqual([OP_CAR_UPDATE, { id: SIM_ZOE, sources: ['meter.p1'] }])
    expect(box.cars!.list.find((c) => c.id === SIM_ZOE)!.sources).toEqual(['meter.p1'])

    ;(document.querySelector('[data-testid="car-settings-remove"]') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(10)
    expect(words()).toContain("Remove Zoe E-Tech? FTW forgets the car and its goal. A session on it becomes a visitor's.")
    expect(sent.mock.calls).toHaveLength(2)
    ;(document.querySelector('[data-testid="car-settings-remove-yes"]') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent.mock.calls[2]).toEqual([OP_CAR_REMOVE, { id: SIM_ZOE }])
    expect(location.hash).toBe('#/settings/cars')
    expect(words()).not.toContain('Zoe')
    site.destroy()
  })

  it('lets anyone else read the cars, and says only the owner changes them', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { site } = await open('#/settings/cars', ROLE_VIEWER)
    expect(words()).toContain("Only the home's owner can change the cars.")
    expect(words()).not.toContain('Add a car')
    await go(`#/settings/cars/${SIM_ZOE}`)
    expect(document.querySelector<HTMLInputElement>('[data-testid="car-settings-name"]')!.disabled).toBe(true)
    expect((document.querySelector('[data-testid="car-settings-goal"]') as HTMLButtonElement).disabled).toBe(true)
    expect(document.querySelector('[data-testid="car-settings-remove"]')).toBeNull()
    expect(document.querySelector('[data-testid="car-settings-save"]')).toBeNull()
    site.destroy()
  })
})
