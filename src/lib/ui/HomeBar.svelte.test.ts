/* The bar over every tab and the sheet its status line opens, against the
 * simulated box over the loopback, as a person reads them. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/svelte'
import HomeBar from './HomeBar.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'

const NOON = new Date(2026, 6, 15, 12, 0, 0).getTime()

// jsdom has no ResizeObserver; the line measures its room with one. Nothing
// below depends on the width it would report.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function liveHome() {
  vi.useFakeTimers()
  vi.setSystemTime(NOON)
  const box = new SimBox({ now: () => Date.now() })
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(20)
  box.tick(1_000)
  await vi.advanceTimersByTimeAsync(50)
  return { box, site }
}

const line = () => screen.getByRole('button', { name: /^Status: / })
const said = () => line().getAttribute('aria-label')

describe('the bar', () => {
  it('says the title and whether this is now, with no seconds and no carrier', async () => {
    const { site } = await liveHome()
    render(HomeBar, { props: { site, title: 'Home' } })
    expect(screen.getByRole('heading', { name: 'Home' })).toBeTruthy()
    expect(said()).toBe('Status: LIVE · FTW IN CONTROL')
    expect(line().querySelector('[data-lit]')?.getAttribute('data-lit')).toBe('true')
    expect(document.body.textContent).not.toMatch(/relay|Cloud|\d+\s?s\b/)
    site.destroy()
  })

  /* A page pushed over a tab, the price, has the way back beside its title,
   * as the iPhone's navigation bar. A tab has none. */
  it('draws the way back on a page, and only there', () => {
    const site = new SiteStore('test')
    const back = vi.fn()
    const { unmount } = render(HomeBar, { props: { site, title: 'Electricity price', back } })
    screen.getByRole('button', { name: 'Back' }).click()
    expect(back).toHaveBeenCalledOnce()
    unmount()
    render(HomeBar, { props: { site, title: 'Home' } })
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
    site.destroy()
  })

  it('says CONNECTING… and a hollow ring before anything is on screen', () => {
    const site = new SiteStore('test')
    render(HomeBar, { props: { site, title: 'Home' } })
    expect(said()).toBe('Status: CONNECTING…')
    expect(line().querySelector('[data-lit]')?.getAttribute('data-lit')).toBe('false')
    site.destroy()
  })

  it('says a simulated home is one', async () => {
    const { site } = await liveHome()
    render(HomeBar, { props: { site, title: 'Demo home', demo: true } })
    expect(said()).toBe('Status: DEMO · SIMULATED HOME')
    site.destroy()
  })
})

describe('"Are we in control?"', () => {
  it('opens on a tap, in the iPhone order, with what light means', async () => {
    const { site } = await liveHome()
    render(HomeBar, { props: { site, title: 'Home' } })
    // The sheet is its own chunk, loaded on the tap.
    vi.useRealTimers()
    line().click()
    const sheet = await screen.findByRole('dialog')
    expect(sheet.getAttribute('aria-label')).toBe('Are we in control?')
    const text = () => (sheet.textContent ?? '').replace(/\s+/g, ' ')
    expect(text()).toMatch(/Readings\s?Live via encrypted relay|Readings\s?Live, encrypted via FTW Cloud/)
    expect(text()).toContain('Lit: read just now.')
    expect(text()).toContain('Grey: the last reading.')
    expect(text()).toContain('Pale: the plan.')
    // The answer comes before the legend, the legend before the devices that are well.
    expect(text().indexOf('Readings')).toBeLessThan(text().indexOf('Light means live'))
    site.destroy()
  })

  it('holds what to do when the box is out of reach, and the app older than the box', async () => {
    const site = new SiteStore('test')
    site.session = { ...site.session, needsUpdate: true }
    const retry = vi.fn()
    const wayBack = vi.fn()
    render(HomeBar, { props: { site, title: 'Home', connectHelp: 'This device has no key for that home.', retry, wayBack } })
    expect(said()).toBe("Status: CAN'T REACH THE BOX ›")
    line().click()
    const back = await screen.findByRole('button', { name: 'Get this phone back in' })
    expect(document.body.textContent).toContain('This device has no key for that home.')
    expect(document.body.textContent).toContain('This app is older than your box. Some things are hidden until it updates.')
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(retry).toHaveBeenCalledOnce()
    back.click()
    expect(wayBack).toHaveBeenCalledOnce()
    site.destroy()
  })
})
