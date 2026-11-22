import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/svelte'
import NowOutlook from './NowOutlook.svelte'
import { priceShown } from '$lib/state/price-shown.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'

/* The plan at the foot of Now, against the simulated box: the strip with its
 * price, the figures of a pass a tap chooses, the line that says what the
 * box does when it is not the plan, and the reads it makes to draw it. */

// jsdom lays nothing out; the strip needs a width to place its passes.
let width: PropertyDescriptor | undefined
beforeEach(() => {
  width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 360 })
})
afterEach(() => {
  cleanup()
  if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const AFTERNOON = Date.UTC(2026, 6, 15, 9, 0)

async function streaming(): Promise<SiteStore> {
  vi.useFakeTimers()
  vi.setSystemTime(AFTERNOON)
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(new SimBox({ now: () => Date.now() }), { latencyMs: 5 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(10)
  return site
}

const strip = () => document.querySelector('.strip')!

async function settle(): Promise<void> {
  for (let i = 0; i < 100 && !/ÖRE NOW/.test(strip()?.textContent ?? ''); i++) await vi.advanceTimersByTimeAsync(20)
  await vi.advanceTimersByTimeAsync(200)
}

it('draws the next twelve hours with the price now, which opens the price, and the strip opens the plan', async () => {
  const site = await streaming()
  render(NowOutlook, { props: { site, status: null } })
  await settle()

  const head = strip().querySelector('.head')!.textContent!.replace(/\s+/g, ' ')
  expect(head).toMatch(/^NEXT 12 H · TOTAL INCL\. VAT \d+ ÖRE NOW ›$/)
  expect(strip().querySelector<HTMLAnchorElement>('.price')!.getAttribute('href')).toBe('#/price')
  expect(strip().querySelector<HTMLAnchorElement>('.open')!.getAttribute('href')).toBe('#/plan')
  // Bars from zero, the price now as a dashed line, and the hours.
  expect(strip().querySelectorAll('svg path').length).toBeGreaterThan(0)
  expect(strip().querySelector('line[stroke-dasharray]')).not.toBeNull()
  expect(strip().querySelectorAll('text.axis').length).toBeGreaterThan(2)
  // What the colours mean.
  expect(strip().querySelector('.legend')!.textContent).toMatch(/discharging.*charging/)
  // Never a raw minus sign.
  expect(strip().textContent).not.toMatch(/-\d/)
})

/* Settings › Price shown: the header names the price the bars draw, and the
 * figure is that price. */
it('shows the price this device chose, under its name', async () => {
  priceShown.setFees(false)
  priceShown.setVat(false)
  try {
    const site = await streaming()
    render(NowOutlook, { props: { site, status: null } })
    await settle()
    const head = strip().querySelector('.head')!.textContent!.replace(/\s+/g, ' ')
    expect(head).toMatch(/^NEXT 12 H · SPOT EXCL\. VAT \d+ ÖRE NOW ›$/)
    const spot = Number(/(\d+) ÖRE NOW/.exec(head)![1])
    const asked = site.prices({ fromMs: Date.now() - 3_600_000, toMs: Date.now() + 3_600_000 })
    await vi.advanceTimersByTimeAsync(50)
    const wire = await asked
    const now = wire.slots.find((x) => Date.now() >= x.startMs && Date.now() < x.startMs + x.durationMs)!
    expect(spot).toBe(Math.round(now.spotMinor))
  } finally {
    priceShown.setFees(true)
    priceShown.setVat(true)
  }
})

it('opens on the battery’s run and shows the figures of the pass a tap chooses', async () => {
  const site = await streaming()
  render(NowOutlook, { props: { site, status: null } })
  await settle()

  const passes = [...strip().querySelectorAll<HTMLButtonElement>('button.pass')]
  expect(passes.length).toBeGreaterThan(1)
  const titles = () => [...strip().querySelectorAll('.figure .title')].map((t) => t.textContent)
  expect(titles()[0]).toBe('BATTERY')
  expect(titles()).toHaveLength(3)

  const other = passes.find((p) => p.getAttribute('aria-pressed') === 'false')!
  other.click()
  await vi.advanceTimersByTimeAsync(20)
  expect(other.getAttribute('aria-pressed')).toBe('true')
  expect(strip().querySelector('.figures')!.getAttribute('aria-label')).toBe(other.getAttribute('aria-label'))
})

it('says what the box does when that is not the plan', async () => {
  const site = await streaming()
  const offPlan = {
    status: 'off_plan', why: 'less_solar', battery_w: -1231, planned_battery_w: 2595,
    pv_w: -1392, planned_pv_w: -3814, load_w: 1230, planned_load_w: 1219, ev_w: 0, planned_ev_w: 0,
  }
  render(NowOutlook, { props: { site, status: { plan_now: offPlan } as never, statusFresh: true } })
  await settle()

  expect(strip().querySelector('.sentence')!.textContent).toMatch(/^Discharging 1\.2 kW\. The plan said: charge 2\.6 kW\./)
  expect(strip().querySelector('.figures')).toBeNull()
})

it('reads the planner’s document only for what the plan and the chargers leave out', async () => {
  async function paths(inline: boolean): Promise<string[]> {
    const site = await streaming()
    const seen: string[] = []
    const api = site.api.bind(site)
    vi.spyOn(site, 'api').mockImplementation(async (req) => {
      seen.push(req.path)
      const res = await api(req)
      if (!inline || req.path !== '/api/loadpoints') return res
      const body = JSON.parse(new TextDecoder().decode(res.body)) as { loadpoints: Record<string, unknown>[] }
      body.loadpoints = body.loadpoints.map((lp) => ({ ...lp, plan_windows: [] }))
      return { ...res, body: new TextEncoder().encode(JSON.stringify(body)) }
    })
    const view = render(NowOutlook, { props: { site, status: null } })
    await settle()
    view.unmount()
    site.destroy()
    return seen
  }

  // The simulator's chargers send no windows of their own.
  const older = await paths(false)
  expect(older).toContain('/api/loadpoints')
  expect(older).toContain('/api/mpc/plan')
  // A current box sends the level on its plan and the windows with its chargers.
  const current = await paths(true)
  expect(current).toContain('/api/loadpoints')
  expect(current).not.toContain('/api/mpc/plan')
})
