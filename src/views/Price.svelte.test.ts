import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/svelte'
import Price from './Price.svelte'
import { priceShown } from '$lib/state/price-shown.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'

/* The price view against the simulated box: the price now under its name,
 * the choice of price over the chart, and the plan's runs under it. */

// jsdom has no ResizeObserver; the chart's size is not under test here.
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  priceShown.setFees(true)
  priceShown.setVat(true)
  vi.useRealTimers()
})

const MORNING = Date.UTC(2026, 6, 15, 7, 0)

async function streaming(): Promise<SiteStore> {
  vi.useFakeTimers()
  vi.setSystemTime(MORNING)
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(new SimBox({ now: () => Date.now() }), { latencyMs: 5 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(10)
  return site
}

const page = () => document.querySelector('.price-page')!
const text = (sel: string) => page().querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? null

async function settle(): Promise<void> {
  for (let i = 0; i < 100 && !page()?.querySelector('.figure'); i++) await vi.advanceTimersByTimeAsync(20)
  await vi.advanceTimersByTimeAsync(300)
}

it('says it is reading until the box answers', async () => {
  vi.useFakeTimers()
  render(Price, { props: { site: new SiteStore('test') } })
  expect(text('.reading')).toBe('Reading the prices from your box…')
})

it('shows the price now under its name, and the plan at these prices', async () => {
  const site = await streaming()
  render(Price, { props: { site } })
  await settle()

  expect(text('.figure')).toMatch(/^\d+(\.\d)?$/)
  expect(text('.unit')).toBe('öre/kWh')
  expect(text('.word')).toBe('Now · SE4')
  expect(text('.choice-button')).toBe('TOTAL INCL. VAT')
  // A line per run, in the colour of the bars it names.
  const runs = [...page().querySelectorAll<HTMLElement>('.runs p')]
  expect(runs.length).toBeGreaterThan(0)
  for (const r of runs) {
    expect(r.textContent).toMatch(/^(CHARGES|DISCHARGES) .+ AT \d+(–\d+)? ÖRE$/)
    expect(r.style.color).toMatch(/var\(--energy-/)
  }
  expect(page().textContent).not.toMatch(/-\d/)
  // Opened from Now, nothing has moved: no way back to today to offer.
  expect(page().querySelector('.today')).toBeNull()
})

it('changes the price shown from the menu over the chart', async () => {
  const site = await streaming()
  render(Price, { props: { site } })
  await settle()
  const total = Number(text('.figure'))

  page().querySelector<HTMLButtonElement>('.choice-button')!.click()
  await vi.advanceTimersByTimeAsync(20)
  const items = [...page().querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')]
  expect(items.map((i) => i.textContent!.replace('✓', '').trim())).toEqual(['With grid fee and tax', 'With VAT'])
  expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['true', 'true'])
  items[0]!.click()
  await vi.advanceTimersByTimeAsync(20)

  expect(text('.choice-button')).toBe('SPOT INCL. VAT')
  expect(Number(text('.figure'))).toBeLessThan(total)
  expect(priceShown.fees).toBe(false)
  expect(page().querySelector('[role="menu"]')).toBeNull()
})

it('opens on today, midnight to midnight, when History asks', async () => {
  const site = await streaming()
  render(Price, { props: { site, today: true } })
  await settle()
  expect(text('.word')).toBe('Now · SE4')
  expect(page().querySelector('.today')).toBeNull()
})

it('draws the chart, and an arrow key reads the next slot into the hero', async () => {
  // A size for the chart: the observer reports at once.
  vi.stubGlobal('ResizeObserver', class {
    #cb: ResizeObserverCallback
    constructor(cb: ResizeObserverCallback) { this.#cb = cb }
    observe(el: Element) { this.#cb([{ target: el } as ResizeObserverEntry], this as unknown as ResizeObserver) }
    unobserve() {}
    disconnect() {}
  })
  const w = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
  const h = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 360 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 400 })
  try {
    const site = await streaming()
    render(Price, { props: { site } })
    await settle()
    const chart = page().querySelector<HTMLElement>('.bars')!
    // Bars, the round prices, NOW and the average.
    expect(chart.querySelectorAll('svg path').length).toBeGreaterThan(5)
    const labels = [...chart.querySelectorAll('text')].map((t) => t.textContent)
    expect(labels).toContain('NOW')
    expect(labels).toContain('AVG')

    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await vi.advanceTimersByTimeAsync(20)
    expect(text('.word')).toMatch(/^\d\d:\d\d–\d\d:\d\d$/)
    expect(text('.read')).not.toBe('')
    expect(chart.querySelector('.tag')!.textContent).toMatch(/^\d\d:\d\d {2}\d+(\.\d)? öre$/)
  } finally {
    if (w) Object.defineProperty(HTMLElement.prototype, 'clientWidth', w)
    if (h) Object.defineProperty(HTMLElement.prototype, 'clientHeight', h)
  }
})
