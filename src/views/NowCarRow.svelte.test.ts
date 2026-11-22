/* Now's car row on a box that keeps cars: the car on the charger, else the
 * first, into that car's own page; and a charger that asks which car is on
 * it takes the row. Over a real wire, against the simulated box's cars. */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/svelte'
import NowCarRow from './NowCarRow.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { SIM_MODEL_Y, SIM_ZOE, twoCars, type SimCar } from '$lib/sim/cars'

/** Half past six in the evening UTC: the cable is in. */
const EVENING = Date.UTC(2026, 10, 22, 18, 30, 0)
/** Ten in the morning UTC: both cars are away. */
const MORNING = Date.UTC(2026, 10, 22, 10, 0, 0)

async function open(cars: SimCar[]): Promise<{ site: SiteStore; onopen: ReturnType<typeof vi.fn> }> {
  const box = new SimBox({ now: () => Date.now(), cars })
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 5 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(10)
  const onopen = vi.fn()
  render(NowCarRow, { props: { site, live: true, onopen } })
  for (let i = 0; i < 200 && /^Car\b/.test(row()?.getAttribute('aria-label') ?? 'Car'); i++) await vi.advanceTimersByTimeAsync(20)
  return { site, onopen }
}

const row = () => document.querySelector<HTMLButtonElement>('button.car')
const said = () => row()?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

describe("Now's car row on a box that keeps cars", () => {
  // The row loads its words in a later chunk. Loaded here first, so a fake
  // clock does not run out before the module system has answered.
  beforeAll(async () => {
    await Promise.all([import('$lib/format/cars'), import('$lib/state/cars-read'), import('$lib/format/car-row'), import('$lib/state/charging-watch')])
  })

  afterEach(() => {
    document.body.replaceChildren()
    history.replaceState(null, '', '/')
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('shows the car on the charger, with its goal and level, and opens its own page', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { site, onopen } = await open(twoCars(Date.now()))
    expect(said()).toBe('Model Y · 80 % by 07:00 every day 72 % · from the car · just now')
    row()!.click()
    expect(location.hash).toBe(`#/car?car=${SIM_MODEL_Y}`)
    expect(onopen).not.toHaveBeenCalled()
    site.destroy()
  })

  it('with every cable out, shows the first car with its last level', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(MORNING)
    const { site } = await open([...twoCars(Date.now())].reverse())
    expect(said()).toBe('Zoe 45 % · set by hand · 3 h ago')
    row()!.click()
    expect(location.hash).toBe(`#/car?car=${SIM_ZOE}`)
    site.destroy()
  })

  it('asks which car while the charger asks, into the charger', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(EVENING)
    const { site } = await open(twoCars(Date.now()).map((c) => ({ ...c, sources: [] })))
    expect(said()).toBe('Which car? On Easee')
    row()!.click()
    expect(location.hash).toBe('#/car?charger=carport')
    site.destroy()
  })
})
